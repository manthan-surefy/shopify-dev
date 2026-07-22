import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { BulkPrintJob, Shop, Order, Invoice } from "../lib/models.server";
import { isOrderWithinPlanLimit } from "../lib/plan-limits.server";
import crypto from "crypto";

const PLAN_BULK_LIMITS: Record<string, number> = {
  free: 20,
  pro: 100,
  elite: 500,
};

const PLAN_NAMES: Record<string, string> = {
  free: "Free Plan ($0/mo)",
  pro: "Pro Plan ($9/mo)",
  elite: "Elite Plan ($29/mo)",
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, cors } = await authenticate.admin(request);

  try {
    const url = new URL(request.url);
    const idsParam = url.searchParams.get("ids");
    const type = url.searchParams.get("type") || "invoice";

    if (!idsParam) {
      return cors(new Response(JSON.stringify({ error: "No orders selected" }), { status: 400, headers: { "Content-Type": "application/json" } }));
    }

    const orderIds = idsParam.split(",").filter(Boolean);
    if (orderIds.length === 0) {
      return cors(new Response(JSON.stringify({ error: "No orders selected" }), { status: 400, headers: { "Content-Type": "application/json" } }));
    }

    await connectMongo();

    const shop = await Shop.findOne({ shop_domain: session.shop }).select("plan").lean<any>();
    const planKey = shop?.plan || "free";
    const limit = PLAN_BULK_LIMITS[planKey] ?? 20;
    const planDisplayName = PLAN_NAMES[planKey] ?? "Free Plan ($0/mo)";

    if (orderIds.length > limit) {
      return cors(
        new Response(
          JSON.stringify({
            error: `Your ${planDisplayName} allows bulk printing up to ${limit} orders at a time. You selected ${orderIds.length} orders. Please upgrade your plan to print more orders at once.`,
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        ),
      );
    }

    // Verify order rank plan limit for all selected orders
    for (const orderId of orderIds) {
      const check = await isOrderWithinPlanLimit(session.shop, orderId);
      if (!check.allowed) {
        return cors(
          new Response(
            JSON.stringify({
              error: `Order ${check.orderName} (Rank #${check.rank} of the month) exceeds your monthly limit of ${check.limit} orders on the ${check.planDisplayName}. Please upgrade your subscription to print this order.`,
            }),
            { status: 400, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
    }

    const token = crypto.randomUUID();

    const printJob = new BulkPrintJob({
      token,
      shop_domain: session.shop,
      order_ids: orderIds,
      document_type: type,
    });
    await printJob.save();

    const appOrigin = url.origin;
    const printUrl = `${appOrigin}/download/bulk-print/${token}`;

    return cors(new Response(JSON.stringify({ url: printUrl }), { status: 200, headers: { "Content-Type": "application/json" } }));
  } catch (err: any) {
    console.error("Error generating bulk print session:", err);
    return cors(new Response(JSON.stringify({ error: err.message || String(err) }), { status: 500, headers: { "Content-Type": "application/json" } }));
  }
};
