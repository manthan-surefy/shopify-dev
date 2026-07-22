import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Order, ShopSettings } from "../lib/models.server";
import { forwardToN8n } from "../lib/n8n.server";
import { generateInvoiceForOrder } from "../lib/generate-invoice.server";
import { processAutomationTrigger } from "../lib/automation.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { topic, shop, payload } = await authenticate.webhook(request);
  console.log(`📦 ${topic} from ${shop}`);

  const order = payload as any;

  // Build the same document shape your n8n already maps
  const doc = {
    shop_domain:          shop,
    shopify_order_id:     String(order.id),
    shopify_webhook_id:   request.headers.get("x-shopify-webhook-id") ?? "",
    order_number:         String(order.order_number),
    order_name:           order.name,
    financial_status:     order.financial_status,
    fulfillment_status:   order.fulfillment_status,
    currency:             order.currency,
    presentment_currency: order.presentment_currency,
    subtotal_price:       order.subtotal_price,
    total_tax:            order.total_tax,
    total_discounts:      order.total_discounts,
    total_shipping:       order.total_shipping_price_set?.shop_money?.amount,
    total_price:          order.total_price,
    customer_name:        order.billing_address?.name ?? order.customer?.first_name + " " + order.customer?.last_name,
    customer_email:       order.email || order.contact_email,
    billing_address:      order.billing_address,
    shipping_address:     order.shipping_address,
    line_items:           order.line_items,
    created_at:           order.created_at,
    processed_at:         order.processed_at,
    note:                 order.note,
    tags:                 order.tags ? order.tags.split(", ") : [],
    invoice_status:       "pending",
  };

    // 1. Save directly to MongoDB Atlas (backup — n8n also saves)
    try {
      await connectMongo();
      await Order.findOneAndUpdate(
        { shop_domain: shop, shopify_order_id: String(order.id) },
        { $setOnInsert: doc },
        { upsert: true, new: false }
      );
      console.log(`✅ Order ${order.name} saved to MongoDB`);

      // Evaluate custom automation rules
      const triggerResult = await processAutomationTrigger(shop, topic, doc);
      if (triggerResult.activeRulesCount === 0) {
        console.log(`ℹ️ No active automation rules found. Running legacy shop settings fallback.`);
        const settings = await ShopSettings.findOne({ shop_domain: shop }).lean<any>();
        const autoGenerate = settings?.auto_generate ?? true;
        const sendTrigger = settings?.send_trigger ?? "orders/paid";
        const autoSend = settings?.auto_send ?? false;

        if (autoGenerate && sendTrigger === "orders/create") {
          await generateInvoiceForOrder({
            shopDomain: shop,
            orderId: String(order.id),
            sendEmail: autoSend,
          });
        }
      } else {
        console.log(`🤖 Automation rules evaluated: found ${triggerResult.activeRulesCount} active rules, matched ${triggerResult.matchedCount}. Skipping legacy fallback.`);
      }
    } catch (err) {
      console.error("MongoDB save / automation execution error:", err);
    }

  // 2. Forward to n8n for PDF generation + email workflow
  await forwardToN8n("/shopify-order", doc);

  return new Response(null, { status: 200 });
};
