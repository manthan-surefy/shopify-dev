import { Shop } from "./models.server";

export async function nextInvoiceNumber(
  shopDomain: string,
  prefixOverride?: string,
): Promise<string> {
  return nextDocumentNumber(shopDomain, "invoice");
}

export async function nextDocumentNumber(
  shopDomain: string,
  type: "invoice" | "packing_slip" | "credit_note",
): Promise<string> {
  const counterField = type === "invoice"
    ? "invoice_counter"
    : type === "packing_slip"
    ? "packing_slip_counter"
    : "credit_note_counter";

  const prefixField = type === "invoice"
    ? "invoice_prefix"
    : type === "packing_slip"
    ? "packing_slip_prefix"
    : "credit_note_prefix";

  const defaultPrefix = type === "invoice" ? "INV" : type === "packing_slip" ? "PS" : "CN";

  const shop = await Shop.findOneAndUpdate(
    { shop_domain: shopDomain },
    { $inc: { [counterField]: 1 } },
    { new: true, upsert: true },
  );

  const prefix = shop[prefixField] || defaultPrefix;
  const separator = prefix.endsWith("-") ? "" : "-";
  return `${prefix}${separator}${shop[counterField]}`;
}
