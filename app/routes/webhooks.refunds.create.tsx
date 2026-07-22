import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { ShopSettings } from "../lib/models.server";
import { forwardToN8n } from "../lib/n8n.server";
import { generateInvoiceForOrder } from "../lib/generate-invoice.server";
import { processAutomationTrigger } from "../lib/automation.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { topic, shop, payload } = await authenticate.webhook(request);
  console.log(`↩️ ${topic} from ${shop}`);

  const refund = payload as any;

  // Phase 1 — refunds always generate a credit note linked to the original invoice,
  // regardless of the merchant's main automation trigger.
  try {
    await connectMongo();
    
    // Evaluate custom automation rules
    const triggerResult = await processAutomationTrigger(shop, topic, refund);
    if (triggerResult.activeRulesCount === 0) {
      console.log(`ℹ️ No active automation rules found for refunds/create. Running legacy shop settings fallback.`);
      const settings = await ShopSettings.findOne({ shop_domain: shop }).lean<any>();
      const autoSend = settings?.auto_send ?? false;

      await generateInvoiceForOrder({
        shopDomain: shop,
        orderId: String(refund.order_id),
        isCreditNote: true,
        refundData: {
          refund_id: refund.id,
          refund_line_items: refund.refund_line_items,
          transactions: refund.transactions,
        },
        sendEmail: autoSend,
      });
    } else {
      console.log(`🤖 Automation rules evaluated: found ${triggerResult.activeRulesCount} active rules, matched ${triggerResult.matchedCount}. Skipping legacy fallback.`);
    }
  } catch (err) {
    console.error("Credit note generation or automation execution error:", err);
  }

  // Legacy/optional — still forward to n8n if configured for other automations
  await forwardToN8n("/refund-created", {
    shop,
    topic,
    refund_id:        String(refund.id),
    shopify_order_id: String(refund.order_id),
    created_at:       refund.created_at,
    note:             refund.note,
    refund_line_items:refund.refund_line_items,
    transactions:     refund.transactions,
  });

  return new Response(null, { status: 200 });
};
