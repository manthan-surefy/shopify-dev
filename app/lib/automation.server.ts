import mongoose from "mongoose";
import { AutomationRule, DelayedJob } from "./models.server";
import { generateInvoiceForOrder } from "./generate-invoice.server";

// ─── Filter Evaluation Engine ────────────────────────────────────────────────
export function evaluateCondition(fieldValue: any, operator: string, ruleValue: string): boolean {
  const fValue = String(fieldValue || "").trim();
  const rValue = String(ruleValue || "").trim();
  const fLower = fValue.toLowerCase();
  const rLower = rValue.toLowerCase();

  switch (operator) {
    case "is":
      return fLower === rLower;
    case "is not":
      return fLower !== rLower;
    case "contains":
      return fLower.includes(rLower);
    case "is any of": {
      const parts = rValue.split(",").map((s) => s.trim().toLowerCase());
      return parts.includes(fLower);
    }
    case "is greater than": {
      const fNum = parseFloat(fValue);
      const rNum = parseFloat(rValue);
      return !isNaN(fNum) && !isNaN(rNum) && fNum > rNum;
    }
    default:
      return false;
  }
}

export function getFieldValue(field: string, payload: any): any {
  if (field === "Market") {
    return (
      payload.billing_address?.country ||
      payload.shipping_address?.country ||
      payload.billing_address?.country_code ||
      payload.shipping_address?.country_code ||
      ""
    );
  }
  if (field === "Customer Tag") {
    let tagsList: string[] = [];
    if (Array.isArray(payload.tags)) {
      tagsList = payload.tags;
    } else if (typeof payload.tags === "string") {
      tagsList = payload.tags.split(",").map((t) => t.trim());
    } else if (payload.customer?.tags) {
      if (Array.isArray(payload.customer.tags)) {
        tagsList = payload.customer.tags;
      } else if (typeof payload.customer.tags === "string") {
        tagsList = payload.customer.tags.split(",").map((t) => t.trim());
      }
    }
    return tagsList.join(" ");
  }
  if (field === "B2B Company") {
    const isB2B = !!(
      payload.billing_address?.company ||
      payload.shipping_address?.company ||
      payload.purchasing_entity ||
      (Array.isArray(payload.tags) && payload.tags.some((t: string) => t.toLowerCase() === "b2b")) ||
      (typeof payload.tags === "string" && payload.tags.toLowerCase().includes("b2b"))
    );
    return isB2B ? "Yes" : "No";
  }
  if (field === "Refund Amount") {
    if (payload.transactions) {
      const total = payload.transactions.reduce((sum: number, tx: any) => sum + parseFloat(tx.amount || 0), 0);
      return total;
    }
    return payload.refund_amount || payload.total_price || 0;
  }
  if (field === "Days Overdue") {
    return payload.days_overdue || 0;
  }
  return "";
}

export function matchFilters(filters: any[], payload: any): boolean {
  if (!filters || filters.length === 0) return true;

  for (const filter of filters) {
    const { field, operator, value } = filter;
    const fieldValue = getFieldValue(field, payload);

    if (!evaluateCondition(fieldValue, operator, value)) {
      return false; // AND logic: all conditions must match
    }
  }
  return true;
}

// ─── Trigger Processing ──────────────────────────────────────────────────────
export async function processAutomationTrigger(
  shop: string,
  trigger: string,
  payload: any
): Promise<{ activeRulesCount: number; matchedCount: number }> {
  const cleanTrigger = trigger.toLowerCase().replace(/_/g, "/");
  console.log(`🤖 Evaluating automation rules for trigger "${cleanTrigger}" in shop "${shop}"`);
  
  const rules = await AutomationRule.find({
    shop_domain: shop,
    trigger: cleanTrigger,
    status: "active",
  }).lean<any[]>();

  if (rules.length === 0) {
    console.log(`⚠️ No active rules found for trigger "${trigger}" in shop "${shop}"`);
    return { activeRulesCount: 0, matchedCount: 0 };
  }

  let matchedCount = 0;

  for (const rule of rules) {
    const matches = matchFilters(rule.filters || [], payload);
    console.log(`   Rule "${rule.name}" matches: ${matches}`);

    if (matches) {
      matchedCount += 1;
      
      const runAt = new Date();
      if (rule.action_timing === "after_1_hr") {
        runAt.setHours(runAt.getHours() + 1);
      } else if (rule.action_timing === "after_1_day") {
        runAt.setDate(runAt.getDate() + 1);
      }

      const orderId = String(payload.id || payload.shopify_order_id || payload.order_id || "");
      if (!orderId) {
        console.error(`❌ Could not identify orderId in webhook payload for trigger ${trigger}`);
        continue;
      }

      const job = await DelayedJob.create({
        shop_domain: shop,
        rule_id: rule._id,
        shopify_order_id: orderId,
        action: rule.action,
        status: "pending",
        run_at: runAt,
        max_attempts: rule.retry_count ?? 3,
        retry_interval: rule.retry_interval ?? 15,
        attempts: 0,
        context_data: {
          topic: trigger,
          isCreditNote: rule.action === "send_credit_note",
          refundData: rule.action === "send_credit_note" ? {
            refund_id: payload.id || payload.refund_id,
            refund_line_items: payload.refund_line_items,
            transactions: payload.transactions,
          } : null,
        }
      });

      console.log(`   Scheduled delayed job: ID=${job._id}, run_at=${runAt.toISOString()}, action=${rule.action}`);

      // If execution is immediately, trigger processing in background
      if (rule.action_timing === "immediately" || !rule.action_timing) {
        processDelayedJobs().catch((err) => {
          console.error("Error in immediate processDelayedJobs execution:", err);
        });
      }
    }
  }

  return { activeRulesCount: rules.length, matchedCount };
}

// ─── Job Execution ───────────────────────────────────────────────────────────
export async function executeJobAction({
  shopDomain,
  shopifyOrderId,
  action,
  contextData,
}: {
  shopDomain: string;
  shopifyOrderId: string;
  action: string;
  contextData: any;
}) {
  console.log(`🚀 Executing action "${action}" for ${shopDomain}, order ID: ${shopifyOrderId}`);
  
  if (action === "send_invoice") {
    await generateInvoiceForOrder({
      shopDomain,
      orderId: shopifyOrderId,
      sendEmail: true,
    });
  } else if (action === "send_credit_note") {
    await generateInvoiceForOrder({
      shopDomain,
      orderId: shopifyOrderId,
      isCreditNote: true,
      refundData: contextData?.refundData,
      sendEmail: true,
    });
  } else if (action === "send_reminder") {
    await generateInvoiceForOrder({
      shopDomain,
      orderId: shopifyOrderId,
      sendEmail: true,
    });
  } else {
    console.warn(`Action "${action}" not implemented.`);
  }
}

// ─── Background Processor ────────────────────────────────────────────────────
declare global {
  var jobProcessorInterval: NodeJS.Timeout | undefined;
}

export async function processDelayedJobs() {
  const now = new Date();
  
  while (true) {
    const job = await DelayedJob.findOneAndUpdate(
      {
        status: "pending",
        run_at: { $lte: now },
      },
      {
        $set: { status: "processing" },
        $inc: { attempts: 1 }
      },
      { new: true }
    );

    if (!job) {
      break;
    }

    console.log(`⏱️ Processing delayed job ${job._id} (Attempt ${job.attempts}/${job.max_attempts})`);

    try {
      await executeJobAction({
        shopDomain: job.shop_domain,
        shopifyOrderId: job.shopify_order_id,
        action: job.action,
        contextData: job.context_data,
      });

      job.status = "completed";
      await job.save();
      console.log(`✅ Completed job ${job._id}`);
    } catch (err: any) {
      console.error(`❌ Error in job ${job._id}:`, err);
      job.last_error = err?.message || String(err);

      if (job.attempts < job.max_attempts) {
        job.status = "pending";
        const retryIntervalMinutes = job.retry_interval || 15;
        const retryRunAt = new Date();
        retryRunAt.setMinutes(retryRunAt.getMinutes() + retryIntervalMinutes);
        job.run_at = retryRunAt;
        console.log(`   Rescheduled job ${job._id} for retry at ${retryRunAt.toISOString()}`);
      } else {
        job.status = "failed";
        console.log(`   Job ${job._id} has failed after maximum attempts.`);
      }
      await job.save();
    }
  }
}

export function startDelayedJobProcessor() {
  if (global.jobProcessorInterval) {
    return;
  }

  console.log("⏱️ Initializing Automation Delayed Job Processor...");
  
  processDelayedJobs().catch((err) => {
    console.error("Error in initial processDelayedJobs run:", err);
  });

  global.jobProcessorInterval = setInterval(() => {
    processDelayedJobs().catch((err) => {
      console.error("Error in processDelayedJobs loop:", err);
    });
  }, 15000); // Poll every 15 seconds
}
