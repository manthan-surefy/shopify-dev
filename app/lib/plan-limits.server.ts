import { Order, Shop } from "./models.server";
import { connectMongo } from "./mongodb.server";

export const PLAN_LIMITS: Record<string, number> = {
  free: 20,
  pro: 100,
  elite: 500,
};

export const PLAN_NAMES: Record<string, string> = {
  free: "Free Plan ($0/mo)",
  pro: "Pro Plan ($9/mo)",
  elite: "Elite Plan ($29/mo)",
};

export interface PlanLimitCheckResult {
  allowed: boolean;
  limit: number;
  planDisplayName: string;
  rank: number;
  orderName: string;
}

/**
 * Checks whether a specific order is within the shop's active plan limit for its calendar month.
 * All orders in the order's calendar month are sorted by creation date (created_at: 1, oldest to newest).
 * Orders with rank <= limit are allowed; orders with rank > limit are blocked.
 */
export async function isOrderWithinPlanLimit(
  shopDomain: string,
  shopifyOrderId: string
): Promise<PlanLimitCheckResult> {
  await connectMongo();

  const shop = await Shop.findOne({ shop_domain: shopDomain }).select("plan").lean<any>();
  const planKey = shop?.plan || "free";
  const limit = PLAN_LIMITS[planKey] ?? 20;
  const planDisplayName = PLAN_NAMES[planKey] ?? "Free Plan ($0/mo)";

  const order = await Order.findOne({ shop_domain: shopDomain, shopify_order_id: shopifyOrderId }).lean<any>();
  if (!order) {
    return {
      allowed: false,
      limit,
      planDisplayName,
      rank: 0,
      orderName: shopifyOrderId,
    };
  }

  const displayOrderName = order.order_name || (order.order_number ? `#${order.order_number}` : shopifyOrderId);
  const orderDate = order.created_at ? new Date(order.created_at) : new Date();

  const startOfMonth = new Date(orderDate.getFullYear(), orderDate.getMonth(), 1, 0, 0, 0, 0);
  const endOfMonth = new Date(orderDate.getFullYear(), orderDate.getMonth() + 1, 0, 23, 59, 59, 999);

  const monthOrders = await Order.find({
    shop_domain: shopDomain,
    created_at: { $gte: startOfMonth, $lte: endOfMonth },
  })
    .sort({ created_at: 1 })
    .select("shopify_order_id")
    .lean();

  const rank = monthOrders.findIndex((o) => o.shopify_order_id === shopifyOrderId) + 1;
  const allowed = rank > 0 && rank <= limit;

  return {
    allowed,
    limit,
    planDisplayName,
    rank: rank > 0 ? rank : 999999,
    orderName: displayOrderName,
  };
}
