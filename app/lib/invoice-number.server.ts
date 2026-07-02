import { Shop } from "./models.server";

/**
 * Atomically reserves and returns the next invoice number for a shop.
 *
 * Uses Mongo's atomic $inc on findOneAndUpdate so concurrent webhook
 * deliveries (e.g. duplicate Shopify webhooks firing at the same time)
 * can never be assigned the same number — satisfies PRD 2.4:
 * "Concurrent invoice generation cannot create duplicate numbers."
 */
export async function nextInvoiceNumber(
  shopDomain: string,
  prefixOverride?: string,
): Promise<string> {
  const shop = await Shop.findOneAndUpdate(
    { shop_domain: shopDomain },
    { $inc: { invoice_counter: 1 } },
    { new: true, upsert: true },
  );

  const prefix = prefixOverride || shop.invoice_prefix || "INV";
  return `${prefix}-${shop.invoice_counter}`;
}
