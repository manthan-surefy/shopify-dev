import type { LoaderFunctionArgs } from "react-router";
import { connectMongo } from "../lib/mongodb.server";
import { Invoice, Order, Shop, ShopSettings } from "../lib/models.server";
import { renderInvoicePdf } from "../lib/pdf.server";
import { isOrderWithinPlanLimit } from "../lib/plan-limits.server";

/**
 * Secure customer download link: /download/invoice/:token
 *
 * The token is a random 48-hex-char value (crypto.randomBytes(24)), so it
 * can't be guessed or enumerated, and it only ever resolves to a single
 * invoice — never exposes any other order or customer data. Links expire
 * after 30 days (PRD 2.6: "Expiring links and revocation are supported").
 */
export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { token } = params;
  if (!token) return new Response("Not found", { status: 404 });

  const url = new URL(request.url);
  const type = url.searchParams.get("type"); // "invoice" | "packing_slip" | "refund"

  await connectMongo();
  const invoice = await Invoice.findOne({ download_token: token });

  if (!invoice) {
    return new Response("This link is invalid.", { status: 404 });
  }
  if (invoice.download_token_expires && invoice.download_token_expires.getTime() < Date.now()) {
    return new Response("This download link has expired. Ask the store for a new one.", {
      status: 410,
    });
  }

  const check = await isOrderWithinPlanLimit(invoice.shop_domain, invoice.shopify_order_id);
  if (!check.allowed) {
    return new Response(
      `This document (Order ${check.orderName}, Rank #${check.rank} of the month) exceeds the store's active plan limit of ${check.limit} orders/month on the ${check.planDisplayName}. The store must upgrade its subscription to download or print this document.`,
      { status: 403 }
    );
  }

  // Dynamically re-generate PDF to ensure it uses the latest selected template and customizations
  const order = await Order.findById(invoice.order_id);
  const shop = await Shop.findOne({ shop_domain: invoice.shop_domain });
  const settings = await ShopSettings.findOne({ shop_domain: invoice.shop_domain });

  let pdfBuffer = invoice.pdf_data;

  if (order && shop && settings) {
    let isCreditNote = invoice.is_credit_note;
    let templateId = isCreditNote
      ? (settings.selected_template_refund_id || "rf-bold-banner")
      : (settings.selected_template_id || "bold-banner");

    let docNumber = invoice.invoice_number;

    if (type === "invoice") {
      isCreditNote = false;
      templateId = settings.selected_template_id || "bold-banner";
    } else if (type === "packing_slip") {
      isCreditNote = false;
      templateId = settings.selected_template_packing_slip_id || "ps-bold-banner";
      let psNumber = invoice.packing_slip_number;
      if (!psNumber) {
        const { nextDocumentNumber } = await import("../lib/invoice-number.server");
        psNumber = await nextDocumentNumber(invoice.shop_domain, "packing_slip");
        await Invoice.updateOne({ _id: invoice._id }, { $set: { packing_slip_number: psNumber } });
      }
      docNumber = psNumber;
    } else if (type === "refund") {
      isCreditNote = true;
      templateId = settings.selected_template_refund_id || "rf-bold-banner";
    }

    let customizations = null;
    if (settings.template_customizations) {
      customizations = settings.template_customizations instanceof Map
        ? settings.template_customizations.get(templateId)
        : (settings.template_customizations as any)[templateId];
    }

    try {
      pdfBuffer = await renderInvoicePdf({
        order,
        shop,
        invoiceNumber: docNumber,
        isCreditNote,
        templateId,
        customizations,
      });

      // Update the stored pdf_data in DB to keep it cached, ONLY if no type is requested
      // or if it matches the default document type for this invoice
      if (!type || (type === "invoice" && !invoice.is_credit_note) || (type === "refund" && invoice.is_credit_note)) {
        await Invoice.updateOne({ _id: invoice._id }, { $set: { pdf_data: pdfBuffer, pdf_generated_at: new Date() } });
      }
    } catch (err) {
      console.error("Dynamic PDF regeneration error on download:", err);
    }
  }

  if (!pdfBuffer) {
    return new Response("This document isn't ready yet.", { status: 404 });
  }

  // Increment download count and mark as viewed if appropriate
  await Invoice.updateOne(
    { _id: invoice._id },
    {
      $inc: { download_count: 1 },
      $set: {
        ...(invoice.status === "generated" || invoice.status === "sent" || invoice.status === "draft"
          ? { status: "viewed" }
          : {}),
      },
    }
  );

  const isDownload = url.searchParams.get("download") === "true";
  const isPrint = url.searchParams.get("print") === "true";

  if (isPrint) {
    // Serve HTML print wrapper that loads PDF and auto-triggers printer dialog
    return new Response(
      `<!DOCTYPE html>
<html>
<head>
  <title>${invoice.invoice_number}</title>
  <style>
    body, html { margin: 0; padding: 0; height: 100%; overflow: hidden; background: #f3f4f6; }
    iframe { width: 100%; height: 100%; border: none; }
  </style>
</head>
<body>
  <iframe id="pdf-frame" src="/download/invoice/${token}${type ? `?type=${type}` : ''}"></iframe>
  <script>
    const frame = document.getElementById('pdf-frame');
    const triggerPrint = () => {
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } catch (e) {
        console.error("Print error:", e);
        window.print();
      }
    };
    frame.onload = () => {
      setTimeout(triggerPrint, 500);
    };
  </script>
</body>
</html>`,
      {
        status: 200,
        headers: {
          "Content-Type": "text/html",
          "Cache-Control": "private, no-store",
        },
      }
    );
  }

  const bytes = Buffer.isBuffer(pdfBuffer)
    ? pdfBuffer
    : Buffer.from(pdfBuffer as any);

  let filename = `${invoice.invoice_number}.pdf`;
  if (type === "packing_slip") {
    filename = `packing_slip_${invoice.invoice_number}.pdf`;
  } else if (type === "refund") {
    filename = `refund_${invoice.invoice_number}.pdf`;
  }

  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${isDownload ? "attachment" : "inline"}; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
};
