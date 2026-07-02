import PDFDocument from "pdfkit";

type RenderInvoiceArgs = {
  order: any;
  shop: any;
  invoiceNumber: string;
  isCreditNote?: boolean;
  refundData?: any;
  templateId?: string;
};

/**
 * Renders a single-page (typically) A4 invoice or credit note PDF and
 * resolves with the raw PDF bytes. No headless browser dependency —
 * pdfkit is pure JS, so this works in any Node environment without
 * extra system packages.
 */
export function renderInvoicePdf({
  order,
  shop,
  invoiceNumber,
  isCreditNote = false,
  refundData = null,
  templateId = "bold-banner",
}: RenderInvoiceArgs): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: "A4", margin: 50 });
      const chunks: Buffer[] = [];
      doc.on("data", (chunk: Buffer) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const title = isCreditNote ? "CREDIT NOTE" : "INVOICE";
      const currency = order.currency || "";

      // ── Select Accent Color ────────────────────────────────────
      let accentColor = "#1e90ff"; // Bold Banner (blue)
      if (templateId === "simple-stripe") accentColor = "#3b5bdb"; // Simple Stripe (indigo)
      else if (templateId === "minimal-paper") accentColor = "#1a1a1a"; // Minimal Paper (charcoal)
      else if (templateId === "color-band") accentColor = "#0d8c7e"; // Color Band (teal)
      else if (templateId === "full-breakdown") accentColor = "#f97316"; // Full Breakdown (orange)

      // ── Page Background ────────────────────────────────────────
      if (templateId === "minimal-paper") {
        // Fill background with warm cream tone
        doc.rect(0, 0, 595.28, 841.89).fill("#faf9f6");
        doc.fillColor("#000000"); // reset
      }

      // ── Header Layouts ─────────────────────────────────────────
      if (templateId === "bold-banner") {
        // Draw thick accent colored banner
        doc.rect(0, 0, 595.28, 75).fill(accentColor);
        
        // Brand Name inside the banner
        doc.fillColor("#ffffff").fontSize(18).font("Helvetica-Bold").text(shop.legal_name || shop.shop_domain, 50, 20);
        doc.fontSize(8).font("Helvetica").text(isCreditNote ? "Credit note reference document" : "Official Invoice Document", 50, 42);
        
        // Invoice Title inside the banner (aligned to the right)
        doc.fontSize(16).font("Helvetica-Bold").text(title, 350, 20, { width: 195, align: "right" });
        doc.fontSize(9).font("Helvetica").text(`No: ${invoiceNumber}`, 350, 42, { width: 195, align: "right" });

        // Light gray contact row below the banner
        doc.rect(0, 75, 595.28, 30).fill("#f3f4f6");
        doc.fillColor("#4b5563").fontSize(8.5).font("Helvetica");
        const addressLine = [shop.address1, shop.city, shop.province, shop.zip, shop.country]
          .filter(Boolean)
          .join(", ");
        doc.text(
          `${addressLine ? addressLine + "  |  " : ""}Email: ${shop.reply_to_email || "billing@store.com"}${shop.tax_id ? "  |  Tax ID: " + shop.tax_id : ""}`,
          50,
          86,
          { width: 495 }
        );
        doc.fillColor("#000000"); // reset
        doc.y = 135;
      }
      else if (templateId === "color-band") {
        // Draw colored header bar
        doc.rect(0, 0, 595.28, 50).fill(accentColor);
        
        // Brand Name inside the header bar
        doc.fillColor("#ffffff").fontSize(15).font("Helvetica-Bold").text(shop.legal_name || shop.shop_domain, 50, 18);
        
        // Title inside the header bar
        doc.fontSize(14).font("Helvetica-Bold").text(title, 350, 18, { width: 195, align: "right" });

        doc.fillColor("#000000"); // reset
        doc.y = 75;
        
        // Standard left company details
        doc.fontSize(9).font("Helvetica").fillColor("#555555");
        const addressLine = [shop.address1, shop.city, shop.province, shop.zip, shop.country].filter(Boolean).join(", ");
        if (addressLine) doc.text(addressLine);
        if (shop.tax_id) doc.text(`Tax ID: ${shop.tax_id}`);
        doc.fillColor("#000000");

        doc.moveUp(addressLine || shop.tax_id ? 2.5 : 1);
        doc.fontSize(10).font("Helvetica");
        doc.text(`Number: ${invoiceNumber}`, { align: "right" });
        doc.text(`Date: ${new Date().toLocaleDateString()}`, { align: "right" });
        doc.text(`Order: ${order.order_name || ""}`, { align: "right" });
        doc.y = 140;
      }
      else if (templateId === "full-breakdown") {
        // Top thin accent strip
        doc.rect(0, 0, 595.28, 6).fill(accentColor);
        doc.y = 25;

        // Standard header layout
        doc.fontSize(18).font("Helvetica-Bold").text(shop.legal_name || shop.shop_domain);
        doc.font("Helvetica").fontSize(9).fillColor("#555555");
        const addressLine = [shop.address1, shop.city, shop.province, shop.zip, shop.country].filter(Boolean).join(", ");
        if (addressLine) doc.text(addressLine);
        if (shop.tax_id) doc.text(`Tax ID: ${shop.tax_id}`);
        doc.fillColor("#000000");

        doc.moveUp(addressLine || shop.tax_id ? 3 : 1);
        doc.fontSize(18).font("Helvetica-Bold").text(title, { align: "right" });
        doc.font("Helvetica").fontSize(10);
        doc.text(`Number: ${invoiceNumber}`, { align: "right" });
        doc.text(`Date: ${new Date().toLocaleDateString()}`, { align: "right" });
        doc.text(`Order: ${order.order_name || ""}`, { align: "right" });
        doc.y = 140;
      }
      else if (templateId === "minimal-paper") {
        doc.y = 45;
        // Circular logo mark
        doc.circle(50, 45, 9).fill(accentColor);
        doc.fillColor("#ffffff").fontSize(9).font("Helvetica-Bold").text(String(shop.legal_name || "S").charAt(0).toUpperCase(), 47, 41);
        
        doc.fillColor("#000000");
        doc.fontSize(15).font("Helvetica-Bold").text(shop.legal_name || shop.shop_domain, 70, 36);

        doc.y = 65;
        // Clean company details
        doc.fontSize(8.5).font("Helvetica").fillColor("#666666");
        const addressLine = [shop.address1, shop.city, shop.province, shop.zip, shop.country].filter(Boolean).join(", ");
        if (addressLine) doc.text(addressLine);
        doc.fillColor("#000000");

        doc.y = 40;
        doc.fontSize(14).font("Helvetica-Bold").text(title, { align: "right" });
        doc.font("Helvetica").fontSize(9.5).fillColor("#565656");
        doc.text(`Invoice No: ${invoiceNumber}`, { align: "right" });
        doc.text(`Date: ${new Date().toLocaleDateString()}`, { align: "right" });
        doc.text(`Order Ref: ${order.order_name || ""}`, { align: "right" });
        doc.fillColor("#000000");
        doc.y = 135;
      }
      else {
        // simple-stripe or default
        doc.y = 50;
        // Bold title and stripe
        doc.fontSize(18).font("Helvetica-Bold").text(shop.legal_name || shop.shop_domain);
        doc.font("Helvetica").fontSize(9).fillColor("#555555");
        const addressLine = [shop.address1, shop.city, shop.province, shop.zip, shop.country].filter(Boolean).join(", ");
        if (addressLine) doc.text(addressLine);
        if (shop.tax_id) doc.text(`Tax ID: ${shop.tax_id}`);
        doc.fillColor("#000000");

        doc.moveUp(addressLine || shop.tax_id ? 3 : 1);
        doc.fontSize(18).font("Helvetica-Bold").text(title, { align: "right" });
        doc.font("Helvetica").fontSize(10);
        doc.text(`Number: ${invoiceNumber}`, { align: "right" });
        doc.text(`Date: ${new Date().toLocaleDateString()}`, { align: "right" });
        doc.text(`Order: ${order.order_name || ""}`, { align: "right" });

        doc.y = 120;
        // Colored rule stripe
        doc.moveTo(50, doc.y).lineTo(545, doc.y).lineWidth(2).strokeColor(accentColor).stroke();
        doc.y += 15;
      }

      doc.moveDown(2);

      // ── Bill to ───────────────────────────────────────────────
      doc.font("Helvetica-Bold").fontSize(11).text("Bill to");
      doc.font("Helvetica").fontSize(10);
      doc.text(order.customer_name || "");
      const billing = order.billing_address;
      if (billing) {
        const billLine1 = [billing.address1, billing.address2].filter(Boolean).join(", ");
        const billLine2 = [billing.city, billing.province, billing.zip].filter(Boolean).join(", ");
        if (billLine1) doc.text(billLine1);
        if (billLine2) doc.text(billLine2);
        if (billing.country) doc.text(billing.country);
      }
      if (order.customer_email) doc.text(order.customer_email);

      doc.moveDown(1.5);

      // ── Line items table ──────────────────────────────────────
      const colItem = 50;
      const colQty = 300;
      const colPrice = 360;
      const colTotal = 440;
      const tableRight = 545;

      let y = doc.y;
      if (templateId === "color-band") {
        // Colored header block
        doc.rect(colItem - 5, y - 4, tableRight - colItem + 10, 18).fill(accentColor);
        doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(9.5);
        doc.text("Item", colItem, y, { width: colQty - colItem - 10 });
        doc.text("Qty", colQty, y, { width: colPrice - colQty - 10, align: "right" });
        doc.text("Price", colPrice, y, { width: colTotal - colPrice - 10, align: "right" });
        doc.text("Total", colTotal, y, { width: tableRight - colTotal, align: "right" });
        doc.fillColor("#000000"); // reset
        y += 18;
      } else {
        doc.font("Helvetica-Bold").fontSize(10);
        doc.text("Item", colItem, y, { width: colQty - colItem - 10 });
        doc.text("Qty", colQty, y, { width: colPrice - colQty - 10, align: "right" });
        doc.text("Price", colPrice, y, { width: colTotal - colPrice - 10, align: "right" });
        doc.text("Total", colTotal, y, { width: tableRight - colTotal, align: "right" });
        y += 14;
        doc.moveTo(colItem, y).lineTo(tableRight, y).strokeColor(accentColor).stroke();
        y += 8;
      }

      doc.font("Helvetica").fontSize(10).strokeColor("#000000");

      const items: any[] = isCreditNote
        ? refundData?.refund_line_items?.map((r: any) => ({
            title: r.line_item?.title || r.line_item?.name || "Refunded item",
            quantity: r.quantity,
            price: r.line_item?.price ?? r.subtotal,
          })) || []
        : order.line_items || [];

      for (const li of items) {
        if (y > 720) {
          doc.addPage();
          if (templateId === "minimal-paper") {
            doc.rect(0, 0, 595.28, 841.89).fill("#faf9f6");
            doc.fillColor("#000000");
          }
          y = 50;
        }
        const qty = li.quantity ?? 1;
        const price = parseFloat(li.price ?? "0") || 0;
        const lineTotal = (price * qty).toFixed(2);

        doc.text(li.title || "Item", colItem, y, { width: colQty - colItem - 10 });
        doc.text(String(qty), colQty, y, { width: colPrice - colQty - 10, align: "right" });
        doc.text(price.toFixed(2), colPrice, y, { width: colTotal - colPrice - 10, align: "right" });
        doc.text(lineTotal, colTotal, y, { width: tableRight - colTotal, align: "right" });
        y += 20;

        if (templateId === "color-band") {
          doc.moveTo(colItem - 5, y - 4).lineTo(tableRight + 5, y - 4).strokeColor("#e5e7eb").strokeWidth(1).stroke();
        }
      }

      if (templateId !== "color-band") {
        doc.moveTo(colItem, y).lineTo(tableRight, y).strokeColor("#cccccc").stroke();
      }
      y += 10;

      // ── Totals ────────────────────────────────────────────────
      if (templateId === "full-breakdown") {
        // Draw light grey box around totals
        const boxHeight = (order.total_discounts && parseFloat(order.total_discounts) > 0) ? 90 : 74;
        doc.rect(colPrice - 20, y - 8, tableRight - colPrice + 25, boxHeight).fill("#fafafa");
        doc.rect(colPrice - 20, y - 8, tableRight - colPrice + 25, boxHeight).strokeColor("#e5e7eb").stroke();
        doc.fillColor("#000000"); // reset
      }

      const summaryLine = (label: string, value: string, bold = false) => {
        doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 11 : 9.5);
        if (bold && templateId === "full-breakdown") {
          doc.fillColor(accentColor);
        }
        doc.text(label, colPrice, y, { width: colTotal - colPrice - 10, align: "right" });
        doc.text(value, colTotal, y, { width: tableRight - colTotal, align: "right" });
        doc.fillColor("#000000"); // reset
        y += bold ? 20 : 16;
      };

      const total = isCreditNote
        ? refundData?.transactions?.[0]?.amount ?? order.total_price
        : order.total_price;

      summaryLine("Subtotal", `${order.subtotal_price ?? "0.00"} ${currency}`);
      if (order.total_discounts && parseFloat(order.total_discounts) > 0) {
        summaryLine("Discount", `-${order.total_discounts} ${currency}`);
      }
      summaryLine("Tax", `${order.total_tax ?? "0.00"} ${currency}`);
      if (order.total_shipping && parseFloat(order.total_shipping) > 0) {
        summaryLine("Shipping", `${order.total_shipping} ${currency}`);
      }
      summaryLine(isCreditNote ? "Refunded total" : "Total", `${total ?? "0.00"} ${currency}`, true);

      // ── Footer / disclaimer ───────────────────────────────────
      doc.font("Helvetica").fontSize(8).fillColor("#888888");
      doc.text(
        "This document was generated automatically and is provided for invoicing purposes. " +
          "It is not legal or tax advice — please confirm compliance requirements for your jurisdiction with your accountant.",
        50,
        760,
        { width: 495 },
      );

      if (templateId === "simple-stripe") {
        // Bottom solid colored footer band
        doc.rect(0, 800, 595.28, 41.89).fill(accentColor);
        doc.fillColor("#ffffff").fontSize(8.5).font("Helvetica");
        doc.text(
          "Thank you for your business. For questions or concerns, contact " + (shop.legal_name || shop.shop_domain),
          50,
          815,
          { width: 495, align: "center" }
        );
      }
      else if (templateId === "full-breakdown") {
        // Bottom thin accent strip
        doc.rect(0, 833.89, 595.28, 8).fill(accentColor);
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
