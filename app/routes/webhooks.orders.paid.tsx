import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Order, ShopSettings } from "../lib/models.server";
import { forwardToN8n } from "../lib/n8n.server";
import { generateInvoiceForOrder } from "../lib/generate-invoice.server";
import { processAutomationTrigger } from "../lib/automation.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { topic, shop, payload } = await authenticate.webhook(request);
  console.log(`💳 ${topic} from ${shop}`);

  const order = payload as any;

    // Update financial_status in MongoDB
    try {
      await connectMongo();
      await Order.findOneAndUpdate(
        { shop_domain: shop, shopify_order_id: String(order.id) },
        {
          $set: {
            financial_status: order.financial_status,
            processed_at: order.processed_at,
          },
        }
      );

      const updatedOrder = await Order.findOne({ shop_domain: shop, shopify_order_id: String(order.id) }).lean<any>();
      if (updatedOrder) {
        // Evaluate custom automation rules
        const triggerResult = await processAutomationTrigger(shop, topic, updatedOrder);
        if (triggerResult.activeRulesCount === 0) {
          console.log(`ℹ️ No active automation rules found. Running legacy shop settings fallback.`);
          const settings = await ShopSettings.findOne({ shop_domain: shop }).lean<any>();
          const autoGenerate = settings?.auto_generate ?? true;
          const sendTrigger = settings?.send_trigger ?? "orders/paid";
          const autoSend = settings?.auto_send ?? false;

          if (autoGenerate && sendTrigger === "orders/paid") {
            await generateInvoiceForOrder({
              shopDomain: shop,
              orderId: String(order.id),
              sendEmail: autoSend,
            });
          }
        } else {
          console.log(`🤖 Automation rules evaluated: found ${triggerResult.activeRulesCount} active rules, matched ${triggerResult.matchedCount}. Skipping legacy fallback.`);
        }
      }
    } catch (err) {
      console.error("Order paid handling or automation execution error:", err);
    }

  // Legacy/optional — still forward to n8n if configured for other automations
  await forwardToN8n("/order-paid", {
    shop,
    topic,
    shopify_order_id: String(order.id),
    order_name:       order.name,
    customer_email:   order.email || order.contact_email,
    customer_name:    order.billing_address?.name,
    billing_address:  order.billing_address,
    line_items:       order.line_items,
    subtotal_price:   order.subtotal_price,
    total_tax:        order.total_tax,
    total_discounts:  order.total_discounts,
    total_shipping:   order.total_shipping_price_set?.shop_money?.amount,
    total_price:      order.total_price,
    currency:         order.currency,
    financial_status: order.financial_status,
    processed_at:     order.processed_at,
  });

  return new Response(null, { status: 200 });
};
