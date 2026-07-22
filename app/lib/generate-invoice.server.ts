import crypto from "node:crypto";
import { Order, Invoice, Shop, ShopSettings } from "./models.server";
import { nextDocumentNumber } from "./invoice-number.server";
import { renderInvoicePdf } from "./pdf.server";
import { sendInvoiceEmail } from "./email.server";
import { isOrderWithinPlanLimit } from "./plan-limits.server";

const DEFAULT_DOWNLOAD_LINK_TTL_DAYS = 30;

type GenerateInvoiceArgs = {
  shopDomain: string;
  /** Shopify order id (numeric, as stored on Order.shopify_order_id) */
  orderId: string;
  isCreditNote?: boolean;
  refundData?: any;
  /** Generate + email in one step (used by automation rules) */
  sendEmail?: boolean;
  /** Bypass idempotency check and re-render the PDF (manual "Regenerate") */
  force?: boolean;
  bypassLimit?: boolean;
};

/**
 * Generates (or, if one already exists, returns) the invoice document for
 * an order. Safe to call multiple times for the same order — duplicate
 * Shopify webhook deliveries will not create duplicate documents or burn
 * extra invoice numbers (PRD 2.5: "Rules are idempotent").
 */
export async function generateInvoiceForOrder({
  shopDomain,
  orderId,
  isCreditNote = false,
  refundData = null,
  sendEmail = false,
  force = false,
  bypassLimit = false,
}: GenerateInvoiceArgs) {
  const order = await Order.findOne({ shop_domain: shopDomain, shopify_order_id: orderId });
  if (!order) throw new Error(`Order ${orderId} not found for shop ${shopDomain}`);

  const shop = await Shop.findOne({ shop_domain: shopDomain });
  if (!shop) throw new Error(`Shop ${shopDomain} not found`);

  const existing = await Invoice.findOne({
    shop_domain: shopDomain,
    shopify_order_id: order.shopify_order_id,
    is_credit_note: isCreditNote,
  });

  // Already generated and not a forced regeneration — just (maybe) send and return.
  if (existing && !force) {
    if (sendEmail && existing.email_status !== "sent") {
      await sendInvoiceEmailForInvoice(existing, shop);
      return Invoice.findById(existing._id);
    }
    return existing;
  }

  const settings = await ShopSettings.findOne({ shop_domain: shopDomain });
  
  const templateId = isCreditNote 
    ? (settings?.selected_template_refund_id || "rf-bold-banner") 
    : (settings?.selected_template_id || "bold-banner");

  let customizations = null;
  if (settings?.template_customizations) {
    customizations = settings.template_customizations instanceof Map
      ? settings.template_customizations.get(templateId)
      : (settings.template_customizations as any)[templateId];
  }

  const ttlDays = settings?.download_retention_days || DEFAULT_DOWNLOAD_LINK_TTL_DAYS;

  // Check invoice limit for the calendar month of the order
  if (!isCreditNote && !bypassLimit) {
    const check = await isOrderWithinPlanLimit(shopDomain, orderId);
    if (!check.allowed) {
      throw new Error(`Order ${check.orderName} (Rank #${check.rank}) exceeds your monthly plan limit of ${check.limit} invoices for the ${check.planDisplayName}. Please upgrade your subscription.`);
    }
  }

  // Reuse the existing number on regeneration — issued numbers are never reassigned.
  let invoiceNumber = existing?.invoice_number;
  if (!invoiceNumber) {
    invoiceNumber = await nextDocumentNumber(shopDomain, isCreditNote ? "credit_note" : "invoice");
  }

  const pdfBuffer = await renderInvoicePdf({
    order,
    shop,
    invoiceNumber,
    isCreditNote,
    refundData,
    templateId,
    customizations,
  });

  const total = isCreditNote
    ? refundData?.transactions?.[0]?.amount ?? order.total_price
    : order.total_price;

  const invoiceDoc = await Invoice.findOneAndUpdate(
    { shop_domain: shopDomain, shopify_order_id: order.shopify_order_id, is_credit_note: isCreditNote },
    {
      $set: {
        order_id: order._id,
        invoice_number: invoiceNumber,
        status: "generated",
        pdf_data: pdfBuffer,
        pdf_generated_at: new Date(),
        download_token: existing?.download_token ?? crypto.randomBytes(24).toString("hex"),
        download_token_expires: new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000),
        customer_name: order.customer_name,
        customer_email: order.customer_email,
        billing_address: order.billing_address,
        subtotal: order.subtotal_price,
        tax: order.total_tax,
        discount: order.total_discounts,
        shipping: order.total_shipping,
        total,
        currency: order.currency,
        is_credit_note: isCreditNote,
        refund_id: refundData?.refund_id ? String(refundData.refund_id) : undefined,
      },
      $setOnInsert: { invoice_date: new Date(), shopify_order_id: order.shopify_order_id },
      $inc: { regenerated_count: existing ? 1 : 0 },
    },
    { upsert: true, new: true },
  );

  await Order.updateOne(
    { _id: order._id },
    { $set: { invoice_status: "generated", invoice_id: invoiceDoc._id } },
  );

  if (sendEmail && order.customer_email) {
    await sendInvoiceEmailForInvoice(invoiceDoc, shop);
    return Invoice.findById(invoiceDoc._id);
  }

  return invoiceDoc;
}

/** Sends (or resends) the email for an already-generated invoice document. */
export async function sendInvoiceEmailForInvoice(invoice: any, shop: any) {
  const appUrl = (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "");
  const downloadUrl = `${appUrl}/download/invoice/${invoice.download_token}`;

  try {
    await sendInvoiceEmail({
      to: invoice.customer_email,
      shopName: shop.legal_name || shop.shop_domain,
      senderName: shop.sender_name,
      replyTo: shop.reply_to_email,
      invoiceNumber: invoice.invoice_number,
      total: invoice.total,
      currency: invoice.currency,
      downloadUrl,
      pdfBuffer: invoice.pdf_data,
      isCreditNote: invoice.is_credit_note,
    });

    await Invoice.updateOne(
      { _id: invoice._id },
      { $set: { status: "sent", email_status: "sent", email_sent_at: new Date() } },
    );
    if (!invoice.is_credit_note) {
      await Order.updateOne({ _id: invoice.order_id }, { $set: { invoice_status: "sent" } });
    }
  } catch (err) {
    console.error(`Failed to send invoice ${invoice.invoice_number}:`, err);
    await Invoice.updateOne({ _id: invoice._id }, { $set: { email_status: "failed" } });
    if (!invoice.is_credit_note) {
      await Order.updateOne({ _id: invoice.order_id }, { $set: { invoice_status: "failed" } });
    }
  }
}
