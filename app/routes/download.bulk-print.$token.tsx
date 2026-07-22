import type { LoaderFunctionArgs } from "react-router";
import { connectMongo } from "../lib/mongodb.server";
import { Order, Shop, ShopSettings, Invoice, BulkPrintJob } from "../lib/models.server";
import { renderBulkInvoicePdf } from "../lib/pdf.server";
import { generateInvoiceForOrder } from "../lib/generate-invoice.server";
import { isOrderWithinPlanLimit } from "../lib/plan-limits.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { token } = params;
  if (!token) return new Response("Not found", { status: 404 });

  const url = new URL(request.url);
  const isPrint = url.searchParams.get("print") === "true";

  await connectMongo();

  // 1. Fetch bulk print job definition
  const printJob = await BulkPrintJob.findOne({ token });
  if (!printJob) {
    return new Response("This print session is invalid or has expired.", { status: 404 });
  }

  // 2. Fetch associated shop and settings
  const shop = await Shop.findOne({ shop_domain: printJob.shop_domain });
  const settings = await ShopSettings.findOne({ shop_domain: printJob.shop_domain });
  if (!shop || !settings) {
    return new Response("Could not find shop configuration settings.", { status: 404 });
  }

  // 3. Fetch selected orders
  const orders = await Order.find({
    shopify_order_id: { $in: printJob.order_ids },
    shop_domain: printJob.shop_domain
  });

  if (orders.length === 0) {
    return new Response("No orders found to print.", { status: 404 });
  }

  // 4. Map or generate invoice documents for allowed orders
  const invoicesMap: Record<string, any> = {};
  const allowedOrders: any[] = [];

  for (const order of orders) {
    const check = await isOrderWithinPlanLimit(printJob.shop_domain, order.shopify_order_id);
    if (!check.allowed) {
      console.warn(`[Bulk Print] Order ${order.shopify_order_id} (Rank #${check.rank}) exceeds plan limit (${check.limit}). Skipping.`);
      continue;
    }
    allowedOrders.push(order);

    let invoice = await Invoice.findOne({
      shop_domain: printJob.shop_domain,
      shopify_order_id: order.shopify_order_id,
      is_credit_note: printJob.document_type === "refund"
    });

    if (!invoice) {
      try {
        invoice = await generateInvoiceForOrder({
          shopDomain: printJob.shop_domain,
          orderId: order.shopify_order_id,
          bypassLimit: false
        });
      } catch (err) {
        console.error(`Failed to auto-generate invoice for order ${order.shopify_order_id}:`, err);
      }
    }

    if (invoice) {
      // For packing slips, verify or generate slip number
      if (printJob.document_type === "packing_slip" && !invoice.packing_slip_number) {
        const { nextDocumentNumber } = await import("../lib/invoice-number.server");
        const psNumber = await nextDocumentNumber(printJob.shop_domain, "packing_slip");
        await Invoice.updateOne({ _id: invoice._id }, { $set: { packing_slip_number: psNumber } });
        invoice.packing_slip_number = psNumber;
      }
      invoicesMap[order.shopify_order_id] = invoice;
    }
  }

  if (allowedOrders.length === 0) {
    return new Response("All selected orders exceed your store's active monthly plan limit. Please upgrade your plan.", { status: 403 });
  }

  // 5. Generate unified multi-page PDF
  let pdfBuffer: Buffer;
  try {
    pdfBuffer = await renderBulkInvoicePdf({
      orders,
      shop,
      settings,
      documentType: printJob.document_type as any,
      invoicesMap
    });
  } catch (err) {
    console.error("Bulk PDF rendering error:", err);
    return new Response("Failed to generate PDF document.", { status: 500 });
  }

  // 6. Serve print layout wrapper html or raw PDF bytes
  if (isPrint) {
    return new Response(
      `<!DOCTYPE html>
<html>
<head>
  <title>Bulk Print Documents</title>
  <style>
    body, html { margin: 0; padding: 0; height: 100%; overflow: hidden; background: #f3f4f6; }
    iframe { width: 100%; height: 100%; border: none; }
  </style>
</head>
<body>
  <iframe id="pdf-frame" src="/download/bulk-print/${token}"></iframe>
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

  const bytes = Buffer.isBuffer(pdfBuffer) ? pdfBuffer : Buffer.from(pdfBuffer as any);
  const filename = `bulk_${printJob.document_type}_${token.substring(0, 8)}.pdf`;

  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
};
