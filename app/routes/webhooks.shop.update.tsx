import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Shop } from "../lib/models.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { topic, shop, payload } = await authenticate.webhook(request);
  console.log(`🏪 ${topic} from ${shop}`);

  const shopData = payload as any;

  try {
    await connectMongo();
    await Shop.findOneAndUpdate(
      { shop_domain: shop },
      {
        $set: {
          currency: shopData.currency,
          timezone: shopData.iana_timezone,
        },
      }
    );
  } catch (err) {
    console.error("MongoDB update error:", err);
  }

  return new Response(null, { status: 200 });
};
