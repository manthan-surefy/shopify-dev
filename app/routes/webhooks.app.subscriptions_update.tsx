import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Shop } from "../lib/models.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { topic, shop, payload } = await authenticate.webhook(request);
  console.log(`💳 Webhook ${topic} from ${shop}`);

  if (topic === "APP_SUBSCRIPTIONS_UPDATE") {
    const subscription = (payload as any).app_subscription;
    const name = subscription?.name; // e.g., "Pro Plan" or "Elite Plan"
    const status = subscription?.status; // e.g., "ACTIVE", "CANCELLED", "DECLINED"

    try {
      await connectMongo();

      if (status === "ACTIVE") {
        const planKey = name === "Elite Plan" ? "elite" : "pro";
        await Shop.updateOne(
          { shop_domain: shop },
          { $set: { plan: planKey } }
        );
        console.log(`[Billing Webhook] Shop ${shop} subscription status active. Updated plan to ${planKey}.`);
      } else {
        // Any status other than ACTIVE means the subscription was cancelled, expired, or declined
        await Shop.updateOne(
          { shop_domain: shop },
          { $set: { plan: "free" } }
        );
        console.log(`[Billing Webhook] Shop ${shop} subscription status changed to ${status}. Reverted plan to free.`);
      }
    } catch (err) {
      console.error("MongoDB shop billing update error:", err);
    }
  }

  return new Response(null, { status: 200 });
};
