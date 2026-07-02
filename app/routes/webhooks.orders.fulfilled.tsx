import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Order, ShopSettings } from "../lib/models.server";
import { forwardToN8n } from "../lib/n8n.server";
import { generateInvoiceForOrder } from "../lib/generate-invoice.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { topic, shop, payload } = await authenticate.webhook(request);
  console.log(`🚚 ${topic} from ${shop}`);

  const order = payload as any;

  try {
    await connectMongo();
    await Order.findOneAndUpdate(
      { shop_domain: shop, shopify_order_id: String(order.id) },
      { $set: { fulfillment_status: order.fulfillment_status } }
    );

    const settings = await ShopSettings.findOne({ shop_domain: shop }).lean<any>();
    const autoGenerate = settings?.auto_generate ?? true;
    const sendTrigger = settings?.send_trigger ?? "orders/paid";
    const autoSend = settings?.auto_send ?? false;

    if (autoGenerate && sendTrigger === "orders/fulfilled") {
      await generateInvoiceForOrder({
        shopDomain: shop,
        orderId: String(order.id),
        sendEmail: autoSend,
      });
    }
  } catch (err) {
    console.error("MongoDB update error:", err);
  }

  await forwardToN8n("/order-fulfilled", {
    shop,
    shopify_order_id: String(order.id),
    order_name:       order.name,
    customer_email:   order.email || order.contact_email,
    fulfillment_status: order.fulfillment_status,
  });

  return new Response(null, { status: 200 });
};
