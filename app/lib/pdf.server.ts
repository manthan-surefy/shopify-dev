import PDFDocument from "pdfkit";
import QRCode from "qrcode";

type RenderInvoiceArgs = {
  order: any;
  shop: any;
  invoiceNumber: string;
  isCreditNote?: boolean;
  refundData?: any;
  templateId?: string;
  customizations?: any;
};

function formatPdfDate(dateStr: string, format = "YYYY-MM-DD HH:mm:ss") {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const date = String(d.getDate()).padStart(2, "0");
  const hours = String(d.getHours()).padStart(2, "0");
  const minutes = String(d.getMinutes()).padStart(2, "0");
  const seconds = String(d.getSeconds()).padStart(2, "0");
  
  if (format === "2023-01-30") {
    return `${year}-${month}-${date}`;
  } else if (format === "30/01/2023") {
    return `${date}/${month}/${year}`;
  } else if (format === "01/30/2023") {
    return `${month}/${date}/${year}`;
  }
  return `${year}-${month}-${date} ${hours}:${minutes}:${seconds}`;
}

const drawPdfSocialIcon = (doc: any, brand: string, x: number, y: number, fontBold: string) => {
  let bgColor = "#1877f2";
  let label = "f";
  
  if (brand === "facebook") {
    bgColor = "#1877f2";
    label = "f";
  } else if (brand === "google_plus") {
    bgColor = "#db4437";
    label = "G+";
  } else if (brand === "instagram") {
    bgColor = "#e1306c";
    label = "ig";
  } else if (brand === "pinterest") {
    bgColor = "#bd081c";
    label = "P";
  } else if (brand === "twitter") {
    bgColor = "#000000";
    label = "X";
  } else if (brand === "youtube") {
    bgColor = "#ff0000";
    label = "yt";
  } else if (brand === "tiktok") {
    bgColor = "#010101";
    label = "tk";
  }

  doc.save();
  doc.circle(x + 9, y + 9, 9).fill(bgColor);
  
  doc.font(fontBold)
     .fontSize(brand === "google_plus" ? 6.5 : 7.5)
     .fillColor("#ffffff");
  
  const textWidth = doc.widthOfString(label);
  const textHeight = brand === "google_plus" ? 6 : 7;
  doc.text(label, x + 9 - textWidth / 2, y + 9 - textHeight / 2 - 0.5, { lineBreak: false });
  doc.restore();
};

const calculateHeaderRightHeight = (order: any, customizations: any) => {
  let linesCount = 0;
  if (customizations?.show_invoice_number !== false) linesCount += 1;
  if (customizations?.show_order_date !== false) linesCount += 1;
  if (customizations?.show_due_date) linesCount += 1;
  if (customizations?.show_order_number !== false) linesCount += 1;

  let height = linesCount * 13;
  const showHeaderTotal = (customizations?.show_order_total !== false) && (customizations?.show_order_amount !== false);
  if (showHeaderTotal) {
    height += 4 + 32; // gap (4) + box height (32)
  }
  return height;
};

const renderPdfHeaderBadges = (
  doc: any,
  order: any,
  invoiceNumber: string,
  docNumberLabel: string,
  customizations: any,
  startY: number,
  activeFont: string,
  textColor = "#4b5563"
) => {
  doc.fontSize(8.5).font(activeFont).fillColor(textColor);
  let rightY = startY;
  if (customizations?.show_invoice_number !== false) {
    doc.text(`${docNumberLabel} #: ${invoiceNumber}`, 340, rightY, { width: 215, align: "right" });
    rightY += 13;
  }
  if (customizations?.show_order_date !== false) {
    const dateVal = order.created_at || new Date().toISOString();
    doc.text(`Date: ${formatPdfDate(dateVal, customizations?.date_format)}`, 340, rightY, { width: 215, align: "right" });
    rightY += 13;
  }
  if (customizations?.show_due_date) {
    const dueDateVal = order.due_date || new Date(Date.now() + 30*24*60*60*1000).toISOString();
    doc.text(`Due date: ${formatPdfDate(dueDateVal, customizations?.date_format)}`, 340, rightY, { width: 215, align: "right" });
    rightY += 13;
  }
  if (customizations?.show_order_number !== false) {
    doc.text(`Order: ${order.order_name || ""}`, 340, rightY, { width: 215, align: "right" });
    rightY += 13;
  }

  // Draw Grand Total Box in Header if enabled
  const showHeaderTotal = (customizations?.show_order_total !== false) && (customizations?.show_order_amount !== false);
  if (showHeaderTotal) {
    const currency = order.currency || "USD";
    const currencySymbol = currency === "EUR" ? "€" : currency === "GBP" ? "£" : currency === "USD" ? "$" : `${currency} `;
    const totalVal = parseFloat(order.total_price || "0").toFixed(2);
    const totalText = `${currencySymbol}${totalVal}`;

    const boxWidth = 90;
    const boxHeight = 32;
    const boxX = 555 - boxWidth;
    const boxY = rightY + 4;

    doc.save();
    
    // Draw background (always white)
    doc.roundedRect(boxX, boxY, boxWidth, boxHeight, 5)
       .fillColor("#ffffff")
       .fill();

    // Draw border
    const isDarkBg = textColor === "#ffffff";
    const activeFontBold = activeFont.includes("Courier") ? "Courier-Bold" :
                           activeFont.includes("Times") ? "Times-Bold" : "Helvetica-Bold";

    doc.roundedRect(boxX, boxY, boxWidth, boxHeight, 5)
       .lineWidth(1.5)
       .strokeColor(isDarkBg ? "#ffffff" : "#111827")
       .stroke();

    // Draw label
    doc.fillColor("#6b7280")
       .font(activeFontBold)
       .fontSize(7)
       .text("GRAND TOTAL", boxX, boxY + 6, { width: boxWidth, align: "center" });

    // Draw value
    doc.fillColor("#111827")
       .font(activeFontBold)
       .fontSize(11) 
       .text(totalText, boxX, boxY + 16, { width: boxWidth, align: "center" });

    doc.restore();
  }
};

export function drawInvoiceOnDocument(
  doc: any,
  {
    order,
    shop,
    invoiceNumber,
    isCreditNote = false,
    refundData = null,
    templateId = "bold-banner",
    customizations = null,
  }: RenderInvoiceArgs,
  logoBuffer: Buffer | null,
  qrBuffer?: Buffer | null
) {
  const baseTemplateId = templateId.replace(/^(ps|rf|do|qt)-/, "");

  // Resolve document type descriptions
  let docTitle = "INVOICE";
  let docNumberLabel = "Invoice";
  if (templateId.startsWith("ps-")) {
    docTitle = "PACKING SLIP";
    docNumberLabel = "Slip";
  } else if (templateId.startsWith("rf-")) {
    docTitle = "REFUND";
    docNumberLabel = "Refund";
  } else if (templateId.startsWith("do-")) {
    docTitle = "DRAFT ORDER";
    docNumberLabel = "Draft";
  } else if (templateId.startsWith("qt-")) {
    docTitle = "QUOTATION";
    docNumberLabel = "Quote";
  } else if (isCreditNote) {
    docTitle = "CREDIT NOTE";
    docNumberLabel = "Refund";
  }
  
  const title = docTitle;
  const currency = order.currency || "";

  // ── Select Font Family mapping ─────────────────────────────
  let activeFont = "Helvetica";
  let activeFontBold = "Helvetica-Bold";

  const rawFont = customizations?.font || "Inter";
  if (rawFont.includes("Courier")) {
    activeFont = "Courier";
    activeFontBold = "Courier-Bold";
  } else if (rawFont.includes("Playfair") || rawFont.includes("Lora") || rawFont.includes("Merriweather")) {
    activeFont = "Times-Roman";
    activeFontBold = "Times-Bold";
  }

  // Helper to render text in a column at specific x coordinate with line spacing
  const renderColumn = (colTitle: string, lines: string[], x: number, colWidth: number, colStartY: number) => {
    let currentY = colStartY;
    doc.font(activeFontBold).fontSize(9.5).fillColor("#111827").text(colTitle, x, currentY, { width: colWidth, lineGap: 3 });
    currentY = doc.y + 4;
    
    doc.font(activeFont).fontSize(8.5).fillColor("#4b5563");
    for (const line of lines) {
      doc.text(line, x, currentY, { width: colWidth, lineGap: 2.5 });
      currentY = doc.y + 3;
    }
    return currentY;
  };

  // ── Select Accent Color ────────────────────────────────────
  let accentColor = customizations?.primary_color;
  if (!accentColor) {
    accentColor = "#1e90ff";
    if (baseTemplateId === "simple-stripe") accentColor = "#3b5bdb";
    else if (baseTemplateId === "minimal-paper") accentColor = "#1a1a1a";
    else if (baseTemplateId === "color-band") accentColor = "#0d8c7e";
    else if (baseTemplateId === "full-breakdown") accentColor = "#f97316";
  }

  // ── Page Background ────────────────────────────────────────
  if (baseTemplateId === "minimal-paper" || baseTemplateId === "color-band") {
    doc.save();
    const opacity = baseTemplateId === "minimal-paper" ? 0.05 : 0.06;
    doc.rect(0, 0, 595.28, 841.89).fillColor(accentColor).opacity(opacity).fill();
    doc.restore();
    doc.fillColor("#000000");
  }

  // ── Render Watermark ───────────────────────────────────────
  if (customizations?.show_watermark) {
    doc.save();
    doc.translate(297.64, 420.94);
    doc.rotate(-30);
    doc.fontSize(90);
    doc.font(activeFontBold);
    doc.fillColor("#dc2626");
    doc.opacity(0.06);
    const watermarkText = order.financial_status === "paid" ? "PAID" : "UNPAID";
    doc.text(watermarkText, -250, -45, { width: 500, align: "center" });
    doc.restore();
    doc.opacity(1.0);
  }

  // ── Header Layouts ─────────────────────────────────────────
  let headerEndY = 100;
  const rightColHeight = calculateHeaderRightHeight(order, customizations);

  if (baseTemplateId === "bold-banner") {
    const startY = 16;
    const bannerHeight = Math.max(75, startY + rightColHeight + 12);
    doc.rect(0, 0, 595.28, bannerHeight).fill(accentColor);
    
    let titleX = 40;
    if (logoBuffer) {
      try {
        doc.image(logoBuffer, 40, (bannerHeight - 40) / 2, { fit: [40, 40] });
        titleX = 95;
      } catch (e) {
        console.error("Failed to render logo in PDF (bold-banner):", e);
      }
    }

    doc.fillColor("#ffffff").fontSize(20).font(activeFontBold).text(title, titleX, (bannerHeight - 20) / 2);
    renderPdfHeaderBadges(doc, order, invoiceNumber, docNumberLabel, customizations, startY, activeFont, "#ffffff");
    headerEndY = bannerHeight + 10;
  }
  else if (baseTemplateId === "color-band") {
    const startY = 12;
    const bannerHeight = Math.max(60, startY + rightColHeight + 12);
    doc.rect(0, 0, 595.28, bannerHeight).fill(accentColor);
    
    let titleX = 40;
    if (logoBuffer) {
      try {
        doc.image(logoBuffer, 40, (bannerHeight - 40) / 2, { fit: [40, 40] });
        titleX = 95;
      } catch (e) {
        console.error("Failed to render logo in PDF (color-band):", e);
      }
    }

    doc.fillColor("#ffffff").fontSize(18).font(activeFontBold).text(title, titleX, (bannerHeight - 18) / 2);
    renderPdfHeaderBadges(doc, order, invoiceNumber, docNumberLabel, customizations, startY, activeFont, "#ffffff");
    headerEndY = bannerHeight + 15;
  }
  else if (baseTemplateId === "full-breakdown") {
    doc.rect(0, 0, 595.28, 6).fill(accentColor);
    
    let titleX = 40;
    if (logoBuffer) {
      try {
        doc.image(logoBuffer, 40, 20, { fit: [40, 40] });
        titleX = 95;
      } catch (e) {
        console.error("Failed to render logo in PDF (full-breakdown):", e);
      }
    }

    doc.fillColor("#111827").fontSize(20).font(activeFontBold).text(title, titleX, 24);
    const startY = 18;
    renderPdfHeaderBadges(doc, order, invoiceNumber, docNumberLabel, customizations, startY, activeFont, "#4b5563");
    headerEndY = startY + rightColHeight + 15;
  }
  else if (baseTemplateId === "minimal-paper") {
    let titleX = 40;
    if (logoBuffer) {
      try {
        doc.image(logoBuffer, 40, 25, { fit: [40, 40] });
        titleX = 95;
      } catch (e) {
        console.error("Failed to render logo in PDF (minimal-paper):", e);
      }
    }

    doc.fillColor("#111827").fontSize(20).font(activeFontBold).text(title, titleX, 32);
    const startY = 26;
    renderPdfHeaderBadges(doc, order, invoiceNumber, docNumberLabel, customizations, startY, activeFont, "#4b5563");
    headerEndY = startY + rightColHeight + 15;
  }
  else {
    // simple-stripe
    let titleX = 40;
    if (logoBuffer) {
      try {
        doc.image(logoBuffer, 40, 25, { fit: [40, 40] });
        titleX = 95;
      } catch (e) {
        console.error("Failed to render logo in PDF (simple-stripe):", e);
      }
    }

    doc.fillColor("#111827").fontSize(20).font(activeFontBold).text(title, titleX, 32);
    const startY = 26;
    renderPdfHeaderBadges(doc, order, invoiceNumber, docNumberLabel, customizations, startY, activeFont, "#4b5563");
    
    const stripeY = startY + rightColHeight + 8;
    doc.moveTo(40, stripeY).lineTo(555, stripeY).lineWidth(1.5).strokeColor(accentColor).stroke();
    headerEndY = stripeY + 13;
  }

  // ── Addresses Section (3 Columns Layout) ───────────────────
  doc.y = headerEndY + 18;
  const startYAddresses = doc.y;

  // Column 1: Store Details
  const shopAddr = [shop.address1, shop.city, shop.country].filter(Boolean).join(", ");
  const storeLines = [
    `Company: ${shop.legal_name || shop.store_name || ""}`,
    shop.phone ? `Phone: ${shop.phone}` : null,
    shop.email ? `Email: ${shop.email}` : null,
    shopAddr ? `Address: ${shopAddr}` : null,
    shop.zip ? `Postal: ${shop.zip}` : null,
    shop.tax_id ? `Tax ID: ${shop.tax_id}` : null,
  ].filter(Boolean) as string[];

  const col1EndY = renderColumn(shop.legal_name || shop.store_name || shop.shop_domain, storeLines, 40, 165, startYAddresses);

  // Column 2: Shipping Address
  const shippingLines: string[] = [];
  const shipping = order.shipping_address;
  if (customizations?.show_shipping_address !== false && shipping) {
    shippingLines.push(`Name: ${shipping.name || order.customer_name || ""}`);
    if (customizations?.show_company_info !== false && shipping.company) {
      shippingLines.push(`Company: ${shipping.company}`);
    }
    const shPhone = shipping.phone || order.billing_address?.phone || "";
    if (customizations?.show_shipping_phone !== false && shPhone) {
      shippingLines.push(`Phone: ${shPhone}`);
    }
    if (customizations?.show_shipping_email !== false && order.customer_email) {
      shippingLines.push(`Email: ${order.customer_email}`);
    }
    const shAddr = [shipping.address1, shipping.address2, shipping.city, shipping.province, shipping.zip, shipping.country].filter(Boolean).join(", ");
    if (shAddr) shippingLines.push(`Address: ${shAddr}`);
  }

  let col2EndY = startYAddresses;
  if (customizations?.show_shipping_address !== false && shippingLines.length > 0) {
    col2EndY = renderColumn("SHIPPING ADDRESS", shippingLines, 220, 165, startYAddresses);
  }

  // Column 3: Payment Information
  const billingLines: string[] = [];
  const billing = order.billing_address;
  if (customizations?.show_payment_address !== false && billing) {
    billingLines.push(`Name: ${billing.name || order.customer_name || ""}`);
    if (customizations?.show_company_info !== false && billing.company) {
      billingLines.push(`Company: ${billing.company}`);
    }
    const biAddr = [billing.address1, billing.address2, billing.city, billing.zip, billing.country].filter(Boolean).join(", ");
    if (biAddr) billingLines.push(`Address: ${biAddr}`);
    billingLines.push(`Status: ${order.financial_status || "Paid"}`);
    if (customizations?.show_payment_method !== false && order.gateway) {
      billingLines.push(`Method: ${order.gateway}`);
    }
    if (customizations?.show_credit_card !== false && order.payment_details?.credit_card_company) {
      billingLines.push(`${order.payment_details.credit_card_company}: **** **** **** ${order.payment_details.credit_card_number || "4242"}`);
    }
  }

  let col3EndY = startYAddresses;
  if (customizations?.show_payment_address !== false && billingLines.length > 0) {
    col3EndY = renderColumn("PAYMENT INFORMATION", billingLines, 395, 160, startYAddresses);
  }

  // Reset Y to the bottom of the tallest column
  doc.y = Math.max(col1EndY, col2EndY, col3EndY) + 20;
  doc.fillColor("#000000");

  // ── Line items table ──────────────────────────────────────
  const colItem = 40;
  const colQty = 240;
  const colPrice = 275;
  const colDiscount = 325;
  const colTax = 380;
  const colTaxAmount = 425;
  const colSubtotal = 495;
  const tableRight = 555;

  let y = doc.y;
  
  const barColor = baseTemplateId === "color-band" ? accentColor : "#1f2430";
  doc.rect(colItem - 5, y - 3, tableRight - colItem + 10, 18).fill(barColor);
  
  doc.fillColor("#ffffff").font(activeFontBold).fontSize(9);
  doc.text("Items", colItem, y + 1, { width: 195 });
  doc.text("Qty", colQty, y + 1, { width: 30, align: "right" });
  doc.text("Price", colPrice, y + 1, { width: 45, align: "right" });
  doc.text("Discount", colDiscount, y + 1, { width: 50, align: "right" });
  doc.text("Tax", colTax, y + 1, { width: 40, align: "right" });
  doc.text("Tax Amount", colTaxAmount, y + 1, { width: 65, align: "right" });
  doc.text("Subtotal", colSubtotal, y + 1, { width: 55, align: "right" });
  
  doc.fillColor("#000000");
  y += 18;

  doc.font(activeFont).fontSize(8.5).strokeColor("#000000");

  const items: any[] = isCreditNote
    ? refundData?.refund_line_items?.map((r: any) => ({
        title: r.line_item?.title || r.line_item?.name || "Refunded item",
        quantity: r.quantity,
        price: r.line_item?.price ?? r.subtotal,
        total_discount: r.line_item?.total_discount ?? "0",
        tax_lines: r.line_item?.tax_lines ?? [],
      })) || []
    : order.line_items || [];

  for (const li of items) {
    const qty = li.quantity ?? 1;
    const price = parseFloat(li.price ?? "0") || 0;
    const discount = parseFloat(li.total_discount || "0") || 0;
    
    const taxVal = li.tax_lines && li.tax_lines.length > 0
      ? li.tax_lines.reduce((acc: number, t: any) => acc + parseFloat(t.price || "0"), 0)
      : 0;

    const taxRateString = li.tax_lines && li.tax_lines.length > 0
      ? li.tax_lines.map((t: any) => `${(parseFloat(t.rate) * 100).toFixed(0)}%`).join(", ")
      : "0%";

    const lineTotal = (price * qty) - discount + taxVal;

    doc.font(activeFontBold).fontSize(8.5).text(li.title || "Item", colItem, y, { width: 195, lineGap: 1.5 });
    doc.font(activeFont).fontSize(8).fillColor("#4b5563");
    
    let detailsY = doc.y + 6;
    if (customizations?.show_product_sku !== false && li.sku) {
      doc.text(`SKU: ${li.sku}`, colItem, detailsY, { width: 195, lineGap: 1.5 });
      detailsY = doc.y + 4;
    }
    if (customizations?.show_product_variant !== false && li.variant_title) {
      doc.text(`Variant: ${li.variant_title}`, colItem, detailsY, { width: 195, lineGap: 1.5 });
      detailsY = doc.y + 4;
    }
    if (customizations?.show_product_weight && (li.weight || li.grams)) {
      const wText = li.weight || `${((li.grams || 0) / 1000).toFixed(2)} kg`;
      doc.text(`Weight: ${wText}`, colItem, detailsY, { width: 195, lineGap: 1.5 });
      detailsY = doc.y + 4;
    }
    if (customizations?.show_product_type && (li.product_type || li.type)) {
      doc.text(`Type: ${li.product_type || li.type}`, colItem, detailsY, { width: 195, lineGap: 1.5 });
      detailsY = doc.y + 4;
    }
    if (customizations?.show_properties && li.properties && li.properties.length > 0) {
      for (const p of li.properties) {
        doc.text(`${p.name}: ${p.value}`, colItem, detailsY, { width: 195, lineGap: 1.5 });
        detailsY = doc.y + 4;
      }
    }
    if (customizations?.show_product_tags && li.tags) {
      doc.text(`Tags: ${li.tags}`, colItem, detailsY, { width: 195, lineGap: 1.5 });
      detailsY = doc.y + 4;
    }
    if (customizations?.show_items_metafields && li.metafield) {
      doc.text(`Material: ${li.metafield}`, colItem, detailsY, { width: 195, lineGap: 1.5 });
      detailsY = doc.y + 4;
    }
    if (customizations?.show_variant_metafields && li.variant_metafield) {
      doc.text(`Color Code: ${li.variant_metafield}`, colItem, detailsY, { width: 195, lineGap: 1.5 });
      detailsY = doc.y + 4;
    }
    if (customizations?.show_barcode && li.barcode) {
      doc.text(`Barcode: ${li.barcode}`, colItem, detailsY, { width: 195, lineGap: 1.5 });
      detailsY = doc.y + 4;
    }
    if (customizations?.show_commercial_invoice && li.hs_code) {
      doc.text(`HS Code: ${li.hs_code}`, colItem, detailsY, { width: 195, lineGap: 1.5 });
      detailsY = doc.y + 4;
    }

    doc.fillColor("#111827");
    doc.text(String(qty), colQty, y, { width: 30, align: "right" });
    doc.text(price.toFixed(2), colPrice, y, { width: 45, align: "right" });
    doc.text(discount.toFixed(2), colDiscount, y, { width: 50, align: "right" });
    doc.text(taxRateString, colTax, y, { width: 40, align: "right" });
    doc.text(taxVal.toFixed(2), colTaxAmount, y, { width: 65, align: "right" });
    doc.font(activeFontBold).text(lineTotal.toFixed(2), colSubtotal, y, { width: 55, align: "right" });

    // advance Y beyond tallest printed content
    y = Math.max(detailsY, doc.y) + 10;

    // Draw separator line below item row
    doc.moveTo(colItem - 5, y - 3).lineTo(tableRight + 5, y - 3).strokeColor("#e5e7eb").lineWidth(0.5).stroke();
    y += 5;
  }

  if (baseTemplateId !== "color-band") {
    doc.moveTo(colItem, y).lineTo(tableRight, y).strokeColor("#cccccc").lineWidth(1).stroke();
  }
  y += 10;

  // Draw Total quantity if enabled
  if (customizations?.show_total_qty) {
    const totalQty = items.reduce((acc: number, item: any) => acc + parseInt(item.quantity || "1"), 0);
    doc.font(activeFontBold).fontSize(8.5).fillColor("#4b5563");
    doc.text(`Total quantity: ${totalQty}`, colItem, y, { width: 195, align: "left" });
    y += 15;
  }

  // ── Totals Box and Customer Notes Side-by-side ───────────
  const footerStartY = y;
  let totalsBoxHeight = 85;
  const boxX = colTaxAmount - 20;
  const boxWidth = tableRight - boxX + 5;

  if (customizations?.show_order_total !== false) {
    const total = isCreditNote
      ? refundData?.transactions?.[0]?.amount ?? order.total_price
      : order.total_price;

    let rows = 0;
    if (customizations?.show_order_subtotal !== false) rows += 1;
    if (customizations?.show_order_discount !== false && !isCreditNote && order.total_discounts && parseFloat(order.total_discounts) > 0) rows += 1;
    if (customizations?.show_order_tax !== false) rows += 1;
    if (customizations?.show_order_shipping !== false && !isCreditNote && order.total_shipping && parseFloat(order.total_shipping) > 0) rows += 1;
    if (customizations?.show_order_duties) rows += 1;

    let boxHeight = 20 + (rows * 15);
    if (isCreditNote) {
      boxHeight += 10 + 20;
    } else {
      boxHeight += 10 + 20; // Grand total
      if (customizations?.show_order_paid !== false) boxHeight += 10 + 15;
      if (customizations?.show_order_refund !== false && parseFloat(order.total_refunded || "0") > 0) boxHeight += 15;
      if (customizations?.show_order_net_payment !== false) boxHeight += 15;
      if (customizations?.show_order_balance !== false) boxHeight += 24;
    }
    totalsBoxHeight = boxHeight;

    // Render Totals Box
    doc.roundedRect(boxX, footerStartY - 2, boxWidth, boxHeight, 6)
       .fillAndStroke("#ffffff", "#e5e7eb");
    doc.fillColor("#000000");

    let currentY = footerStartY + 8;
    const drawRow = (label: string, val: string, isBold = false, color = "#111827", fontSize = 9) => {
      doc.font(isBold ? activeFontBold : activeFont)
         .fontSize(fontSize)
         .fillColor(color);
      doc.text(label, boxX + 12, currentY, { width: 100, align: "left" });
      doc.text(val, colSubtotal - 30, currentY, { width: tableRight - (colSubtotal - 30) - 4, align: "right" });
      currentY += isBold ? 20 : 15;
    };

    if (customizations?.show_order_subtotal !== false) {
      const subTotalLabel = customizations?.show_order_exclude_tax ? "Subtotal (excl. tax)" : "Subtotal";
      drawRow(subTotalLabel, `${parseFloat(order.subtotal_price ?? "0.00").toFixed(2)} ${currency}`, false, "#4b5563");
    }

    if (customizations?.show_order_discount !== false && !isCreditNote && order.total_discounts && parseFloat(order.total_discounts) > 0) {
      const discountLabel = customizations?.show_order_discount_reason ? "Discount (Summer Promo)" : "Discount";
      drawRow(discountLabel, `-${parseFloat(order.total_discounts).toFixed(2)} ${currency}`, false, "#4b5563");
    }

    if (customizations?.show_order_tax !== false) {
      drawRow("Tax", `${parseFloat(order.total_tax ?? "0.00").toFixed(2)} ${currency}`, false, "#4b5563");
      if (!customizations?.show_group_tax_lines && order.tax_lines) {
        for (const tl of order.tax_lines) {
          drawRow(`  ${tl.title || "Tax"} (${((parseFloat(tl.rate) || 0) * 100).toFixed(0)}%)`, `${parseFloat(tl.price || "0").toFixed(2)} ${currency}`, false, "#6b7280", 8);
        }
      }
    }

    if (customizations?.show_order_shipping !== false && !isCreditNote && order.total_shipping && parseFloat(order.total_shipping) > 0) {
      const shippingLabel = customizations?.show_order_shipping_rate_name ? "Shipping (Standard)" : "Shipping";
      drawRow(shippingLabel, `${parseFloat(order.total_shipping).toFixed(2)} ${currency}`, false, "#4b5563");
    }

    if (customizations?.show_order_duties) {
      drawRow("Duties", `15.00 ${currency}`, false, "#4b5563");
    }

    doc.moveTo(boxX + 8, currentY + 3)
       .lineTo(tableRight - 4, currentY + 3)
       .lineWidth(0.5)
       .dash(2, { space: 2 })
       .strokeColor("#e5e7eb")
       .stroke();
    doc.undash();
    currentY += 10;

    if (isCreditNote) {
      drawRow("Refunded total", `${parseFloat(total ?? "0.00").toFixed(2)} ${currency}`, true, accentColor, 10);
    } else {
      drawRow("Grand total", `${parseFloat(order.total_price ?? "0.00").toFixed(2)} ${currency}`, true, "#111827", 10);

      let hasSep = false;
      const drawGrandSep = () => {
        if (hasSep) return;
        doc.moveTo(boxX + 8, currentY + 2)
           .lineTo(tableRight - 4, currentY + 2)
           .lineWidth(0.5)
           .strokeColor("#e5e7eb")
           .stroke();
        currentY += 10;
        hasSep = true;
      };

      if (customizations?.show_order_paid !== false) {
        drawGrandSep();
        const totalPaid = order.financial_status === "paid" ? parseFloat(order.total_price || "0") : 0;
        drawRow("Paid by customer", `${totalPaid.toFixed(2)} ${currency}`, false, "#4b5563");
      }

      if (customizations?.show_order_refund !== false && parseFloat(order.total_refunded || "0") > 0) {
        drawGrandSep();
        drawRow("Refunded", `-${parseFloat(order.total_refunded).toFixed(2)} ${currency}`, false, "#4b5563");
      }

      if (customizations?.show_order_net_payment !== false) {
        drawGrandSep();
        const netPayment = parseFloat(order.total_price || "0") - parseFloat(order.total_refunded || "0");
        drawRow("Net payment", `${netPayment.toFixed(2)} ${currency}`, false, "#4b5563");
      }

      if (customizations?.show_order_balance !== false) {
        drawGrandSep();
        const balance = order.financial_status === "paid" ? 0 : parseFloat(order.total_price || "0");
        doc.roundedRect(boxX + 6, currentY - 2, boxWidth - 12, 18, 3)
           .fill("#fef2f2");
        doc.font(activeFontBold)
           .fontSize(9.5)
           .fillColor("#991b1b");
        doc.text("Balance", boxX + 12, currentY + 2, { width: 75, align: "left" });
        doc.text(`${balance.toFixed(2)} ${currency}`, colSubtotal - 30, currentY + 2, { width: tableRight - (colSubtotal - 30) - 4, align: "right" });
        currentY += 24;
      }
    }
  }

  // Draw Customer Notes on the left matching preview grey card styling
  if (customizations?.show_customer_note || customizations?.show_extra_order_notes !== false) {
    const noteText = order.note || "The order note example";
    const notesWidth = 240;
    const notesHeight = totalsBoxHeight;

    doc.roundedRect(colItem, footerStartY - 2, notesWidth, notesHeight, 6)
       .fill("#f9fafb");
    
    doc.rect(colItem, footerStartY - 2, 4, notesHeight)
       .fill(accentColor);
    
    doc.font(activeFontBold).fontSize(9.5).fillColor("#111827").text("Notes:", colItem + 14, footerStartY + 8, { width: notesWidth - 20 });
    doc.font(activeFont).fontSize(8.5).fillColor("#4b5563").text(noteText, colItem + 14, footerStartY + 22, { width: notesWidth - 28, lineGap: 3 });
  }

  // Advance Y coordinate beyond the tallest box with extra spacing
  const notesHeightUsed = (customizations?.show_customer_note || customizations?.show_extra_order_notes !== false) ? totalsBoxHeight : 0;
  const totalsHeightUsed = (customizations?.show_order_total !== false) ? totalsBoxHeight : 0;
  y = footerStartY + Math.max(notesHeightUsed, totalsHeightUsed) + 20;

  // ── Barcode & Signature Section ────────────────────────────
  if (customizations?.show_extra_barcode !== false || customizations?.show_signature) {
    let barcodeY = y + 5;
    if (customizations?.show_extra_barcode !== false) {
      const barcodeType = customizations?.barcode_type || "QR Code";
      doc.font(activeFontBold).fontSize(8.5).fillColor("#6b7280").text(`Order Barcode (${barcodeType})`, colItem, barcodeY);
      
      if (barcodeType === "QR Code") {
        if (qrBuffer) {
          try {
            doc.image(qrBuffer, colItem, barcodeY + 12, { width: 55, height: 55 });
          } catch (imgErr) {
            console.error("Error embedding QR code image in PDF:", imgErr);
          }
        } else {
          doc.rect(colItem, barcodeY + 12, 40, 40).strokeColor("#e5e7eb").lineWidth(0.5).stroke();
        }
      } else {
        let lx = colItem;
        const lineHeights = 28;
        doc.rect(colItem, barcodeY + 12, 110, lineHeights).fill("#ffffff");
        const barWidths = [3, 1, 4, 2, 1, 3, 5, 2, 1, 3, 4, 1, 2, 4, 1, 3, 5, 2, 1, 3, 4, 2, 1, 3, 4, 1, 2, 4, 1];
        let isBlack = true;
        for (const w of barWidths) {
          if (isBlack) {
            doc.rect(lx, barcodeY + 14, w, lineHeights - 4).fill("#111827");
          }
          lx += w + 1;
          isBlack = !isBlack;
        }
        doc.font(activeFont).fontSize(7.5).fillColor("#4b5563").text(customizations?.show_custom_barcode_content ? "CUSTOM_CONTENT" : (order.name || "#1004"), colItem, barcodeY + 12 + lineHeights, { width: 110, align: "center" });
      }
    }

    if (customizations?.show_signature) {
      const sigX = tableRight - 130;
      doc.moveTo(sigX, barcodeY + 30).lineTo(tableRight, barcodeY + 30).lineWidth(1.2).strokeColor("#111827").stroke();
      doc.font(activeFontBold).fontSize(9).fillColor("#4b5563").text("Authorized Signature", sigX, barcodeY + 35, { width: 130, align: "center" });
    }

    y += 60;
  }

  // ── Custom Footer Notes ──────────────────────────────────
  if (customizations?.show_extra_footer_notes !== false && customizations?.footer_text) {
    doc.font(activeFont).fontSize(8.5).fillColor("#4b5563");
    doc.text(customizations.footer_text, 40, y, { width: 515, align: "center", lineGap: 2.5 });
    y = doc.y + 15;
  }

  // ── Social Icons & Domain Row ─────────────────────────────
  y = Math.max(y + 20, 680);
  const socialBrands: string[] = [];
  if (customizations?.show_social_page) {
    if (customizations.facebook_url) socialBrands.push("facebook");
    if (customizations.google_plus_url) socialBrands.push("google_plus");
    if (customizations.instagram_url) socialBrands.push("instagram");
    if (customizations.pinterest_url) socialBrands.push("pinterest");
    if (customizations.twitter_url) socialBrands.push("twitter");
    if (customizations.youtube_url) socialBrands.push("youtube");
    if (customizations.tiktok_url) socialBrands.push("tiktok");
  }
  
  const storeDomainVal = customizations?.show_store_domain !== false
    ? (customizations?.store_domain || shop?.shop_domain || "bhavindev.myshopify.com")
    : "";

  if (socialBrands.length > 0 || storeDomainVal) {
    doc.font(activeFontBold).fontSize(9.5).fillColor("#6b7280");
    doc.text("Thank you for your purchase!", 40, y, { width: 515, align: "center" });
    y = doc.y + 8;

    if (socialBrands.length > 0) {
      const totalWidth = socialBrands.length * 18 + (socialBrands.length - 1) * 8;
      let startIconX = 297.64 - totalWidth / 2;
      
      for (const brand of socialBrands) {
        drawPdfSocialIcon(doc, brand, startIconX, y, activeFontBold);
        startIconX += 26;
      }
      y += 26;
    }

    if (storeDomainVal) {
      doc.font(activeFont).fontSize(8.5).fillColor("#888888");
      doc.text(storeDomainVal, 40, y, { width: 515, align: "center" });
    }
  }

  // Temporarily set bottom margin to 0 for absolute footer rendering to prevent auto page break
  const savedBottomMargin = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;

  // Disclaimer footer text absolute positioning at the bottom of the page
  const disclaimerY = baseTemplateId === "simple-stripe" ? 750 : 770;
  doc.font(activeFont).fontSize(7.5).fillColor("#888888");
  doc.text(
    "This document was generated automatically and is provided for invoicing purposes. " +
      "It is not legal or tax advice — please confirm compliance requirements for your jurisdiction with your accountant.",
    40,
    disclaimerY,
    { width: 515, lineBreak: false }
  );

  if (baseTemplateId === "simple-stripe") {
    doc.rect(0, 795, 595.28, 46.89).fill(accentColor);
    doc.fillColor("#ffffff").fontSize(8).font(activeFont);
    doc.text(
      "Thank you for your business. For questions or concerns, contact " + (shop.legal_name || shop.shop_domain),
      40,
      812,
      { width: 515, align: "center", lineBreak: false }
    );
  }
  else if (baseTemplateId === "full-breakdown") {
    doc.rect(0, 835.89, 595.28, 6).fill(accentColor);
  }

  doc.page.margins.bottom = savedBottomMargin;
}

export function renderInvoicePdf({
  order,
  shop,
  invoiceNumber,
  isCreditNote = false,
  refundData = null,
  templateId = "bold-banner",
  customizations = null,
}: RenderInvoiceArgs): Promise<Buffer> {
  return new Promise(async (resolve, reject) => {
    try {
      // 1. Fetch logo image from settings (or overridden template customization)
      let logoBuffer: Buffer | null = null;
      const logoUrl = customizations?.logo_url || shop?.logo_url;
      const logoEnabled = customizations?.logo_enabled !== false;
      if (logoEnabled && logoUrl) {
        if (logoUrl.startsWith("data:")) {
          try {
            const matches = logoUrl.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
            if (matches && matches.length === 3) {
              logoBuffer = Buffer.from(matches[2], "base64");
            }
          } catch (err) {
            console.error("Failed to parse base64 logo image:", err);
          }
        } else if (logoUrl.startsWith("http://") || logoUrl.startsWith("https://")) {
          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 4000);
            const res = await fetch(logoUrl, { signal: controller.signal });
            clearTimeout(timeoutId);
            if (res.ok) {
              const arrayBuffer = await res.arrayBuffer();
              logoBuffer = Buffer.from(arrayBuffer);
            }
          } catch (err) {
            console.error("Failed to fetch logo image:", err);
          }
        }
      }

      // 2. Generate QR code PNG buffer pointing to public order details route
      let qrBuffer: Buffer | null = null;
      try {
        const appUrl = (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "");
        const orderIdParam = order.shopify_order_id || order._id || order.order_number;
        const orderDetailsUrl = `${appUrl}/orders/${orderIdParam}`;
        qrBuffer = await QRCode.toBuffer(orderDetailsUrl, {
          type: "png",
          width: 150,
          margin: 1,
          color: {
            dark: "#111827",
            light: "#ffffff",
          },
        });
      } catch (err) {
        console.error("Failed to generate QR code PNG:", err);
      }

      // Initialize A4 page document with balanced 40 points margin for a spacious layout
      const doc = new PDFDocument({ size: "A4", margin: 40 });
      const chunks: Buffer[] = [];
      doc.on("data", (chunk: Buffer) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      drawInvoiceOnDocument(doc, {
        order,
        shop,
        invoiceNumber,
        isCreditNote,
        refundData,
        templateId,
        customizations
      }, logoBuffer, qrBuffer);

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

type RenderBulkInvoiceArgs = {
  orders: any[];
  shop: any;
  settings: any;
  documentType: "invoice" | "packing_slip" | "refund";
  invoicesMap: Record<string, any>;
};

export function renderBulkInvoicePdf({
  orders,
  shop,
  settings,
  documentType,
  invoicesMap,
}: RenderBulkInvoiceArgs): Promise<Buffer> {
  return new Promise(async (resolve, reject) => {
    try {
      let templateId = settings.selected_template_id || "bold-banner";
      let isCreditNote = false;
      if (documentType === "packing_slip") {
        templateId = settings.selected_template_packing_slip_id || "ps-bold-banner";
      } else if (documentType === "refund") {
        templateId = settings.selected_template_refund_id || "rf-bold-banner";
        isCreditNote = true;
      }

      let customizations = null;
      if (settings.template_customizations) {
        customizations = settings.template_customizations instanceof Map
          ? settings.template_customizations.get(templateId)
          : (settings.template_customizations as any)[templateId];
      }

      // Fetch logo once
      let logoBuffer: Buffer | null = null;
      const logoUrl = customizations?.logo_url || shop?.logo_url;
      const logoEnabled = customizations?.logo_enabled !== false;
      if (logoEnabled && logoUrl) {
        if (logoUrl.startsWith("data:")) {
          try {
            const matches = logoUrl.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
            if (matches && matches.length === 3) {
              logoBuffer = Buffer.from(matches[2], "base64");
            }
          } catch (err) {
            console.error("Failed to parse base64 logo image:", err);
          }
        } else if (logoUrl.startsWith("http://") || logoUrl.startsWith("https://")) {
          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 4000);
            const res = await fetch(logoUrl, { signal: controller.signal });
            clearTimeout(timeoutId);
            if (res.ok) {
              const arrayBuffer = await res.arrayBuffer();
              logoBuffer = Buffer.from(arrayBuffer);
            }
          } catch (err) {
            console.error("Failed to fetch logo image:", err);
          }
        }
      }

      const doc = new PDFDocument({ size: "A4", margin: 40 });
      const chunks: Buffer[] = [];
      doc.on("data", (chunk: Buffer) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      for (let i = 0; i < orders.length; i++) {
        const order = orders[i];
        if (i > 0) {
          doc.addPage();
        }

        const invoice = invoicesMap[order.shopify_order_id];
        let docNumber = order.order_name || "";
        if (invoice) {
          docNumber = documentType === "packing_slip" ? invoice.packing_slip_number : invoice.invoice_number;
        }

        let refundData = null;
        if (documentType === "refund") {
          refundData = order.refunds?.[0] || null;
        }

        let qrBuffer: Buffer | null = null;
        try {
          const appUrl = (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "");
          const orderIdParam = order.shopify_order_id || order._id || order.order_number;
          const orderDetailsUrl = `${appUrl}/orders/${orderIdParam}`;
          qrBuffer = await QRCode.toBuffer(orderDetailsUrl, {
            type: "png",
            width: 150,
            margin: 1,
            color: {
              dark: "#111827",
              light: "#ffffff",
            },
          });
        } catch (err) {
          console.error("Failed to generate QR code PNG for bulk item:", err);
        }

        drawInvoiceOnDocument(doc, {
          order,
          shop,
          invoiceNumber: docNumber,
          isCreditNote,
          refundData,
          templateId,
          customizations,
        }, logoBuffer, qrBuffer);
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
