/* eslint-disable */
// @ts-nocheck
import { useState, useEffect } from "react";
import type { MetaFunction, LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useFetcher } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { ShopSettings, Order, Shop } from "../lib/models.server";

export const meta: MetaFunction = () => {
  return [{ title: "Templates · Vify Order Printer" }];
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  const settings = await ShopSettings.findOne({ shop_domain: session.shop }).lean<any>();
  const shop = await Shop.findOne({ shop_domain: session.shop }).lean<any>();

  // Retrieve the latest order created in this shop
  const lastOrder = await Order.findOne({ shop_domain: session.shop })
    .sort({ created_at: -1 })
    .lean<any>();

  let templateCustomizations = {};
  if (settings?.template_customizations) {
    if (typeof settings.template_customizations.toJSON === "function") {
      templateCustomizations = settings.template_customizations.toJSON();
    } else if (settings.template_customizations instanceof Map) {
      templateCustomizations = Object.fromEntries(settings.template_customizations);
    } else {
      templateCustomizations = JSON.parse(JSON.stringify(settings.template_customizations));
    }
  }

  return {
    selectedTemplateId: settings?.selected_template_id || "bold-banner",
    selectedTemplatePackingSlipId: settings?.selected_template_packing_slip_id || "ps-bold-banner",
    selectedTemplateRefundId: settings?.selected_template_refund_id || "rf-bold-banner",
    selectedTemplateDraftOrdersId: settings?.selected_template_draft_orders_id || "do-bold-banner",
    selectedTemplateQuotationId: settings?.selected_template_quotation_id || "qt-bold-banner",
    templateCustomizations,
    shop: shop ? JSON.parse(JSON.stringify(shop)) : null,
    lastOrder: lastOrder ? JSON.parse(JSON.stringify(lastOrder)) : null,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "apply_template") {
    const templateId = String(form.get("templateId"));
    let field = "selected_template_id";
    if (templateId.startsWith("ps-")) field = "selected_template_packing_slip_id";
    else if (templateId.startsWith("rf-")) field = "selected_template_refund_id";
    else if (templateId.startsWith("do-")) field = "selected_template_draft_orders_id";
    else if (templateId.startsWith("qt-")) field = "selected_template_quotation_id";

    try {
      const updated = await ShopSettings.findOneAndUpdate(
        { shop_domain: session.shop },
        { $set: { [field]: templateId } },
        { upsert: true, new: true }
      );
      return {
        ok: true,
        intent,
        selectedTemplateId: updated.selected_template_id || "bold-banner",
        selectedTemplatePackingSlipId: updated.selected_template_packing_slip_id || "ps-bold-banner",
        selectedTemplateRefundId: updated.selected_template_refund_id || "rf-bold-banner",
        selectedTemplateDraftOrdersId: updated.selected_template_draft_orders_id || "do-bold-banner",
        selectedTemplateQuotationId: updated.selected_template_quotation_id || "qt-bold-banner",
      };
    } catch (err: any) {
      console.error("Database update error:", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  if (intent === "save_template_customizations") {
    const templateId = form.get("templateId") as string;

    try {
      let settings = await ShopSettings.findOne({ shop_domain: session.shop });
      if (!settings) {
        settings = new ShopSettings({ shop_domain: session.shop });
      }

      if (!settings.template_customizations) {
        settings.template_customizations = new Map();
      }

      const updatedCustomization: any = {};
      for (const key of form.keys()) {
        if (key === "intent" || key === "templateId") continue;
        const val = form.get(key);
        if (val === "true") {
          updatedCustomization[key] = true;
        } else if (val === "false") {
          updatedCustomization[key] = false;
        } else {
          updatedCustomization[key] = val;
        }
      }

      settings.template_customizations.set(templateId, updatedCustomization);
      settings.markModified("template_customizations");

      const updated = await settings.save();

      let templateCustomizations = {};
      if (updated?.template_customizations) {
        if (typeof updated.template_customizations.toJSON === "function") {
          templateCustomizations = updated.template_customizations.toJSON();
        } else if (updated.template_customizations instanceof Map) {
          templateCustomizations = Object.fromEntries(updated.template_customizations);
        } else {
          templateCustomizations = JSON.parse(JSON.stringify(updated.template_customizations));
        }
      }

      return {
        ok: true,
        intent,
        selectedTemplateId: updated.selected_template_id,
        templateCustomizations
      };
    } catch (err: any) {
      console.error("Save template customizations error:", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  return { ok: false };
};

type DocType = "Invoice" | "Packing Slip" | "Refund" | "Draft Orders" | "Quotation";
type Orientation = "Landscape" | "Portrait";

interface Template {
  id: string;
  name: string;
  orientation: Orientation;
  accent: string;
}

interface CustomizationOptions {
  logo_url?: string;
  logo_enabled?: boolean;
  primary_color?: string;
  font?: string;
  show_order_info?: boolean;
  show_payment_info?: boolean;
  show_shipping_info?: boolean;
  show_customer_info?: boolean;
  show_items_info?: boolean;
  show_order_total?: boolean;
  footer_text?: string;
  show_social?: boolean;
  
  // New options from screenshots
  show_order_number?: boolean;
  show_invoice_number?: boolean;
  show_custom_invoice_number?: boolean;
  show_purchase_order_number?: boolean;
  show_order_date?: boolean;
  show_due_date?: boolean;
  date_format?: string;
  show_order_amount?: boolean;
  show_order_tags?: boolean;
  show_order_metafields?: boolean;
  show_payment_address?: boolean;
  show_payment_method?: boolean;
  show_credit_card?: boolean;
  show_company_info?: boolean;
  show_shipping_address?: boolean;
  show_shipping_email?: boolean;
  show_shipping_phone?: boolean;
  show_customer_note?: boolean;
  show_customer_metafields?: boolean;
  show_product_image?: boolean;
  show_product_sku?: boolean;
  show_product_weight?: boolean;
  show_product_variant?: boolean;
  show_product_type?: boolean;
  show_discount?: boolean;
  show_discount_reason?: boolean;
  show_compare_at_price?: boolean;
  item_price_exclude_tax?: boolean;
  subtotal_include_tax?: boolean;
  item_price_after_discount?: boolean;
  show_total_qty?: boolean;
  show_item_total_tax?: boolean;
  show_properties?: boolean;
  use_translation_for_title?: boolean;
  show_product_tags?: boolean;
  show_items_metafields?: boolean;
  show_variant_metafields?: boolean;
  show_barcode?: boolean;
  show_commercial_invoice?: boolean;
  group_same_variant_items?: boolean;
  
  // Order totals details
  show_order_subtotal?: boolean;
  show_order_discount?: boolean;
  show_order_discount_reason?: boolean;
  show_order_shipping?: boolean;
  show_order_shipping_rate_name?: boolean;
  show_order_exclude_tax?: boolean;
  show_order_duties?: boolean;
  show_order_tax?: boolean;
  show_group_tax_lines?: boolean;
  show_order_paid?: boolean;
  show_order_refund?: boolean;
  show_order_net_payment?: boolean;
  show_order_balance?: boolean;
  
  // Extra information settings
  show_extra_barcode?: boolean;
  barcode_type?: string;
  show_custom_barcode_content?: boolean;
  show_extra_order_notes?: boolean;
  show_extra_footer_notes?: boolean;
  show_store_domain?: boolean;
  store_domain?: string;
  show_signature?: boolean;
  show_watermark?: boolean;
  
  // Social information settings
  show_social_page?: boolean;
  facebook_url?: string;
  google_plus_url?: string;
  instagram_url?: string;
  twitter_url?: string;
  youtube_url?: string;
  tiktok_url?: string;
  pinterest_url?: string;
}

const TABS: DocType[] = ["Invoice", "Packing Slip", "Refund", "Draft Orders", "Quotation"];

const TEMPLATES: Record<DocType, Template[]> = {
  Invoice: [
    { id: "bold-banner", name: "Bold Banner", orientation: "Portrait", accent: "#1e90ff" },
    { id: "simple-stripe", name: "Simple Stripe", orientation: "Portrait", accent: "#3b5bdb" },
    { id: "minimal-paper", name: "Minimal Paper", orientation: "Portrait", accent: "#1a1a1a" },
    { id: "color-band", name: "Color Band", orientation: "Portrait", accent: "#0d8c7e" },
    { id: "full-breakdown", name: "Full Breakdown", orientation: "Portrait", accent: "#f97316" },
  ],
  "Packing Slip": [
    { id: "ps-bold-banner", name: "Bold Banner", orientation: "Portrait", accent: "#1e90ff" },
    { id: "ps-simple-stripe", name: "Simple Stripe", orientation: "Portrait", accent: "#3b5bdb" },
    { id: "ps-minimal-paper", name: "Minimal Paper", orientation: "Portrait", accent: "#1a1a1a" },
    { id: "ps-color-band", name: "Color Band", orientation: "Portrait", accent: "#0d8c7e" },
    { id: "ps-full-breakdown", name: "Full Breakdown", orientation: "Portrait", accent: "#f97316" },
  ],
  Refund: [
    { id: "rf-bold-banner", name: "Bold Banner", orientation: "Portrait", accent: "#1e90ff" },
    { id: "rf-simple-stripe", name: "Simple Stripe", orientation: "Portrait", accent: "#3b5bdb" },
    { id: "rf-minimal-paper", name: "Minimal Paper", orientation: "Portrait", accent: "#1a1a1a" },
    { id: "rf-color-band", name: "Color Band", orientation: "Portrait", accent: "#0d8c7e" },
    { id: "rf-full-breakdown", name: "Full Breakdown", orientation: "Portrait", accent: "#f97316" },
  ],
  "Draft Orders": [
    { id: "do-bold-banner", name: "Bold Banner", orientation: "Portrait", accent: "#1e90ff" },
    { id: "do-simple-stripe", name: "Simple Stripe", orientation: "Portrait", accent: "#3b5bdb" },
    { id: "do-minimal-paper", name: "Minimal Paper", orientation: "Portrait", accent: "#1a1a1a" },
    { id: "do-color-band", name: "Color Band", orientation: "Portrait", accent: "#0d8c7e" },
    { id: "do-full-breakdown", name: "Full Breakdown", orientation: "Portrait", accent: "#f97316" },
  ],
  Quotation: [
    { id: "qt-bold-banner", name: "Bold Banner", orientation: "Portrait", accent: "#1e90ff" },
    { id: "qt-simple-stripe", name: "Simple Stripe", orientation: "Portrait", accent: "#3b5bdb" },
    { id: "qt-minimal-paper", name: "Minimal Paper", orientation: "Portrait", accent: "#1a1a1a" },
    { id: "qt-color-band", name: "Color Band", orientation: "Portrait", accent: "#0d8c7e" },
    { id: "qt-full-breakdown", name: "Full Breakdown", orientation: "Portrait", accent: "#f97316" },
  ],
};

const getTemplateBgColor = (templateId: string | undefined, primaryColor: string | undefined) => {
  if (!templateId) return "#ffffff";
  const baseId = templateId.replace(/^(ps|rf|do|qt)-/, "");
  if (baseId === "minimal-paper") {
    return (primaryColor || "#1a1a1a") + "0d"; // 5% opacity wash
  }
  if (baseId === "color-band") {
    return (primaryColor || "#0d8c7e") + "0f"; // 6% opacity wash (similar to tint(color, 94))
  }
  return "#ffffff";
};

/** TemplatePreview outputs a fully detailed, styled HTML printed invoice sheet matching the user's detailed layout */
function TemplatePreview({ template, customizations, shop, lastOrder }: { template: Template; customizations?: CustomizationOptions; shop?: any; lastOrder?: any }) {
  const { id } = template;
  const accent = customizations?.primary_color || template.accent;

  const getFontFamily = (fontName: string) => {
    if (!fontName) return '"Inter", sans-serif';
    if (fontName.includes(",") || fontName.includes("sans-serif") || fontName.includes("serif") || fontName.includes("monospace")) {
      return fontName;
    }
    switch (fontName) {
      case "Inter": return '"Inter", sans-serif';
      case "Roboto": return '"Roboto", sans-serif';
      case "Playfair Display": return '"Playfair Display", serif';
      case "Courier Prime": return '"Courier Prime", monospace';
      case "Montserrat": return '"Montserrat", sans-serif';
      case "Poppins": return '"Poppins", sans-serif';
      case "Open Sans": return '"Open Sans", sans-serif';
      case "Lora": return '"Lora", serif';
      case "Merriweather": return '"Merriweather", serif';
      case "Oswald": return '"Oswald", sans-serif';
      case "system-ui": return 'system-ui, sans-serif';
      default: return '"Inter", sans-serif';
    }
  };
  const fontFamily = getFontFamily(customizations?.font || "Inter");

  const baseId = id.replace(/^(ps|rf|do|qt)-/, "");

  let docTitle = "INVOICE";
  let docNumberLabel = "Invoice";
  if (id.startsWith("ps-")) {
    docTitle = "PACKING SLIP";
    docNumberLabel = "Slip";
  } else if (id.startsWith("rf-")) {
    docTitle = "REFUND";
    docNumberLabel = "Refund";
  } else if (id.startsWith("do-")) {
    docTitle = "DRAFT ORDER";
    docNumberLabel = "Draft";
  } else if (id.startsWith("qt-")) {
    docTitle = "QUOTATION";
    docNumberLabel = "Quote";
  }

  // Formatted date helper
  const getDynamicFallbackDate = (daysOffset = 0) => {
    const d = new Date();
    d.setDate(d.getDate() + daysOffset);
    return d.toISOString();
  };

  const orderDateStr = lastOrder?.created_at || getDynamicFallbackDate(0);
  const dueDateStr = lastOrder?.due_date || getDynamicFallbackDate(30);
  const formatDate = (dateStr: string, format: string) => {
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
    // Default YYYY-MM-DD HH:mm:ss
    return `${year}-${month}-${date} ${hours}:${minutes}:${seconds}`;
  };

  const formattedOrderDate = formatDate(orderDateStr, customizations?.date_format || "YYYY-MM-DD HH:mm:ss");
  const formattedDueDate = formatDate(dueDateStr, customizations?.date_format || "YYYY-MM-DD HH:mm:ss");

  const orderNumber = lastOrder?.order_number || "1007";
  const invoiceNumber = lastOrder?.order_number ? `INV-${lastOrder.order_number}` : "INV-1007";
  const customInvoiceNumber = lastOrder?.order_number ? `${lastOrder.order_number}-C` : "1007-C";
  const purchaseOrderNumber = lastOrder?.po_number || "PO-9876";

  // Checkbox visibility options
  const logoEnabled = customizations?.logo_enabled !== false;
  const showOrderInfo = customizations?.show_order_info !== false;
  const showCustomerInfo = customizations?.show_customer_info !== false;
  const showShippingInfo = customizations?.show_shipping_info !== false;
  const showPaymentInfo = customizations?.show_payment_info !== false;
  const showItemsInfo = customizations?.show_items_info !== false;
  const showOrderTotal = customizations?.show_order_total !== false;
  const showSocial = customizations?.show_social !== false;
  const footerText = customizations?.footer_text || "";

  return (
    <div className={`invoice-preview-container ${baseId}`} style={{ fontFamily, backgroundColor: getTemplateBgColor(id, accent) }}>
      {/* Header Block (Customized per template) */}
      <div className="invoice-header-banner" style={{
        background: baseId === "bold-banner" ? accent : baseId === "color-band" ? accent : "transparent",
        color: (baseId === "bold-banner" || baseId === "color-band") ? "#ffffff" : "#111827",
        borderTop: baseId === "full-breakdown" ? `6px solid ${accent}` : "none",
        padding: (baseId === "bold-banner" || baseId === "color-band") ? "24px 20px" : "10px 0 20px 0"
      }}>
        <div className="header-row">
          <div className="header-left">
            {logoEnabled && (
              <div className="logo-box-wrapper" style={{ borderColor: (baseId === "bold-banner" || baseId === "color-band") ? "rgba(255,255,255,0.4)" : "#e5e7eb" }}>
                {(customizations?.logo_url || shop?.logo_url) ? (
                  <img src={customizations?.logo_url || shop?.logo_url} alt="Logo" className="invoice-logo-img" />
                ) : (
                  <div className="invoice-logo-placeholder" style={{ color: (baseId === "bold-banner" || baseId === "color-band") ? "#ffffff" : "#9ca3af" }}>LOGO</div>
                )}
              </div>
            )}
            <h1 className="invoice-title" style={{ color: (baseId === "bold-banner" || baseId === "color-band") ? "#ffffff" : "#111827" }}>{docTitle}</h1>
          </div>

          <div className="header-right">
            {showOrderInfo && (
              <div className="badge-row" style={{ display: "flex", flexDirection: "column", gap: "5px", alignItems: "flex-end" }}>
                {customizations?.show_invoice_number !== false && (
                  <span className="dark-badge">{docNumberLabel} #{invoiceNumber}</span>
                )}
                {customizations?.show_order_number !== false && (
                  <span className="dark-badge">Order #{orderNumber}</span>
                )}
                {customizations?.show_custom_invoice_number && (
                  <span className="dark-badge">Custom # {customInvoiceNumber}</span>
                )}
                {customizations?.show_purchase_order_number && (
                  <span className="dark-badge">PO #{purchaseOrderNumber}</span>
                )}
                
                {customizations?.show_order_date !== false && (
                  <span className="dark-badge">Date: {formattedOrderDate}</span>
                )}
                {customizations?.show_due_date && (
                  <span className="dark-badge">Due Date: {formattedDueDate}</span>
                )}

                {customizations?.show_order_tags && (lastOrder?.tags || "tag1, tag2") && (
                  <span className="dark-badge">Tags: {lastOrder?.tags || "tag1, tag2"}</span>
                )}
                {customizations?.show_order_metafields && (
                  <span className="dark-badge">Metafield: value</span>
                )}
              </div>
            )}
            {showOrderTotal && (customizations?.show_order_amount !== false) && (
              <div className="outlined-total-box" style={{ borderColor: (baseId === "bold-banner" || baseId === "color-band") ? "#ffffff" : "#111827", marginTop: "8px" }}>
                <span className="grand-total-label">Grand Total</span>
                <span className="grand-total-val">${lastOrder?.total_price ? parseFloat(lastOrder.total_price).toFixed(2) : "4,188.90"}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {baseId === "simple-stripe" && (
        <div className="simple-stripe-line" style={{ background: accent }} />
      )}

      {/* Addresses & Payments Columns (3 columns layout) */}
      <div className="addresses-section-row">
        {/* Column 1: Store details */}
        {showCustomerInfo ? (
          <div className="address-col">
            <h4 className="store-name-title">{shop?.store_name || "bhavindev"}</h4>
            <div className="address-details-lines">
              <p><strong>Company:</strong> {shop?.legal_name || shop?.store_name || "bhavindev"}</p>
              <p><strong>Phone:</strong> {shop?.phone || "9876543212"}</p>
              <p><strong>Email:</strong> {shop?.email || "manthanmanani55@gmail.com"}</p>
              <p><strong>Address:</strong> {[shop?.address1, shop?.address2, shop?.city, shop?.country].filter(Boolean).join(", ") || "India"}</p>
              <p><strong>Postal code:</strong> {shop?.zip || "360004"}</p>
              {shop?.tax_id && <p><strong>Tax Number:</strong> {shop.tax_id}</p>}
              {shop?.registration_number && <p><strong>Registered Number:</strong> {shop.registration_number}</p>}
            </div>
          </div>
        ) : (
          <div className="address-col" style={{ opacity: 0.35 }}>
            <h4 className="store-name-title">{shop?.store_name || "bhavindev"}</h4>
            <p>Store information hidden</p>
          </div>
        )}

        {/* Column 2: Shipping details */}
        {showShippingInfo ? (
          <div className="address-col">
            <h4 className="address-section-header">SHIPPING ADDRESS</h4>
            <div className="address-details-lines">
              {customizations?.show_shipping_address !== false && (
                <>
                  <p><strong>Name:</strong> {lastOrder?.shipping_address?.name || lastOrder?.customer_name || "Russell Winfield"}</p>
                  <p><strong>Address:</strong> {lastOrder?.shipping_address ? [lastOrder.shipping_address.address1, lastOrder.shipping_address.address2, lastOrder.shipping_address.city, lastOrder.shipping_address.province, lastOrder.shipping_address.zip, lastOrder.shipping_address.country].filter(Boolean).join(", ") : "105 Victoria St, Toronto, Vic Province, M5C1N7, Canada"}</p>
                </>
              )}
              {customizations?.show_company_info && (
                <p><strong>Company:</strong> {lastOrder?.shipping_address?.company || "B2B Tech Solutions"}</p>
              )}
              {customizations?.show_shipping_email !== false && (
                <p><strong>Email:</strong> {lastOrder?.customer_email || "russell.winfield@example.com"}</p>
              )}
              {customizations?.show_shipping_phone !== false && (
                <p><strong>Phone:</strong> {lastOrder?.shipping_address?.phone || lastOrder?.billing_address?.phone || "(099) 555-666"}</p>
              )}
            </div>
          </div>
        ) : (
          <div className="address-col" style={{ opacity: 0.35 }}>
            <h4 className="address-section-header">SHIPPING ADDRESS</h4>
            <p>Shipping details hidden</p>
          </div>
        )}

        {/* Column 3: Payment details */}
        {showPaymentInfo ? (
          <div className="address-col">
            <h4 className="address-section-header">PAYMENT INFORMATION</h4>
            <div className="address-details-lines">
              {customizations?.show_payment_address !== false && (
                <>
                  <p><strong>Name:</strong> {lastOrder?.billing_address?.name || lastOrder?.customer_name || "Russell Winfield"}</p>
                  {lastOrder?.billing_address?.company && <p><strong>Company:</strong> {lastOrder.billing_address.company}</p>}
                  <p><strong>Address:</strong> {lastOrder?.billing_address ? [lastOrder.billing_address.address1, lastOrder.billing_address.address2, lastOrder.billing_address.city, lastOrder.billing_address.zip, lastOrder.billing_address.country].filter(Boolean).join(", ") : "105 Victoria St, Toronto, M5C1N7, Canada"}</p>
                </>
              )}
              {customizations?.show_payment_method !== false && (
                <div className="gateway-badges-row" style={{ marginTop: "5px" }}>
                  <span className="gateway-pill">{lastOrder?.financial_status || "Paid"}</span>
                  <span className="gateway-pill">{lastOrder?.gateway || "Cash on Delivery (COD)"}</span>
                </div>
              )}
              {customizations?.show_credit_card !== false && (
                <p className="card-digits-line" style={{ marginTop: "5px" }}>Visa: **** **** **** 4242</p>
              )}
            </div>
          </div>
        ) : (
          <div className="address-col" style={{ opacity: 0.35 }}>
            <h4 className="address-section-header">PAYMENT INFORMATION</h4>
            <p>Payment information hidden</p>
          </div>
        )}
      </div>

      {/* Items Table */}
      {showItemsInfo ? (
        <div className="items-table-wrapper">
          <table className="invoice-items-table">
            <thead>
              <tr style={{ background: baseId === "color-band" ? accent : "#1f2430", color: "#ffffff" }}>
                <th style={{ textAlign: "left", width: "40%" }}>Items</th>
                <th>Qty</th>
                <th>Price</th>
                {customizations?.show_discount !== false && (
                  <th>Discount</th>
                )}
                <th>Tax</th>
                {customizations?.show_item_total_tax !== false && (
                  <th>Tax Amount</th>
                )}
                <th>Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const mockItems = [
                  {
                    id: "mock-1",
                    title: "The Complete Snowboard",
                    sku: "snowboard_1",
                    variant_title: "Powder",
                    type: "Snowboards",
                    quantity: 1,
                    price: 690.00,
                    compare_at_price: 800.00,
                    total_discount: 10.00,
                    discount_reason: "Summer Promo",
                    tax_lines: [{ title: "VAT: 10%", rate: 0.1, price: "58.65" }, { title: "VAT: 5%", rate: 0.05, price: "29.33" }],
                    weight: "2.5 kg",
                    properties: [{ name: "Size", value: "M" }],
                    barcode: "888123456789",
                    hs_code: "9506.11",
                    tags: "winter, sport",
                    metafield: "Carbon Fiber",
                    variant_metafield: "#FFFFFF"
                  },
                  {
                    id: "mock-2",
                    title: "The Complete Snowboard",
                    sku: "snowboard_2",
                    variant_title: "Electric",
                    type: "Snowboards",
                    quantity: 2,
                    price: 700.00,
                    compare_at_price: 750.00,
                    total_discount: 0.00,
                    discount_reason: "",
                    tax_lines: [{ title: "VAT: 10%", rate: 0.1, price: "119.00" }],
                    weight: "2.5 kg",
                    properties: [],
                    barcode: "888123456780",
                    hs_code: "9506.11",
                    tags: "winter, sport",
                    metafield: "Wood Core",
                    variant_metafield: "#00FF00"
                  },
                  {
                    id: "mock-3",
                    title: "The Hidden Snowboard",
                    sku: "snowboard_3",
                    variant_title: "",
                    type: "Snowboards",
                    quantity: 3,
                    price: 750.00,
                    compare_at_price: 0.00,
                    total_discount: 0.00,
                    discount_reason: "",
                    tax_lines: [{ title: "VAT: 10%", rate: 0.1, price: "191.25" }],
                    weight: "3.0 kg",
                    properties: [],
                    barcode: "888123456781",
                    hs_code: "9506.11",
                    tags: "hidden, rare",
                    metafield: "Kevlar Reinforcement",
                    variant_metafield: "#000000"
                  }
                ];

                const itemsList = lastOrder?.line_items && lastOrder.line_items.length > 0
                  ? lastOrder.line_items.map((item: any) => ({
                      id: item.id || item.title,
                      title: item.title,
                      sku: item.sku,
                      variant_title: item.variant_title,
                      type: item.type || "Snowboards",
                      quantity: parseInt(item.quantity || "1"),
                      price: parseFloat(item.price || "0"),
                      compare_at_price: parseFloat(item.compare_at_price || "0") || parseFloat(item.price || "0") * 1.15,
                      total_discount: parseFloat(item.total_discount || "0"),
                      discount_reason: item.discount_reason || "Promo Discount",
                      tax_lines: item.tax_lines || [{ title: "VAT: 10%", rate: 0.1, price: "10.00" }],
                      weight: item.weight || "1.0 kg",
                      properties: item.properties || [{ name: "Size", value: "L" }],
                      barcode: item.barcode || "123456789012",
                      hs_code: item.hs_code || "9506.11",
                      tags: item.tags || "generic",
                      metafield: item.metafield || "Standard",
                      variant_metafield: item.variant_metafield || "#CCCCCC"
                    }))
                  : mockItems;

                return itemsList.map((item, idx) => {
                  let displayPrice = item.price;
                  if (customizations?.item_price_after_discount && item.total_discount > 0) {
                    displayPrice = item.price - (item.total_discount / item.quantity);
                  }
                  
                  // Exclude tax calculation mockup
                  if (customizations?.item_price_exclude_tax) {
                    displayPrice = displayPrice * 0.9;
                  }

                  const qty = item.quantity;
                  const discount = customizations?.show_discount !== false ? item.total_discount : 0;
                  
                  const taxVal = item.tax_lines && item.tax_lines.length > 0
                    ? item.tax_lines.reduce((acc: number, t: any) => acc + parseFloat(t.price || "0"), 0)
                    : 0;
                    
                  let subtotal = (item.price * qty) - discount;
                  if (customizations?.subtotal_include_tax) {
                    subtotal += taxVal;
                  }

                  // Title translation mockup
                  let displayTitle = item.title;
                  if (customizations?.use_translation_for_title) {
                    if (item.title === "The Complete Snowboard") {
                      displayTitle = "Le Snowboard Complet (FR)";
                    } else if (item.title === "The Hidden Snowboard") {
                      displayTitle = "Le Snowboard Caché (FR)";
                    } else {
                      displayTitle = `${item.title} (Translated)`;
                    }
                  }

                  return (
                    <tr key={item.id || idx}>
                      <td className="item-info-cell">
                        {customizations?.show_product_image !== false && (
                          <div className="item-thumbnail-vector">
                            <svg viewBox="0 0 40 40" width="36" height="36" style={{ background: accent + "20" }}>
                              <rect x="18" y="4" width="4" height="32" rx="2" fill={accent} transform={`rotate(${15 + idx * 15} 20 20)`} />
                              <line x1="12" y1="12" x2="28" y2="28" stroke="#ffffff" strokeWidth="2" />
                            </svg>
                          </div>
                        )}
                        <div className="item-description-lines">
                          <span className="item-title-bold">{displayTitle}</span>
                          {customizations?.show_product_sku !== false && item.sku && (
                            <span className="item-meta-gray">SKU: {item.sku}</span>
                          )}
                          {customizations?.show_product_variant !== false && item.variant_title && (
                            <span className="item-meta-gray">Variant: {item.variant_title}</span>
                          )}
                          {customizations?.show_product_type && item.type && (
                            <span className="item-meta-gray">Type: {item.type}</span>
                          )}
                          {customizations?.show_product_weight && item.weight && (
                            <span className="item-meta-gray">Weight: {item.weight}</span>
                          )}
                          {customizations?.show_properties && item.properties && item.properties.length > 0 && (
                            item.properties.map((p: any, pIdx: number) => (
                              <span key={pIdx} className="item-meta-gray"><strong>{p.name}:</strong> {p.value}</span>
                            ))
                          )}
                          {customizations?.show_product_tags && item.tags && (
                            <span className="item-meta-gray">Tags: {item.tags}</span>
                          )}
                          {customizations?.show_items_metafields && item.metafield && (
                            <span className="item-meta-gray">Material: {item.metafield}</span>
                          )}
                          {customizations?.show_variant_metafields && item.variant_metafield && (
                            <span className="item-meta-gray">Color Code: {item.variant_metafield}</span>
                          )}
                          {customizations?.show_barcode && item.barcode && (
                            <span className="item-meta-gray">Barcode: {item.barcode}</span>
                          )}
                          {customizations?.show_commercial_invoice && item.hs_code && (
                            <span className="item-meta-gray">HS Code: {item.hs_code}</span>
                          )}
                        </div>
                      </td>
                      <td style={{ textAlign: "center" }}>{qty}</td>
                      <td>
                        {customizations?.show_compare_at_price && item.compare_at_price > 0 && (
                          <span style={{ textDecoration: "line-through", color: "#9ca3af", marginRight: "5px", fontSize: "11px" }}>
                            ${item.compare_at_price.toFixed(2)}
                          </span>
                        )}
                        ${displayPrice.toFixed(2)}
                      </td>
                      {customizations?.show_discount !== false && (
                        <td>
                          ${discount.toFixed(2)}
                          {customizations?.show_discount_reason && item.discount_reason && (
                            <div style={{ fontSize: "10px", color: "#6b7280" }}>({item.discount_reason})</div>
                          )}
                        </td>
                      )}
                      <td>
                        {item.tax_lines && item.tax_lines.length > 0 ? (
                          item.tax_lines.map((t: any, tid: number) => (
                            <span key={tid} className="tax-split-item">{t.title}: {(parseFloat(t.rate) * 100).toFixed(0)}%</span>
                          ))
                        ) : (
                          <span className="tax-split-item">0%</span>
                        )}
                      </td>
                      {customizations?.show_item_total_tax !== false && (
                        <td>${taxVal.toFixed(2)}</td>
                      )}
                      <td style={{ fontWeight: 600, color: "#111827" }}>${subtotal.toFixed(2)}</td>
                    </tr>
                  );
                });
              })()}
            </tbody>
          </table>
          {customizations?.show_total_qty && (
            <div className="item-total-qty-row" style={{ marginTop: "10px", textAlign: "right", fontSize: "13px", fontWeight: "600", color: "#4B5563" }}>
              Total quantity: {lastOrder?.line_items && lastOrder.line_items.length > 0 ? lastOrder.line_items.reduce((acc: number, item: any) => acc + parseInt(item.quantity || "1"), 0) : 6}
            </div>
          )}
        </div>
      ) : (
        <div className="items-hidden-placeholder">Line items breakdown is hidden.</div>
      )}

      {/* Notes & Totals Layout Grid */}
      <div className="notes-and-totals-container">
        {/* Left Notes info */}
        <div className="notes-box-left">
          {(customizations?.show_customer_note || customizations?.show_extra_order_notes !== false) && (
            <>
              <span className="notes-box-header">Notes:</span>
              <p className="notes-box-content">{lastOrder?.note || "The order note example"}</p>
            </>
          )}
          {customizations?.show_customer_metafields && (
            <div style={{ marginTop: "10px", fontSize: "11px", color: "#4b5563" }}>
              <p style={{ margin: 0 }}><strong>Customer Metafields:</strong> Custom Field Value</p>
            </div>
          )}
        </div>

        {/* Right Totals Box */}
        {showOrderTotal ? (
          <div className="totals-box-right">
            {lastOrder ? (
              <>
                {customizations?.show_order_subtotal !== false && (
                  <div className="totals-row">
                    <span className="total-label">
                      Subtotal {customizations?.show_order_exclude_tax && <span style={{ fontSize: "10px", color: "#6b7280" }}>(excl. tax)</span>}
                    </span>
                    <span className="total-val">${parseFloat(lastOrder.subtotal_price || "0").toFixed(2)}</span>
                  </div>
                )}
                {customizations?.show_order_discount !== false && parseFloat(lastOrder.total_discounts || "0") > 0 && (
                  <div className="totals-row">
                    <span className="total-label">
                      Discount
                      {customizations?.show_order_discount_reason && (
                        <span style={{ fontSize: "10px", color: "#6b7280", display: "block" }}>(Summer Promo)</span>
                      )}
                    </span>
                    <span className="total-val">-${parseFloat(lastOrder.total_discounts).toFixed(2)}</span>
                  </div>
                )}
                {customizations?.show_order_shipping !== false && (
                  <div className="totals-row">
                    <span className="total-label">
                      Shipping
                      {customizations?.show_order_shipping_rate_name && (
                        <span style={{ fontSize: "10px", color: "#6b7280", display: "block" }}>(Standard Delivery)</span>
                      )}
                    </span>
                    <span className="total-val">${parseFloat(lastOrder.total_shipping || "0").toFixed(2)}</span>
                  </div>
                )}
                {customizations?.show_order_duties && (
                  <div className="totals-row">
                    <span className="total-label">Duties</span>
                    <span className="total-val">$15.00</span>
                  </div>
                )}
                {customizations?.show_order_tax !== false && (
                  <div className="totals-row tax-breakdown-row">
                    <span className="total-label">Tax</span>
                    <span className="total-val">${parseFloat(lastOrder.total_tax || "0").toFixed(2)}</span>
                  </div>
                )}

                <hr className="totals-divider" />

                <div className="totals-row grand-total-row">
                  <span className="total-label">Grand total</span>
                  <span className="total-val">${parseFloat(lastOrder.total_price || "0").toFixed(2)}</span>
                </div>

                {customizations?.show_order_paid !== false && (
                  <div className="totals-row sub-summary-row">
                    <span className="total-label">Paid by customer</span>
                    <span className="total-val">${lastOrder.financial_status === "paid" ? parseFloat(lastOrder.total_price || "0").toFixed(2) : "0.00"}</span>
                  </div>
                )}
                {customizations?.show_order_refund !== false && parseFloat(lastOrder.total_refunded || "0") > 0 && (
                  <div className="totals-row sub-summary-row">
                    <span className="total-label">Refunded</span>
                    <span className="total-val">-${parseFloat(lastOrder.total_refunded).toFixed(2)}</span>
                  </div>
                )}
                {customizations?.show_order_net_payment !== false && (
                  <div className="totals-row sub-summary-row">
                    <span className="total-label">Net payment</span>
                    <span className="total-val">${parseFloat(lastOrder.net_payment || lastOrder.total_price || "0").toFixed(2)}</span>
                  </div>
                )}
                {customizations?.show_order_balance !== false && (
                  <div className="totals-row sub-summary-row highlight-balance">
                    <span className="total-label">Balance</span>
                    <span className="total-val">
                      ${lastOrder.financial_status === "paid" ? "0.00" : parseFloat(lastOrder.total_price || "0").toFixed(2)}
                    </span>
                  </div>
                )}
              </>
            ) : (
              <>
                {customizations?.show_order_subtotal !== false && (
                  <div className="totals-row">
                    <span className="total-label">
                      Subtotal {customizations?.show_order_exclude_tax && <span style={{ fontSize: "10px", color: "#6b7280" }}>(excl. tax)</span>}
                    </span>
                    <span className="total-val">$4,350.00</span>
                  </div>
                )}
                {customizations?.show_order_discount !== false && (
                  <div className="totals-row">
                    <span className="total-label">
                      Discount
                      {customizations?.show_order_discount_reason && (
                        <span style={{ fontSize: "10px", color: "#6b7280", display: "block" }}>(Summer Promo)</span>
                      )}
                    </span>
                    <span className="total-val">-$661.00</span>
                  </div>
                )}
                {customizations?.show_order_shipping !== false && (
                  <div className="totals-row">
                    <span className="total-label">
                      Shipping
                      {customizations?.show_order_shipping_rate_name && (
                        <span style={{ fontSize: "10px", color: "#6b7280", display: "block" }}>(Standard Delivery)</span>
                      )}
                    </span>
                    <span className="total-val">$30.00</span>
                  </div>
                )}
                {customizations?.show_order_duties && (
                  <div className="totals-row">
                    <span className="total-label">Duties</span>
                    <span className="total-val">$15.00</span>
                  </div>
                )}
                {customizations?.show_order_tax !== false && (
                  <div className="totals-row tax-breakdown-row">
                    <span className="total-label">Tax</span>
                    <span className="total-val">$157.50</span>
                  </div>
                )}
                {customizations?.show_order_tax !== false && !customizations?.show_group_tax_lines && (
                  <>
                    <div className="totals-row indented-split">
                      <span className="total-label">VAT: 10%</span>
                      <span className="total-val">$105.00</span>
                    </div>
                    <div className="totals-row indented-split">
                      <span className="total-label">VAT: 5%</span>
                      <span className="total-val">$52.50</span>
                    </div>
                  </>
                )}

                <hr className="totals-divider" />

                <div className="totals-row grand-total-row">
                  <span className="total-label">Grand total</span>
                  <span className="total-val">$4,188.90</span>
                </div>

                {customizations?.show_order_paid !== false && (
                  <div className="totals-row sub-summary-row">
                    <span className="total-label">Paid by customer</span>
                    <span className="total-val">$1,807.00</span>
                  </div>
                )}
                {customizations?.show_order_refund !== false && (
                  <div className="totals-row sub-summary-row">
                    <span className="total-label">Refunded</span>
                    <span className="total-val">-$1,807.00</span>
                  </div>
                )}
                {customizations?.show_order_net_payment !== false && (
                  <div className="totals-row sub-summary-row">
                    <span className="total-label">Net payment</span>
                    <span className="total-val">$1,807.00</span>
                  </div>
                )}
                {customizations?.show_order_balance !== false && (
                  <div className="totals-row sub-summary-row highlight-balance">
                    <span className="total-label">Balance</span>
                    <span className="total-val">$2,280.90</span>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="totals-hidden-placeholder">Totals information is hidden.</div>
        )}
      </div>

      {/* Watermark paid/unpaid overlay */}
      {customizations?.show_watermark && (
        <div style={{
          position: "absolute",
          top: "50%",
          left: "50%",
          transform: "translate(-50%, -50%) rotate(-30deg)",
          fontSize: "100px",
          fontWeight: "800",
          color: "rgba(220, 38, 38, 0.07)",
          border: "8px solid rgba(220, 38, 38, 0.07)",
          padding: "10px 30px",
          borderRadius: "12px",
          letterSpacing: "6px",
          pointerEvents: "none",
          zIndex: 10,
          textTransform: "uppercase"
        }}>
          {lastOrder?.financial_status === "paid" ? "PAID" : "UNPAID"}
        </div>
      )}

      {/* Signature and Barcode Row */}
      {(customizations?.show_extra_barcode !== false || customizations?.show_signature) && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginTop: "24px", marginBottom: "16px", padding: "0 8px" }}>
          <div>
            {customizations?.show_extra_barcode !== false && (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "6px" }}>
                <span style={{ fontSize: "10px", color: "#6b7280", fontWeight: "600", textTransform: "uppercase" }}>Order Barcode ({customizations?.barcode_type || "QR Code"})</span>
                {(customizations?.barcode_type === "QR Code" || !customizations?.barcode_type) ? (
                  <svg viewBox="0 0 100 100" style={{ width: "56px", height: "56px" }}>
                    <rect width="100" height="100" fill="#ffffff" stroke="#e5e7eb" strokeWidth="1" />
                    <rect x="10" y="10" width="25" height="25" fill="#111827" />
                    <rect x="15" y="15" width="15" height="15" fill="#ffffff" />
                    <rect x="18" y="18" width="9" height="9" fill="#111827" />
                    
                    <rect x="65" y="10" width="25" height="25" fill="#111827" />
                    <rect x="70" y="15" width="15" height="15" fill="#ffffff" />
                    <rect x="73" y="18" width="9" height="9" fill="#111827" />
                    
                    <rect x="10" y="65" width="25" height="25" fill="#111827" />
                    <rect x="15" y="70" width="15" height="15" fill="#ffffff" />
                    <rect x="18" y="73" width="9" height="9" fill="#111827" />
                    
                    <rect x="45" y="45" width="10" height="10" fill="#111827" />
                    <rect x="55" y="65" width="15" height="10" fill="#111827" />
                    <rect x="75" y="75" width="15" height="15" fill="#111827" />
                    <rect x="45" y="75" width="10" height="15" fill="#111827" />
                    <rect x="75" y="45" width="15" height="10" fill="#111827" />
                  </svg>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
                    <svg viewBox="0 0 160 50" style={{ width: "110px", height: "36px" }}>
                      <rect width="160" height="50" fill="#ffffff" />
                      <rect x="10" y="5" width="3" height="40" fill="#111827" />
                      <rect x="15" y="5" width="1" height="40" fill="#111827" />
                      <rect x="18" y="5" width="4" height="40" fill="#111827" />
                      <rect x="24" y="5" width="2" height="40" fill="#111827" />
                      <rect x="29" y="5" width="1" height="40" fill="#111827" />
                      <rect x="32" y="5" width="3" height="40" fill="#111827" />
                      <rect x="38" y="5" width="5" height="40" fill="#111827" />
                      <rect x="45" y="5" width="2" height="40" fill="#111827" />
                      <rect x="50" y="5" width="1" height="40" fill="#111827" />
                      <rect x="54" y="5" width="3" height="40" fill="#111827" />
                      <rect x="60" y="5" width="4" height="40" fill="#111827" />
                      <rect x="66" y="5" width="1" height="40" fill="#111827" />
                      <rect x="70" y="5" width="2" height="40" fill="#111827" />
                      <rect x="74" y="5" width="4" height="40" fill="#111827" />
                      <rect x="80" y="5" width="1" height="40" fill="#111827" />
                      <rect x="84" y="5" width="3" height="40" fill="#111827" />
                      <rect x="90" y="5" width="5" height="40" fill="#111827" />
                      <rect x="98" y="5" width="2" height="40" fill="#111827" />
                      <rect x="103" y="5" width="1" height="40" fill="#111827" />
                      <rect x="106" y="5" width="3" height="40" fill="#111827" />
                      <rect x="112" y="5" width="4" height="40" fill="#111827" />
                      <rect x="118" y="5" width="2" height="40" fill="#111827" />
                      <rect x="122" y="5" width="1" height="40" fill="#111827" />
                      <rect x="125" y="5" width="3" height="40" fill="#111827" />
                      <rect x="130" y="5" width="4" height="40" fill="#111827" />
                      <rect x="136" y="5" width="1" height="40" fill="#111827" />
                      <rect x="140" y="5" width="2" height="40" fill="#111827" />
                      <rect x="144" y="5" width="4" height="40" fill="#111827" />
                      <rect x="150" y="5" width="1" height="40" fill="#111827" />
                    </svg>
                    <span style={{ fontSize: "9px", fontFamily: "monospace", color: "#4b5563", marginTop: "2px" }}>
                      {customizations?.show_custom_barcode_content ? "*CUSTOM_CONTENT*" : (lastOrder?.name || "*#1004*")}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
          <div>
            {customizations?.show_signature && (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "6px" }}>
                <div style={{ width: "150px", borderBottom: "1.5px solid #111827", height: "30px" }} />
                <span style={{ fontSize: "10.5px", color: "#4b5563", fontWeight: "600" }}>Authorized Signature</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Footer row */}
      <footer className="invoice-footer-section">
        {customizations?.show_extra_footer_notes !== false && footerText && (
          <div className="custom-footer-text-block">
            {footerText}
          </div>
        )}

        <div className="thank-you-footer-block">
          <p className="thank-you-headline">Thank you for your purchase!</p>
          {customizations?.show_social_page && (
            <div className="social-links-row" style={{ display: "flex", gap: "12px", marginTop: "8px", flexWrap: "wrap", justifyContent: "center", alignItems: "center" }}>
              {customizations.facebook_url && (
                <a href={customizations.facebook_url} target="_blank" rel="noreferrer" title="Facebook">
                  <FacebookIcon />
                </a>
              )}
              {customizations.google_plus_url && (
                <a href={customizations.google_plus_url} target="_blank" rel="noreferrer" title="Google+">
                  <GooglePlusIcon />
                </a>
              )}
              {customizations.instagram_url && (
                <a href={customizations.instagram_url} target="_blank" rel="noreferrer" title="Instagram">
                  <InstagramIcon />
                </a>
              )}
              {customizations.pinterest_url && (
                <a href={customizations.pinterest_url} target="_blank" rel="noreferrer" title="Pinterest">
                  <PinterestIcon />
                </a>
              )}
              {customizations.twitter_url && (
                <a href={customizations.twitter_url} target="_blank" rel="noreferrer" title="Twitter/X">
                  <TwitterIcon />
                </a>
              )}
              {customizations.youtube_url && (
                <a href={customizations.youtube_url} target="_blank" rel="noreferrer" title="YouTube">
                  <YoutubeIcon />
                </a>
              )}
              {customizations.tiktok_url && (
                <a href={customizations.tiktok_url} target="_blank" rel="noreferrer" title="TikTok">
                  <TiktokIcon />
                </a>
              )}
            </div>
          )}
          {customizations?.show_store_domain !== false && (
            <div className="qr-code-wrapper-box" style={{ border: "none", padding: "0", marginTop: "6px" }}>
              <span className="shop-domain-footer" style={{ fontSize: "12px", color: "#6b7280" }}>
                {customizations?.store_domain || shop?.shop_domain || "bhavindev.myshopify.com"}
              </span>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}

function hexToHsv(hex: string): { h: number; s: number; v: number } {
  let cleaned = hex.replace(/^#/, "");
  if (cleaned.length === 3) {
    cleaned = cleaned[0] + cleaned[0] + cleaned[1] + cleaned[1] + cleaned[2] + cleaned[2];
  }
  if (cleaned.length !== 6) {
    return { h: 0, s: 100, v: 100 };
  }
  const r = parseInt(cleaned.substring(0, 2), 16) / 255;
  const g = parseInt(cleaned.substring(2, 4), 16) / 255;
  const b = parseInt(cleaned.substring(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const v = max;

  const d = max - min;
  s = max === 0 ? 0 : d / max;

  if (max !== min) {
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    v: Math.round(v * 100),
  };
}

function hsvToHex(h: number, s: number, v: number): string {
  const sPct = s / 100;
  const vPct = v / 100;
  let r = 0;
  let g = 0;
  let b = 0;

  const i = Math.floor(h / 60) % 6;
  const f = h / 60 - i;
  const p = vPct * (1 - sPct);
  const q = vPct * (1 - f * sPct);
  const t = vPct * (1 - (1 - f) * sPct);

  switch (i) {
    case 0:
      r = vPct; g = t; b = p;
      break;
    case 1:
      r = q; g = vPct; b = p;
      break;
    case 2:
      r = p; g = vPct; b = t;
      break;
    case 3:
      r = p; g = q; b = vPct;
      break;
    case 4:
      r = t; g = p; b = vPct;
      break;
    case 5:
      r = vPct; g = p; b = q;
      break;
  }

  const toHex = (x: number) => {
    const val = Math.round(x * 255);
    const hex = val.toString(16);
    return hex.length === 1 ? "0" + hex : hex;
  };

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

const getCleanFontName = (fontValue: string | undefined) => {
  if (!fontValue) return "Inter";
  if (fontValue.includes("Inter")) return "Inter";
  if (fontValue.includes("Roboto")) return "Roboto";
  if (fontValue.includes("Playfair Display") || fontValue.includes("Playfair")) return "Playfair Display";
  if (fontValue.includes("Courier Prime") || fontValue.includes("Courier")) return "Courier Prime";
  if (fontValue.includes("Montserrat")) return "Montserrat";
  if (fontValue.includes("Poppins")) return "Poppins";
  if (fontValue.includes("Open Sans")) return "Open Sans";
  if (fontValue.includes("Lora")) return "Lora";
  if (fontValue.includes("Merriweather")) return "Merriweather";
  if (fontValue.includes("Oswald")) return "Oswald";
  if (fontValue.includes("system-ui")) return "system-ui";
  return fontValue;
};

const PremiumBadge = () => (
  <span style={{ marginLeft: "6px", padding: "2px 6px", background: "#bae6fd", color: "#0369a1", borderRadius: "4px", fontSize: "10px", fontWeight: "600", display: "inline-block" }}>Premium</span>
);
const StarterBadge = () => (
  <span style={{ marginLeft: "6px", padding: "2px 6px", background: "#dbeafe", color: "#1e40af", borderRadius: "4px", fontSize: "10px", fontWeight: "600", display: "inline-block" }}>Starter</span>
);
const B2BBadge = () => (
  <span style={{ marginLeft: "6px", padding: "2px 6px", background: "#e0f2fe", color: "#0369a1", borderRadius: "4px", fontSize: "10px", fontWeight: "600", display: "inline-block" }}>B2B</span>
);

export default function Templates() {
  const {
    selectedTemplateId,
    selectedTemplatePackingSlipId,
    selectedTemplateRefundId,
    selectedTemplateDraftOrdersId,
    selectedTemplateQuotationId,
    templateCustomizations,
    shop,
    lastOrder
  } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const [activeTab, setActiveTab] = useState<DocType>("Invoice");
  const [selectedIdMap, setSelectedIdMap] = useState<Record<DocType, string>>({
    Invoice: selectedTemplateId || "bold-banner",
    "Packing Slip": selectedTemplatePackingSlipId || "ps-bold-banner",
    Refund: selectedTemplateRefundId || "rf-bold-banner",
    "Draft Orders": selectedTemplateDraftOrdersId || "do-bold-banner",
    Quotation: selectedTemplateQuotationId || "qt-bold-banner",
  });
  const [bannerOpen, setBannerOpen] = useState(true);

  // Template customizations state (synced with loaded settings)
  const [customizationsMap, setCustomizationsMap] = useState<Record<string, CustomizationOptions>>(templateCustomizations || {});

  // Edit Popup States
  const [editingTemplate, setEditingTemplate] = useState<Template | null>(null);
  const [localCustomizations, setLocalCustomizations] = useState<CustomizationOptions>({});
  const [expandedSection, setExpandedSection] = useState<string | null>("Color");
  const [colorInputVal, setColorInputVal] = useState("");

  // Custom Toast State
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const currentHex = localCustomizations.primary_color || (editingTemplate ? editingTemplate.accent : "#000000");
  const hsv = hexToHsv(currentHex);

  const handleGradientMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const updateColor = (clientX: number, clientY: number) => {
      let x = (clientX - rect.left) / rect.width;
      let y = (clientY - rect.top) / rect.height;
      x = Math.max(0, Math.min(1, x));
      y = Math.max(0, Math.min(1, y));
      const s = Math.round(x * 100);
      const v = Math.round((1 - y) * 100);
      const newHex = hsvToHex(hsv.h, s, v);
      handleCustomizationChange("primary_color", newHex);
      setColorInputVal(newHex);
    };

    updateColor(e.clientX, e.clientY);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      updateColor(moveEvent.clientX, moveEvent.clientY);
    };

    const handleMouseUp = () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  const handleHueMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const updateHue = (clientY: number) => {
      let y = (clientY - rect.top) / rect.height;
      y = Math.max(0, Math.min(1, y));
      const h = Math.round(y * 360);
      const newHex = hsvToHex(h, hsv.s, hsv.v);
      handleCustomizationChange("primary_color", newHex);
      setColorInputVal(newHex);
    };

    updateHue(e.clientY);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      updateHue(moveEvent.clientY);
    };

    const handleMouseUp = () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  useEffect(() => {
    if (fetcher.data && fetcher.state === "idle") {
      if (fetcher.data.ok) {
        if (fetcher.data.intent === "apply_template") {
          setSelectedIdMap({
            Invoice: fetcher.data.selectedTemplateId || "bold-banner",
            "Packing Slip": fetcher.data.selectedTemplatePackingSlipId || "ps-bold-banner",
            Refund: fetcher.data.selectedTemplateRefundId || "rf-bold-banner",
            "Draft Orders": fetcher.data.selectedTemplateDraftOrdersId || "do-bold-banner",
            Quotation: fetcher.data.selectedTemplateQuotationId || "qt-bold-banner",
          });
          setToastMessage("Template applied successfully!");
          setTimeout(() => setToastMessage(null), 3000);
        } else if (fetcher.data.intent === "save_template_customizations") {
          setCustomizationsMap(fetcher.data.templateCustomizations || {});
          setEditingTemplate(null); // Close editor
          setToastMessage("Template customized and saved!");
          setTimeout(() => setToastMessage(null), 3000);
        }
      } else if (fetcher.data.error) {
        setToastMessage("Error: " + fetcher.data.error);
        setTimeout(() => setToastMessage(null), 5000);
      }
    }
  }, [fetcher.data, fetcher.state]);

  useEffect(() => {
    if (templateCustomizations) {
      setCustomizationsMap(templateCustomizations);
    }
  }, [templateCustomizations]);

  const templates = TEMPLATES[activeTab];

  // Opens the edit popup with template-specific customizations loaded
  const startEditing = (template: Template) => {
    const existing = customizationsMap[template.id] || {};
    const initialColor = existing.primary_color || template.accent;
    setLocalCustomizations({
      logo_enabled: existing.logo_enabled !== false,
      logo_url: existing.logo_url || "",
      primary_color: initialColor,
      font: existing.font || "Inter",
      show_order_info: existing.show_order_info !== false,
      show_payment_info: existing.show_payment_info !== false,
      show_shipping_info: existing.show_shipping_info !== false,
      show_customer_info: existing.show_customer_info !== false,
      show_items_info: existing.show_items_info !== false,
      show_order_total: existing.show_order_total !== false,
      footer_text: existing.footer_text || "",
      show_social: existing.show_social !== false,

      // Order identification
      show_order_number: existing.show_order_number !== false,
      show_invoice_number: existing.show_invoice_number !== false,
      show_custom_invoice_number: existing.show_custom_invoice_number === true,
      show_purchase_order_number: existing.show_purchase_order_number === true,
      show_order_date: existing.show_order_date !== false,
      show_due_date: existing.show_due_date === true,
      date_format: existing.date_format || "YYYY-MM-DD HH:mm:ss",
      show_order_amount: existing.show_order_amount !== false,
      show_order_tags: existing.show_order_tags === true,
      show_order_metafields: existing.show_order_metafields === true,

      // Payment information
      show_payment_address: existing.show_payment_address !== false,
      show_payment_method: existing.show_payment_method !== false,
      show_credit_card: existing.show_credit_card !== false,

      // Shipping information
      show_company_info: existing.show_company_info === true,
      show_shipping_address: existing.show_shipping_address !== false,
      show_shipping_email: existing.show_shipping_email !== false,
      show_shipping_phone: existing.show_shipping_phone !== false,

      // Customer information
      show_customer_note: existing.show_customer_note === true,
      show_customer_metafields: existing.show_customer_metafields === true,

      // Items information
      show_product_image: existing.show_product_image !== false,
      show_product_sku: existing.show_product_sku !== false,
      show_product_weight: existing.show_product_weight === true,
      show_product_variant: existing.show_product_variant !== false,
      show_product_type: existing.show_product_type === true,
      show_discount: existing.show_discount !== false,
      show_discount_reason: existing.show_discount_reason === true,
      show_compare_at_price: existing.show_compare_at_price === true,
      item_price_exclude_tax: existing.item_price_exclude_tax === true,
      subtotal_include_tax: existing.subtotal_include_tax === true,
      item_price_after_discount: existing.item_price_after_discount === true,
      show_total_qty: existing.show_total_qty === true,
      show_item_total_tax: existing.show_item_total_tax !== false,
      show_properties: existing.show_properties === true,
      use_translation_for_title: existing.use_translation_for_title === true,
      show_product_tags: existing.show_product_tags === true,
      show_items_metafields: existing.show_items_metafields === true,
      show_variant_metafields: existing.show_variant_metafields === true,
      show_barcode: existing.show_barcode === true,
      show_commercial_invoice: existing.show_commercial_invoice === true,
      group_same_variant_items: existing.group_same_variant_items !== false,

      // Order totals details defaults
      show_order_subtotal: existing.show_order_subtotal !== false,
      show_order_discount: existing.show_order_discount !== false,
      show_order_discount_reason: existing.show_order_discount_reason === true,
      show_order_shipping: existing.show_order_shipping !== false,
      show_order_shipping_rate_name: existing.show_order_shipping_rate_name === true,
      show_order_exclude_tax: existing.show_order_exclude_tax === true,
      show_order_duties: existing.show_order_duties === true,
      show_order_tax: existing.show_order_tax !== false,
      show_group_tax_lines: existing.show_group_tax_lines === true,
      show_order_paid: existing.show_order_paid !== false,
      show_order_refund: existing.show_order_refund !== false,
      show_order_net_payment: existing.show_order_net_payment !== false,
      show_order_balance: existing.show_order_balance !== false,

      // Extra information settings defaults
      show_extra_barcode: existing.show_extra_barcode !== false,
      barcode_type: existing.barcode_type || "QR Code",
      show_custom_barcode_content: existing.show_custom_barcode_content === true,
      show_extra_order_notes: existing.show_extra_order_notes !== false,
      show_extra_footer_notes: existing.show_extra_footer_notes !== false,
      show_store_domain: existing.show_store_domain !== false,
      store_domain: existing.store_domain || "",
      show_signature: existing.show_signature === true,
      show_watermark: existing.show_watermark === true,

      // Social information settings defaults
      show_social_page: existing.show_social_page === true,
      facebook_url: existing.facebook_url || "",
      google_plus_url: existing.google_plus_url || "",
      instagram_url: existing.instagram_url || "",
      twitter_url: existing.twitter_url || "",
      youtube_url: existing.youtube_url || "",
      tiktok_url: existing.tiktok_url || "",
      pinterest_url: existing.pinterest_url || "",
    });
    setColorInputVal(initialColor);
    setExpandedSection("Color");
    setEditingTemplate(template);
  };

  const handleCustomizationChange = (field: keyof CustomizationOptions, value: any) => {
    setLocalCustomizations((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const saveCustomizations = () => {
    if (!editingTemplate) return;
    const fd = new FormData();
    fd.append("intent", "save_template_customizations");
    fd.append("templateId", editingTemplate.id);

    // Append options
    Object.keys(localCustomizations).forEach((key) => {
      fd.append(key, String(localCustomizations[key]));
    });

    fetcher.submit(fd, { method: "post" });
  };

  // Preset colors matching the color picker card design
  const swatchColors = ["#1f2430", "#1e90ff", "#3b5bdb", "#0d8c7e", "#f97316", "#e5453f", "#7050e8", "#1a1a1a"];

  return (
    <div className="page">
      <style>{css}</style>

      <main className="content">
        <h1 className="page-title">Templates</h1>



        <nav className="tabs" role="tablist" aria-label="Document type">
          {TABS.map((tab) => (
            <button
              key={tab}
              role="tab"
              aria-selected={activeTab === tab}
              className={`tab ${activeTab === tab ? "tab-active" : ""}`}
              onClick={() => setActiveTab(tab)}
            >
              {tab}
            </button>
          ))}
        </nav>

        {templates.length === 0 ? (
          <div className="empty-state">
            No {activeTab.toLowerCase()} templates yet.
          </div>
        ) : (
          <div className="template-grid">
            {templates.map((template) => {
              const isSelected = template.id === selectedIdMap[activeTab];
              const customOpts = customizationsMap[template.id] || {};
              const displayTemplate = {
                ...template,
                accent: customOpts.primary_color || template.accent,
              };

              return (
                <article
                  key={template.id}
                  className={`template-card ${isSelected ? "template-card-selected" : ""}`}
                >
                  <div className="card-actions">
                    <button className="btn btn-chip" onClick={() => startEditing(template)}>
                      <EditIcon />
                      Edit
                    </button>
                    <fetcher.Form method="post" style={{ display: "contents" }}>
                      <input type="hidden" name="intent" value="apply_template" />
                      <input type="hidden" name="templateId" value={template.id} />
                      <button
                        type="submit"
                        className={`btn btn-chip ${isSelected ? "btn-chip-selected" : "btn-chip-dark"}`}
                        disabled={isSelected}
                      >
                        <CheckIcon />
                        {isSelected ? "Selected" : "Apply"}
                      </button>
                    </fetcher.Form>
                  </div>

                  {/* Render the full detailed invoice preview scaled down to card container width */}
                  <div className="card-preview">
                    <div className="scaled-invoice-wrapper" style={{ backgroundColor: getTemplateBgColor(template.id, customOpts.primary_color) }}>
                      <TemplatePreview
                        template={displayTemplate}
                        customizations={customOpts}
                        shop={shop}
                        lastOrder={lastOrder}
                      />
                    </div>
                  </div>

                  <h3 className="card-name">{template.name}</h3>
                  <span className="card-orientation">{template.orientation}</span>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Fullscreen Template Editor Popup */}
      {editingTemplate && (
        <div className="editor-overlay">
          <div className="editor-card">
            {/* Header */}
            <header className="editor-header">
              <div>
                <h2>Customize {editingTemplate.name}</h2>
                <span className="editor-subtitle">Adjust parameters and preview updates instantly</span>
              </div>
              <div style={{ display: "flex", gap: "10px" }}>
                <button className="btn btn-secondary" onClick={() => setEditingTemplate(null)}>Cancel</button>
                <button className="btn btn-primary" onClick={saveCustomizations} disabled={fetcher.state === "submitting"}>
                  {fetcher.state === "submitting" ? "Saving..." : "Save Template"}
                </button>
              </div>
            </header>

            {/* Split Panel Body */}
            <div className="editor-body">
              {/* Left Side: Accordion Controls */}
              <div className="editor-controls-sidebar">
                {/* Logo Accordion */}
                <div className="accordion-item">
                  <div
                    className={`accordion-header ${expandedSection === "Logo" ? "expanded" : ""}`}
                    onClick={() => setExpandedSection(expandedSection === "Logo" ? null : "Logo")}
                  >
                    <div className="accordion-title-box">
                      <LogoOptionIcon />
                      <span>Logo</span>
                    </div>
                    <span className="arrow-indicator">{expandedSection === "Logo" ? "▼" : "▶"}</span>
                  </div>
                  {expandedSection === "Logo" && (
                    <div className="accordion-content animate-fade">
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={localCustomizations.logo_enabled !== false}
                          onChange={(e) => handleCustomizationChange("logo_enabled", e.target.checked)}
                        />
                        <span>Show logo on document</span>
                      </label>

                      {localCustomizations.logo_enabled !== false && (
                        <div className="form-group" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                          <div style={{ display: "flex", gap: "15px", alignItems: "center", marginBottom: "8px" }}>
                            {(localCustomizations.logo_url || shop?.logo_url) ? (
                              <img src={localCustomizations.logo_url || shop?.logo_url} alt="Logo preview" style={{ maxWidth: "60px", maxHeight: "60px", borderRadius: "4px", border: "1px solid #e5e7eb", objectFit: "contain" }} />
                            ) : (
                              <div style={{ width: "60px", height: "60px", background: "#f3f4f6", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "4px", border: "1px solid #e5e7eb", color: "#9ca3af", fontSize: "10px", fontWeight: "bold" }}>LOGO</div>
                            )}
                            <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
                              <label style={{ display: "inline-block", padding: "6px 12px", background: "#1f2430", color: "#ffffff", borderRadius: "4px", cursor: "pointer", fontSize: "12px", fontWeight: "600", textAlign: "center" }}>
                                Choose file
                                <input
                                  type="file"
                                  accept="image/*"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) {
                                      const reader = new FileReader();
                                      reader.onload = (event) => {
                                        if (event.target?.result) {
                                          handleCustomizationChange("logo_url", event.target.result as string);
                                        }
                                      };
                                      reader.readAsDataURL(file);
                                    }
                                  }}
                                  style={{ display: "none" }}
                                />
                              </label>
                              {localCustomizations.logo_url && (
                                <button
                                  type="button"
                                  onClick={() => handleCustomizationChange("logo_url", "")}
                                  style={{ padding: "0", background: "transparent", color: "#ef4444", border: "none", cursor: "pointer", fontSize: "11px", textDecoration: "underline", textAlign: "left" }}
                                >
                                  Use Store Default Logo
                                </button>
                              )}
                            </div>
                          </div>

                          <div>
                            <label className="input-label" style={{ display: "block", marginBottom: "4px" }}>Logo Image URL (Or Paste URL)</label>
                            <input
                              type="text"
                              className="text-input"
                              value={localCustomizations.logo_url || ""}
                              onChange={(e) => handleCustomizationChange("logo_url", e.target.value)}
                              placeholder={shop?.logo_url ? "Using default store settings logo" : "e.g. https://domain.com/logo.png"}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Color Accordion */}
                <div className="accordion-item">
                  <div
                    className={`accordion-header ${expandedSection === "Color" ? "expanded" : ""}`}
                    onClick={() => setExpandedSection(expandedSection === "Color" ? null : "Color")}
                  >
                    <div className="accordion-title-box">
                      <ColorOptionIcon />
                      <span>Color</span>
                    </div>
                    <span className="arrow-indicator">{expandedSection === "Color" ? "▼" : "▶"}</span>
                  </div>
                  {expandedSection === "Color" && (
                    <div className="accordion-content animate-fade">
                      <div className="color-picker-container">
                        {/* Interactive Saturation-Value Canvas and Hue Slider */}
                        <div className="picker-card-visual">
                          <div
                            className="gradient-palette"
                            onMouseDown={handleGradientMouseDown}
                            style={{
                              background: `linear-gradient(to bottom, transparent, #000), linear-gradient(to right, #fff, hsl(${hsv.h}, 100%, 50%))`,
                              backgroundBlendMode: "multiply",
                              cursor: "crosshair"
                            }}
                          >
                            <div
                              className="picker-point"
                              style={{
                                left: `${hsv.s}%`,
                                top: `${100 - hsv.v}%`,
                                background: currentHex
                              }}
                            />
                          </div>
                          <div
                            className="hue-bar"
                            onMouseDown={handleHueMouseDown}
                            style={{ cursor: "ns-resize" }}
                          >
                            <div
                              className="hue-indicator"
                              style={{
                                top: `${(hsv.h / 360) * 100}%`
                              }}
                            />
                          </div>
                        </div>

                        {/* Presets Grid */}
                        <div className="preset-swatches">
                          {swatchColors.map((color) => (
                            <button
                              key={color}
                              className={`swatch-btn ${localCustomizations.primary_color === color ? "active-swatch" : ""}`}
                              style={{ background: color }}
                              onClick={() => {
                                handleCustomizationChange("primary_color", color);
                                setColorInputVal(color);
                              }}
                              title={color}
                            />
                          ))}
                        </div>

                        {/* Hex text input */}
                        <div className="form-group" style={{ marginTop: "12px" }}>
                          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                            <input
                              type="color"
                              value={localCustomizations.primary_color || (editingTemplate ? editingTemplate.accent : "#000000")}
                              onChange={(e) => {
                                const val = e.target.value;
                                handleCustomizationChange("primary_color", val);
                                setColorInputVal(val);
                              }}
                              style={{ width: "36px", height: "36px", padding: "0", border: "1px solid #d1d5db", borderRadius: "4px", cursor: "pointer", background: "none" }}
                            />
                            <input
                              type="text"
                              className="text-input color-input-hex"
                              value={colorInputVal}
                              onChange={(e) => {
                                let val = e.target.value;
                                setColorInputVal(val);
                                let cleanHex = val.trim();
                                if (!cleanHex.startsWith("#") && /^[0-9A-F]{3,6}$/i.test(cleanHex)) {
                                  cleanHex = "#" + cleanHex;
                                }
                                if (/^#([0-9A-F]{3}){1,2}$/i.test(cleanHex)) {
                                  handleCustomizationChange("primary_color", cleanHex);
                                }
                              }}
                              placeholder="#000000"
                              style={{ flex: 1, height: "36px", padding: "8px", border: "1px solid #d1d5db", borderRadius: "4px", fontSize: "13px" }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Fonts Accordion */}
                <div className="accordion-item">
                  <div
                    className={`accordion-header ${expandedSection === "Fonts" ? "expanded" : ""}`}
                    onClick={() => setExpandedSection(expandedSection === "Fonts" ? null : "Fonts")}
                  >
                    <div className="accordion-title-box">
                      <FontOptionIcon />
                      <span>Fonts</span>
                    </div>
                    <span className="arrow-indicator">{expandedSection === "Fonts" ? "▼" : "▶"}</span>
                  </div>
                  {expandedSection === "Fonts" && (
                    <div className="accordion-content animate-fade">
                      <div className="form-group">
                        <label className="input-label">Font Family</label>
                        <select
                          className="select-input"
                          value={getCleanFontName(localCustomizations.font)}
                          onChange={(e) => handleCustomizationChange("font", e.target.value)}
                        >
                          <option value="Inter">Inter (Modern Sans)</option>
                          <option value="Roboto">Roboto (Clean Sans)</option>
                          <option value="Playfair Display">Playfair (Elegant Serif)</option>
                          <option value="Poppins">Poppins (Geometric Sans)</option>
                          <option value="Montserrat">Montserrat (Geometric Sans)</option>
                          <option value="Open Sans">Open Sans (Neutral Sans)</option>
                          <option value="Lora">Lora (Contemporary Serif)</option>
                          <option value="Merriweather">Merriweather (Readable Serif)</option>
                          <option value="Oswald">Oswald (Bold Condensed)</option>
                          <option value="Courier Prime">Courier Prime (Classic Typewriter)</option>
                          <option value="system-ui">System UI</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                {/* Order Information Accordion */}
                <div className="accordion-item">
                  <div
                    className={`accordion-header ${expandedSection === "Order info" ? "expanded" : ""}`}
                    onClick={() => setExpandedSection(expandedSection === "Order info" ? null : "Order info")}
                  >
                    <div className="accordion-title-box">
                      <OrderOptionIcon />
                      <span>Order information</span>
                    </div>
                    <span className="arrow-indicator">{expandedSection === "Order info" ? "▼" : "▶"}</span>
                  </div>
                  {expandedSection === "Order info" && (
                    <div className="accordion-content animate-fade" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                      
                      {/* Order identification */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Order identification</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_number !== false}
                              onChange={(e) => handleCustomizationChange("show_order_number", e.target.checked)}
                            />
                            <span>Order number</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_invoice_number !== false}
                              onChange={(e) => handleCustomizationChange("show_invoice_number", e.target.checked)}
                            />
                            <span>Invoice number</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_custom_invoice_number === true}
                              onChange={(e) => handleCustomizationChange("show_custom_invoice_number", e.target.checked)}
                            />
                            <span>Custom invoice number <span style={{ marginLeft: "4px", color: "#9ca3af" }}>+</span></span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_purchase_order_number === true}
                              onChange={(e) => handleCustomizationChange("show_purchase_order_number", e.target.checked)}
                            />
                            <span>Purchase order number <PremiumBadge /></span>
                          </label>
                        </div>
                      </div>

                      <hr style={{ border: "0", borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />

                      {/* Order dates */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Order dates</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_date !== false}
                              onChange={(e) => handleCustomizationChange("show_order_date", e.target.checked)}
                            />
                            <span>Order date</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_due_date === true}
                              onChange={(e) => handleCustomizationChange("show_due_date", e.target.checked)}
                            />
                            <span>Due date <StarterBadge /></span>
                          </label>
                        </div>

                        <div className="form-group" style={{ marginTop: "10px" }}>
                          <label className="input-label">Select date format</label>
                          <select
                            className="select-input"
                            value={localCustomizations.date_format || "YYYY-MM-DD HH:mm:ss"}
                            onChange={(e) => handleCustomizationChange("date_format", e.target.value)}
                          >
                            <option value="YYYY-MM-DD HH:mm:ss">2023-01-30 12:00:00</option>
                            <option value="2023-01-30">2023-01-30</option>
                            <option value="30/01/2023">30/01/2023</option>
                            <option value="01/30/2023">01/30/2023</option>
                          </select>
                        </div>
                      </div>

                      <hr style={{ border: "0", borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />

                      {/* Order details */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Order details</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_amount !== false}
                              onChange={(e) => handleCustomizationChange("show_order_amount", e.target.checked)}
                            />
                            <span>Order amount</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_tags === true}
                              onChange={(e) => handleCustomizationChange("show_order_tags", e.target.checked)}
                            />
                            <span>Order tags</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_metafields === true}
                              onChange={(e) => handleCustomizationChange("show_order_metafields", e.target.checked)}
                            />
                            <span>Order metafields <PremiumBadge /> <span style={{ marginLeft: "4px", color: "#9ca3af" }}>+</span></span>
                          </label>
                        </div>
                      </div>

                    </div>
                  )}
                </div>

                {/* Payment Information Accordion */}
                <div className="accordion-item">
                  <div
                    className={`accordion-header ${expandedSection === "Payment info" ? "expanded" : ""}`}
                    onClick={() => setExpandedSection(expandedSection === "Payment info" ? null : "Payment info")}
                  >
                    <div className="accordion-title-box">
                      <PaymentOptionIcon />
                      <span>Payment information</span>
                    </div>
                    <span className="arrow-indicator">{expandedSection === "Payment info" ? "▼" : "▶"}</span>
                  </div>
                  {expandedSection === "Payment info" && (
                    <div className="accordion-content animate-fade" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={localCustomizations.show_payment_address !== false}
                          onChange={(e) => handleCustomizationChange("show_payment_address", e.target.checked)}
                        />
                        <span>Payment address</span>
                      </label>

                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={localCustomizations.show_payment_method !== false}
                          onChange={(e) => handleCustomizationChange("show_payment_method", e.target.checked)}
                        />
                        <span>Payment method</span>
                      </label>

                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={localCustomizations.show_credit_card !== false}
                          onChange={(e) => handleCustomizationChange("show_credit_card", e.target.checked)}
                        />
                        <span>Credit card</span>
                      </label>
                    </div>
                  )}
                </div>

                {/* Shipping Information Accordion */}
                <div className="accordion-item">
                  <div
                    className={`accordion-header ${expandedSection === "Shipping info" ? "expanded" : ""}`}
                    onClick={() => setExpandedSection(expandedSection === "Shipping info" ? null : "Shipping info")}
                  >
                    <div className="accordion-title-box">
                      <ShippingOptionIcon />
                      <span>Shipping information</span>
                    </div>
                    <span className="arrow-indicator">{expandedSection === "Shipping info" ? "▼" : "▶"}</span>
                  </div>
                  {expandedSection === "Shipping info" && (
                    <div className="accordion-content animate-fade" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={localCustomizations.show_company_info === true}
                          onChange={(e) => handleCustomizationChange("show_company_info", e.target.checked)}
                        />
                        <span>Company Information <B2BBadge /> <span style={{ marginLeft: "4px", color: "#9ca3af" }}>+</span></span>
                      </label>

                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={localCustomizations.show_shipping_address !== false}
                          onChange={(e) => handleCustomizationChange("show_shipping_address", e.target.checked)}
                        />
                        <span>Shipping address</span>
                      </label>

                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={localCustomizations.show_shipping_email !== false}
                          onChange={(e) => handleCustomizationChange("show_shipping_email", e.target.checked)}
                        />
                        <span>Customer email</span>
                      </label>

                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={localCustomizations.show_shipping_phone !== false}
                          onChange={(e) => handleCustomizationChange("show_shipping_phone", e.target.checked)}
                        />
                        <span>Customer phone</span>
                      </label>
                    </div>
                  )}
                </div>

                {/* Customer Information Accordion */}
                <div className="accordion-item">
                  <div
                    className={`accordion-header ${expandedSection === "Customer info" ? "expanded" : ""}`}
                    onClick={() => setExpandedSection(expandedSection === "Customer info" ? null : "Customer info")}
                  >
                    <div className="accordion-title-box">
                      <CustomerOptionIcon />
                      <span>Customer information</span>
                    </div>
                    <span className="arrow-indicator">{expandedSection === "Customer info" ? "▼" : "▶"}</span>
                  </div>
                  {expandedSection === "Customer info" && (
                    <div className="accordion-content animate-fade" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={localCustomizations.show_customer_note === true}
                          onChange={(e) => handleCustomizationChange("show_customer_note", e.target.checked)}
                        />
                        <span>Customer note <StarterBadge /></span>
                      </label>

                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={localCustomizations.show_customer_metafields === true}
                          onChange={(e) => handleCustomizationChange("show_customer_metafields", e.target.checked)}
                        />
                        <span>Customer metafields <PremiumBadge /> <span style={{ marginLeft: "4px", color: "#9ca3af" }}>+</span></span>
                      </label>
                    </div>
                  )}
                </div>

                {/* Items Information Accordion */}
                <div className="accordion-item">
                  <div
                    className={`accordion-header ${expandedSection === "Items info" ? "expanded" : ""}`}
                    onClick={() => setExpandedSection(expandedSection === "Items info" ? null : "Items info")}
                  >
                    <div className="accordion-title-box">
                      <ItemsOptionIcon />
                      <span>Items information</span>
                    </div>
                    <span className="arrow-indicator">{expandedSection === "Items info" ? "▼" : "▶"}</span>
                  </div>
                  {expandedSection === "Items info" && (
                    <div className="accordion-content animate-fade" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                      
                      {/* Product details */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Product details</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_product_image !== false}
                              onChange={(e) => handleCustomizationChange("show_product_image", e.target.checked)}
                            />
                            <span>Show product image</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_product_sku !== false}
                              onChange={(e) => handleCustomizationChange("show_product_sku", e.target.checked)}
                            />
                            <span>Show product SKU</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_product_weight === true}
                              onChange={(e) => handleCustomizationChange("show_product_weight", e.target.checked)}
                            />
                            <span>Show product weight</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_product_variant !== false}
                              onChange={(e) => handleCustomizationChange("show_product_variant", e.target.checked)}
                            />
                            <span>Show product variant</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_product_type === true}
                              onChange={(e) => handleCustomizationChange("show_product_type", e.target.checked)}
                            />
                            <span>Show product type <PremiumBadge /></span>
                          </label>
                        </div>
                      </div>

                      <hr style={{ border: "0", borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />

                      {/* Pricing and discounts */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Pricing and discounts</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_discount !== false}
                              onChange={(e) => handleCustomizationChange("show_discount", e.target.checked)}
                            />
                            <span>Show discount</span>
                          </label>

                          <label className="checkbox-label" style={{ marginLeft: "20px" }}>
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_discount_reason === true}
                              onChange={(e) => handleCustomizationChange("show_discount_reason", e.target.checked)}
                              disabled={localCustomizations.show_discount === false}
                            />
                            <span>Show discount reason</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_compare_at_price === true}
                              onChange={(e) => handleCustomizationChange("show_compare_at_price", e.target.checked)}
                            />
                            <span>Show compare-at price</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.item_price_exclude_tax === true}
                              onChange={(e) => handleCustomizationChange("item_price_exclude_tax", e.target.checked)}
                            />
                            <div style={{ display: "flex", flexDirection: "column" }}>
                              <span>Item price exclude tax</span>
                              <span style={{ fontSize: "10px", color: "#6b7280" }}>Only affects orders with prices that include tax.</span>
                            </div>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.subtotal_include_tax === true}
                              onChange={(e) => handleCustomizationChange("subtotal_include_tax", e.target.checked)}
                            />
                            <div style={{ display: "flex", flexDirection: "column" }}>
                              <span>Subtotal include tax</span>
                              <span style={{ fontSize: "10px", color: "#6b7280" }}>Only affects orders with prices that do not include tax.</span>
                            </div>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.item_price_after_discount === true}
                              onChange={(e) => handleCustomizationChange("item_price_after_discount", e.target.checked)}
                            />
                            <span>Item price after discount <span style={{ marginLeft: "4px", color: "#9ca3af" }}>+</span></span>
                          </label>
                        </div>
                      </div>

                      <hr style={{ border: "0", borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />

                      {/* Quantity and tax */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Quantity and tax</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_total_qty === true}
                              onChange={(e) => handleCustomizationChange("show_total_qty", e.target.checked)}
                            />
                            <span>Show total qty</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_item_total_tax !== false}
                              onChange={(e) => handleCustomizationChange("show_item_total_tax", e.target.checked)}
                            />
                            <span>Show item's total tax</span>
                          </label>
                        </div>
                      </div>

                      <hr style={{ border: "0", borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />

                      {/* Properties */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Properties</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_properties === true}
                              onChange={(e) => handleCustomizationChange("show_properties", e.target.checked)}
                            />
                            <span>Show properties</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.use_translation_for_title === true}
                              onChange={(e) => handleCustomizationChange("use_translation_for_title", e.target.checked)}
                            />
                            <span>Use translation for product title <StarterBadge /></span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_product_tags === true}
                              onChange={(e) => handleCustomizationChange("show_product_tags", e.target.checked)}
                            />
                            <span>Show product tags <PremiumBadge /> <span style={{ marginLeft: "4px", color: "#9ca3af" }}>+</span></span>
                          </label>
                        </div>
                      </div>

                      <hr style={{ border: "0", borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />

                      {/* Metafields */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Metafields</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_items_metafields === true}
                              onChange={(e) => handleCustomizationChange("show_items_metafields", e.target.checked)}
                            />
                            <span>Show items's metafields <PremiumBadge /> <span style={{ marginLeft: "4px", color: "#9ca3af" }}>+</span></span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_variant_metafields === true}
                              onChange={(e) => handleCustomizationChange("show_variant_metafields", e.target.checked)}
                            />
                            <span>Show variant metafields <PremiumBadge /> <span style={{ marginLeft: "4px", color: "#9ca3af" }}>+</span></span>
                          </label>
                        </div>
                      </div>

                      <hr style={{ border: "0", borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />

                      {/* Additional settings */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Additional settings</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_barcode === true}
                              onChange={(e) => handleCustomizationChange("show_barcode", e.target.checked)}
                            />
                            <span>Show barcode</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_commercial_invoice === true}
                              onChange={(e) => handleCustomizationChange("show_commercial_invoice", e.target.checked)}
                            />
                            <span>Show commercial invoice (HS code) <PremiumBadge /></span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.group_same_variant_items !== false}
                              onChange={(e) => handleCustomizationChange("group_same_variant_items", e.target.checked)}
                            />
                            <span>Group same variant items</span>
                          </label>
                        </div>
                      </div>

                    </div>
                  )}
                </div>

                {/* Order total information Accordion */}
                <div className="accordion-item">
                  <div
                    className={`accordion-header ${expandedSection === "Order total" ? "expanded" : ""}`}
                    onClick={() => setExpandedSection(expandedSection === "Order total" ? null : "Order total")}
                  >
                    <div className="accordion-title-box">
                      <TotalsOptionIcon />
                      <span>Order total information</span>
                    </div>
                    <span className="arrow-indicator">{expandedSection === "Order total" ? "▼" : "▶"}</span>
                  </div>
                  {expandedSection === "Order total" && (
                    <div className="accordion-content animate-fade" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                      
                      {/* Order summary */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Order summary</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_subtotal !== false}
                              onChange={(e) => handleCustomizationChange("show_order_subtotal", e.target.checked)}
                            />
                            <span>Order subtotal</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_discount !== false}
                              onChange={(e) => handleCustomizationChange("show_order_discount", e.target.checked)}
                            />
                            <span>Order discount</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_discount_reason === true}
                              onChange={(e) => handleCustomizationChange("show_order_discount_reason", e.target.checked)}
                            />
                            <span>Order discount reason</span>
                          </label>
                        </div>
                      </div>

                      <hr style={{ border: "0", borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />

                      {/* Shipping details */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Shipping details</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_shipping !== false}
                              onChange={(e) => handleCustomizationChange("show_order_shipping", e.target.checked)}
                            />
                            <span>Order shipping</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_shipping_rate_name === true}
                              onChange={(e) => handleCustomizationChange("show_order_shipping_rate_name", e.target.checked)}
                            />
                            <span>Order shipping rate name</span>
                          </label>
                        </div>
                      </div>

                      <hr style={{ border: "0", borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />

                      {/* Tax details */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Tax details</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_exclude_tax === true}
                              onChange={(e) => handleCustomizationChange("show_order_exclude_tax", e.target.checked)}
                            />
                            <span>Order exclude tax</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_duties === true}
                              onChange={(e) => handleCustomizationChange("show_order_duties", e.target.checked)}
                            />
                            <span>Duties <PremiumBadge /></span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_tax !== false}
                              onChange={(e) => handleCustomizationChange("show_order_tax", e.target.checked)}
                            />
                            <span>TAX/VAT/GST</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_group_tax_lines === true}
                              onChange={(e) => handleCustomizationChange("show_group_tax_lines", e.target.checked)}
                            />
                            <span>Group tax lines</span>
                          </label>
                        </div>
                      </div>

                      <hr style={{ border: "0", borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />

                      {/* Payment details */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Payment details</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_paid !== false}
                              onChange={(e) => handleCustomizationChange("show_order_paid", e.target.checked)}
                            />
                            <span>Order paid by customer</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_refund !== false}
                              onChange={(e) => handleCustomizationChange("show_order_refund", e.target.checked)}
                            />
                            <span>Order refund amount</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_net_payment !== false}
                              onChange={(e) => handleCustomizationChange("show_order_net_payment", e.target.checked)}
                            />
                            <span>Order net payment</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_order_balance !== false}
                              onChange={(e) => handleCustomizationChange("show_order_balance", e.target.checked)}
                            />
                            <span>Balance</span>
                          </label>
                        </div>
                      </div>

                    </div>
                  )}
                </div>

                {/* Extra information Accordion */}
                <div className="accordion-item">
                  <div
                    className={`accordion-header ${expandedSection === "Extra info" ? "expanded" : ""}`}
                    onClick={() => setExpandedSection(expandedSection === "Extra info" ? null : "Extra info")}
                  >
                    <div className="accordion-title-box">
                      <ExtraOptionIcon />
                      <span>Extra information</span>
                    </div>
                    <span className="arrow-indicator">{expandedSection === "Extra info" ? "▼" : "▶"}</span>
                  </div>
                  {expandedSection === "Extra info" && (
                    <div className="accordion-content animate-fade" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                      
                      {/* Barcode settings */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Barcode settings</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_extra_barcode !== false}
                              onChange={(e) => handleCustomizationChange("show_extra_barcode", e.target.checked)}
                            />
                            <span>Order barcode</span>
                          </label>

                          {localCustomizations.show_extra_barcode !== false && (
                            <div style={{ paddingLeft: "20px", display: "flex", flexDirection: "column", gap: "8px", marginTop: "4px" }}>
                              <label className="input-label" style={{ display: "block", marginBottom: "2px" }}>Select barcode type</label>
                              <select
                                className="select-input"
                                value={localCustomizations.barcode_type || "QR Code"}
                                onChange={(e) => handleCustomizationChange("barcode_type", e.target.value)}
                                style={{ width: "100%" }}
                              >
                                <option value="QR Code">QR Code</option>
                                <option value="Code 128">Code 128</option>
                                <option value="EAN-13">EAN-13</option>
                                <option value="EAN-8">EAN-8</option>
                                <option value="UPC-A">UPC-A</option>
                                <option value="UPC-E">UPC-E</option>
                              </select>

                              <label className="checkbox-label" style={{ marginTop: "4px" }}>
                                <input
                                  type="checkbox"
                                  checked={localCustomizations.show_custom_barcode_content === true}
                                  onChange={(e) => handleCustomizationChange("show_custom_barcode_content", e.target.checked)}
                                />
                                <span>Custom barcode content <PremiumBadge /></span>
                              </label>
                            </div>
                          )}
                        </div>
                      </div>

                      <hr style={{ border: "0", borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />

                      {/* Additional information */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Additional information</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_extra_order_notes !== false}
                              onChange={(e) => handleCustomizationChange("show_extra_order_notes", e.target.checked)}
                            />
                            <span>Order notes</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_extra_footer_notes !== false}
                              onChange={(e) => handleCustomizationChange("show_extra_footer_notes", e.target.checked)}
                            />
                            <span>Footer notes</span>
                          </label>

                          {localCustomizations.show_extra_footer_notes !== false && (
                            <div style={{ paddingLeft: "20px", display: "flex", flexDirection: "column", gap: "4px" }}>
                              <textarea
                                className="text-input textarea-input"
                                rows={3}
                                value={localCustomizations.footer_text || ""}
                                onChange={(e) => handleCustomizationChange("footer_text", e.target.value)}
                                placeholder="Thank you for your purchase!"
                                style={{ width: "100%", fontSize: "12px", padding: "6px" }}
                              />
                              <button
                                type="button"
                                style={{ background: "none", border: "none", color: "#006e52", fontSize: "11px", textDecoration: "underline", textAlign: "left", cursor: "pointer", padding: "0" }}
                                onClick={() => alert("Multi-language translation tool is a template option.")}
                              >
                                Translate for multiple language
                              </button>
                            </div>
                          )}

                          <label className="checkbox-label" style={{ marginTop: "4px" }}>
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_store_domain !== false}
                              onChange={(e) => handleCustomizationChange("show_store_domain", e.target.checked)}
                            />
                            <span>Store domain</span>
                          </label>

                          {localCustomizations.show_store_domain !== false && (
                            <div style={{ paddingLeft: "20px" }}>
                              <input
                                type="text"
                                className="text-input"
                                value={localCustomizations.store_domain || ""}
                                onChange={(e) => handleCustomizationChange("store_domain", e.target.value)}
                                placeholder="bhavindev.myshopify.com"
                                style={{ width: "100%", fontSize: "12px", padding: "6px" }}
                              />
                            </div>
                          )}
                        </div>
                      </div>

                      <hr style={{ border: "0", borderTop: "1px solid #e5e7eb", margin: "4px 0" }} />

                      {/* Payment verification */}
                      <div>
                        <h4 style={{ fontWeight: "600", fontSize: "13px", color: "#374151", marginBottom: "8px" }}>Payment verification</h4>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_signature === true}
                              onChange={(e) => handleCustomizationChange("show_signature", e.target.checked)}
                            />
                            <span>Signature <PremiumBadge /> +</span>
                          </label>

                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={localCustomizations.show_watermark === true}
                              onChange={(e) => handleCustomizationChange("show_watermark", e.target.checked)}
                            />
                            <span>Paid/unpaid watermark</span>
                          </label>
                        </div>
                      </div>

                    </div>
                  )}
                </div>

                {/* Social information Accordion */}
                <div className="accordion-item">
                  <div
                    className={`accordion-header ${expandedSection === "Social info" ? "expanded" : ""}`}
                    onClick={() => setExpandedSection(expandedSection === "Social info" ? null : "Social info")}
                  >
                    <div className="accordion-title-box">
                      <SocialOptionIcon />
                      <span>Social information</span>
                    </div>
                    <span className="arrow-indicator">{expandedSection === "Social info" ? "▼" : "▶"}</span>
                  </div>
                  {expandedSection === "Social info" && (
                    <div className="accordion-content animate-fade" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={localCustomizations.show_social_page === true}
                          onChange={(e) => handleCustomizationChange("show_social_page", e.target.checked)}
                        />
                        <span>Social page +</span>
                      </label>

                      {localCustomizations.show_social_page === true && (
                        <div style={{ paddingLeft: "16px", display: "flex", flexDirection: "column", gap: "10px" }}>
                          <div>
                            <input
                              type="text"
                              className="text-input"
                              value={localCustomizations.facebook_url || ""}
                              onChange={(e) => handleCustomizationChange("facebook_url", e.target.value)}
                              placeholder="Facebook url"
                              style={{ width: "100%", fontSize: "12.5px", padding: "8px" }}
                            />
                          </div>

                          <div>
                            <input
                              type="text"
                              className="text-input"
                              value={localCustomizations.google_plus_url || ""}
                              onChange={(e) => handleCustomizationChange("google_plus_url", e.target.value)}
                              placeholder="Google+ url"
                              style={{ width: "100%", fontSize: "12.5px", padding: "8px" }}
                            />
                          </div>

                          <div>
                            <input
                              type="text"
                              className="text-input"
                              value={localCustomizations.instagram_url || ""}
                              onChange={(e) => handleCustomizationChange("instagram_url", e.target.value)}
                              placeholder="Instagram url"
                              style={{ width: "100%", fontSize: "12.5px", padding: "8px" }}
                            />
                          </div>

                          <div>
                            <input
                              type="text"
                              className="text-input"
                              value={localCustomizations.twitter_url || ""}
                              onChange={(e) => handleCustomizationChange("twitter_url", e.target.value)}
                              placeholder="Twitter url"
                              style={{ width: "100%", fontSize: "12.5px", padding: "8px" }}
                            />
                          </div>

                          <div>
                            <input
                              type="text"
                              className="text-input"
                              value={localCustomizations.youtube_url || ""}
                              onChange={(e) => handleCustomizationChange("youtube_url", e.target.value)}
                              placeholder="Youtube url"
                              style={{ width: "100%", fontSize: "12.5px", padding: "8px" }}
                            />
                          </div>

                          <div>
                            <input
                              type="text"
                              className="text-input"
                              value={localCustomizations.tiktok_url || ""}
                              onChange={(e) => handleCustomizationChange("tiktok_url", e.target.value)}
                              placeholder="Tiktok url"
                              style={{ width: "100%", fontSize: "12.5px", padding: "8px" }}
                            />
                          </div>

                          <div>
                            <input
                              type="text"
                              className="text-input"
                              value={localCustomizations.pinterest_url || ""}
                              onChange={(e) => handleCustomizationChange("pinterest_url", e.target.value)}
                              placeholder="Pinterest url"
                              style={{ width: "100%", fontSize: "12.5px", padding: "8px" }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Right Side: Center Deep Live Preview */}
              <div className="editor-preview-canvas">
                <div className="editor-preview-paper-card" style={{ backgroundColor: getTemplateBgColor(editingTemplate?.id, localCustomizations.primary_color) }}>
                  <TemplatePreview
                    template={editingTemplate}
                    customizations={localCustomizations}
                    shop={shop}
                    lastOrder={lastOrder}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast alert */}
      {toastMessage && (
        <div className="custom-toast">
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}

// ─── Option Icons ──────────────────────────────────────────────────────────────
const LogoOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></svg>
);
const ColorOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 14.7255 3.09032 17.1962 4.85857 19C5.00499 19.1464 5.09346 19.3492 5.09346 19.5563V20.5C5.09346 21.3284 5.76503 22 6.59346 22H12Z" /><circle cx="7.5" cy="10.5" r="1.5" /><circle cx="11.5" cy="7.5" r="1.5" /><circle cx="16.5" cy="9.5" r="1.5" /><circle cx="15.5" cy="14.5" r="1.5" /></svg>
);
const FontOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><polyline points="4 7 4 4 20 4 20 7" /><line x1="9" y1="20" x2="15" y2="20" /><line x1="12" y1="4" x2="12" y2="20" /></svg>
);
const OrderOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /><polyline points="10 9 9 9 8 9" /></svg>
);
const PaymentOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2" /><line x1="1" y1="10" x2="23" y2="10" /></svg>
);
const ShippingOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></svg>
);
const CustomerOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>
);
const ItemsOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>
);
const TotalsOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>
);
const ExtraOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" /></svg>
);
const SocialOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 1 1-7.6-14h.9a6.3 6.3 0 0 1 5.3 5.3 3.1 3.1 0 0 1 2.3 2.9v1z" /></svg>
);
const FacebookIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" style={{ fill: "#1877f2" }}>
    <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
  </svg>
);
const GooglePlusIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" style={{ fill: "#db4437" }}>
    <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm-1.89 16.53c-2.48 0-4.52-2.03-4.52-4.52s2.04-4.52 4.52-4.52c1.2 0 2.22.44 3.01 1.18l-1.22 1.18c-.33-.31-.9-.68-1.79-.68-1.54 0-2.8 1.28-2.8 2.84s1.26 2.84 2.8 2.84c1.79 0 2.46-1.28 2.56-1.94H10.1v-1.54h4.15c.04.22.07.47.07.76 0 2.51-1.68 4.2-4.21 4.2zm9.14-4.01h-1.37v1.37h-1.03v-1.37h-1.37V11.5h1.37V10.1h1.03v1.37h1.37v1.02z"/>
  </svg>
);
const InstagramIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20">
    <circle cx="12" cy="12" r="12" fill="url(#ig-grad)" />
    <defs>
      <linearGradient id="ig-grad" x1="0%" y1="100%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#fdf497" />
        <stop offset="5%" stopColor="#fdf497" />
        <stop offset="45%" stopColor="#fd5949" />
        <stop offset="60%" stopColor="#d6249f" />
        <stop offset="90%" stopColor="#285AEB" />
      </linearGradient>
    </defs>
    <path d="M12 6.84c-1.68 0-1.89.01-2.55.04-.6.03-1.02.12-1.38.26-.37.14-.69.34-.99.65-.32.3-.51.61-.65.98-.14.36-.23.78-.26 1.38-.03.66-.04.87-.04 2.55s.01 2.89.04 3.55c.03.6.12 1.02.26 1.38.14.37.34.69.65.99.3.32.61.51.98.65.36.14.78.23 1.38.26.66.03.87.04 2.55.04s2.89-.01 3.55-.04c.6-.03 1.02-.12 1.38-.26.37-.14.69-.34.99-.65.32-.3.51-.61.65-.98.14-.36.23-.78.26-1.38.03-.66.04-.87.04-2.55s-.01-2.89-.04-3.55c-.03-.6-.12-1.02-.26-1.38-.14-.37-.34-.69-.65-.99-.3-.32-.61-.51-.98-.65-.36-.14-.78-.23-1.38-.26-.66-.03-.87-.04-2.55-.04zm0 1.28c1.65 0 1.85.01 2.51.04.6.03.93.13 1.15.21.29.11.5.25.71.47.22.21.36.42.47.71.09.22.18.54.21 1.15.03.65.04.85.04 2.51s-.01 1.85-.04 2.51c-.03.6-.13.93-.21 1.15-.11.29-.25.5-.47.71-.21.22-.42.36-.71.47-.22.09-.54.18-1.15.21-.65.03-.85.04-2.51.04s-1.85-.01-2.51-.04c-.6-.03-.93-.13-1.15-.21-.29-.11-.5-.25-.71-.47-.22-.21-.36-.42-.47-.71-.09-.22-.18-.54-.21-1.15-.03-.65-.04-.85-.04-2.51s.01-1.85.04-2.51c.03-.6.13-.93.21-1.15.11-.29.25-.5.47-.71.21-.22.42-.36.71-.47.22-.09.54-.18 1.15-.21.65-.03.85-.04 2.51-.04z" fill="#ffffff" />
    <path d="M12 9.07c-1.62 0-2.93 1.31-2.93 2.93s1.31 2.93 2.93 2.93 2.93-1.31 2.93-2.93-1.31-2.93-2.93-2.93zm0 4.57c-.91 0-1.64-.73-1.64-1.64s.73-1.64 1.64-1.64 1.64.73 1.64 1.64-.73 1.64-1.64 1.64z" fill="#ffffff" />
    <circle cx="15.05" cy="8.95" r="0.68" fill="#ffffff" />
  </svg>
);
const PinterestIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" style={{ fill: "#bd081c" }}>
    <path d="M12 0C5.373 0 0 5.373 0 12c0 5.084 3.163 9.426 7.627 11.174-.105-.949-.2-2.405.042-3.441.218-.937 1.407-5.965 1.407-5.965s-.359-.719-.359-1.782c0-1.668.967-2.914 2.171-2.914 1.023 0 1.518.769 1.518 1.69 0 1.029-.655 2.568-.992 3.993-.283 1.194.599 2.169 1.776 2.169 2.133 0 3.772-2.249 3.772-5.495 0-2.873-2.064-4.882-5.012-4.882-3.414 0-5.418 2.561-5.418 5.207 0 1.031.397 2.138.893 2.738.098.119.112.224.083.342-.091.381-.295 1.201-.335 1.366-.053.218-.175.265-.403.159-1.503-.7-2.442-2.902-2.442-4.669 0-3.802 2.764-7.294 7.968-7.294 4.183 0 7.434 2.981 7.434 6.965 0 4.155-2.62 7.5-6.257 7.5-1.222 0-2.371-.635-2.764-1.384 0 0-.604 2.3-.751 2.868-.273 1.052-1.01 2.371-1.503 3.17C8.948 23.869 10.435 24 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0z"/>
  </svg>
);
const TwitterIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20">
    <circle cx="12" cy="12" r="12" fill="#000000" />
    <path d="M16.99 7.07h1.41l-3.08 3.52L19 15.33h-2.83l-2.22-2.91-2.54 2.91H8l3.29-3.76L8 7.07h2.9l2.01 2.66 2.08-2.66zm-.5 7.42h.78L10.55 7.87h-.83l6.77 6.62z" fill="#ffffff" />
  </svg>
);
const YoutubeIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" style={{ fill: "#ff0000" }}>
    <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm4.851 15.652c-.149.56-1.077.585-4.851.585s-4.702-.025-4.851-.585c-.174-.652-.174-6.652 0-7.304.149-.56 1.077-.585 4.851-.585s4.702.025 4.851.585c.174.652.174 6.652 0 7.304zM9.75 8.75v6.5l5.5-3.25-5.5-3.25z"/>
  </svg>
);
const TiktokIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20">
    <circle cx="12" cy="12" r="12" fill="#010101" />
    <path d="M15.42 9.54a2.91 2.91 0 0 1-1.63-.56V13a3.44 3.44 0 1 1-3.44-3.44c.16 0 .31.02.47.05v1.3a2.15 2.15 0 1 0 1.67 2.09V6.5h1.3a2.9 2.9 0 0 0 1.63 1.41v1.63z" fill="#ffffff" />
  </svg>
);

function EditIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
      <path
        d="M9.5 1.5 12.5 4.5 4.5 12.5 1 13 1.5 9.5 9.5 1.5Z"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
      <circle cx="7" cy="7" r="6.2" stroke="currentColor" strokeWidth="1.2" />
      <path d="M4.2 7.2 6.2 9.2 9.8 5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChatBubbleIcon({ small = false }: { small?: boolean }) {
  const size = small ? 26 : 46;
  return (
    <svg width={size} height={size} viewBox="0 0 46 46" fill="none">
      <circle cx="23" cy="23" r="23" fill={small ? "transparent" : "#e9edf1"} />
      <path
        d="M13 18a5 5 0 0 1 5-5h10a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5h-6l-6 5v-5h-3a5 5 0 0 1-5-5v-6Z"
        fill="#20242c"
      />
      <circle cx="18" cy="21" r="1.4" fill="#fff" />
      <circle cx="23" cy="21" r="1.4" fill="#fff" />
      <circle cx="28" cy="21" r="1.4" fill="#fff" />
    </svg>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);

const css = `
  @import url('https://fonts.googleapis.com/css2?family=Courier+Prime:ital,wght@0,400;0,700;1,400;1,700&family=Inter:wght@300;400;500;600;700;800&family=Lora:ital,wght@0,400;0,500;0,600;0,700;1,400;1,500;1,600;1,700&family=Merriweather:ital,wght@0,300;0,400;0,700;0,900;1,300;1,400;1,700;1,900&family=Montserrat:ital,wght@0,100..900;1,100..900&family=Open+Sans:ital,wght@0,300..800;1,300..800&family=Oswald:wght@200..700&family=Playfair+Display:ital,wght@0,400..900;1,400..900&family=Poppins:ital,wght@0,100..900;1,100..900&family=Roboto:ital,wght@0,100;0,300;0,400;0,500;0,700;0,900;1,100;1,300;1,400;1,500;1,700;1,900&display=swap');

  :root {
    --ink: #1f2430;
    --muted: #6b7280;
    --line: #e5e7eb;
    --surface: #f6f6f7;
    --accent: #008060;
  }

  * { box-sizing: border-box; }

  .page {
    min-height: 100vh;
    background: var(--surface);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    color: var(--ink);
  }

  .content { max-width: 100%; padding: 28px 24px 80px; }

  .page-title { font-size: 22px; font-weight: 600; margin: 0 0 18px; }

  .support-banner {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
    background: #ffffff;
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 20px 24px;
    margin-bottom: 20px;
  }

  .banner-text h2 { margin: 0 0 6px; font-size: 15px; font-weight: 600; }
  .banner-text p { margin: 0 0 14px; font-size: 13px; color: var(--muted); max-width: 560px; line-height: 1.5; }

  .banner-close {
    position: absolute; top: 12px; right: 14px;
    border: none; background: transparent; cursor: pointer;
    font-size: 16px; color: var(--muted); line-height: 1;
  }

  .banner-illustration {
    width: 72px; height: 72px;
    border-radius: 50%;
    background: #eef1f4;
    display: grid; place-items: center;
    flex-shrink: 0;
  }

  .btn {
    display: inline-flex; align-items: center; gap: 6px;
    font-size: 13px; font-weight: 600;
    border-radius: 6px;
    cursor: pointer;
    border: 1px solid var(--line);
    padding: 8px 16px;
    transition: all 0.2s;
  }

  .btn-primary {
    background: #008060;
    color: #ffffff;
    border-color: #008060;
  }
  .btn-primary:hover:not(:disabled) {
    background: #006e52;
    border-color: #006e52;
  }
  .btn-primary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .btn-secondary {
    background: #fff; color: var(--ink);
  }
  .btn-secondary:hover { background: var(--surface); }

  .tabs {
    display: inline-flex; gap: 2px;
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 3px;
    margin-bottom: 22px;
  }

  .tab {
    border: none; background: transparent;
    padding: 7px 14px;
    font-size: 13px; font-weight: 500;
    color: var(--muted);
    border-radius: 6px;
    cursor: pointer;
  }
  .tab:hover { color: var(--ink); }
  .tab-active { background: var(--surface); color: var(--ink); }

  .template-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
    gap: 20px;
  }

  .template-card {
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
  }

  .template-card-selected { border-color: #008060; box-shadow: 0 0 0 1px #008060; }

  .card-actions {
    display: flex; justify-content: space-between;
    width: 100%; margin-bottom: 10px;
  }

  .btn-chip {
    background: #fff; color: var(--ink);
    padding: 5px 10px; font-size: 12px;
  }
  .btn-chip-dark { background: var(--ink); color: #fff; border-color: var(--ink); }
  .btn-chip-selected { background: #eef1f4; color: var(--muted); cursor: default; }

  .card-preview {
    width: 220px;
    height: 300px;
    border: 1px solid var(--line);
    border-radius: 4px;
    overflow: hidden;
    margin-bottom: 12px;
    position: relative;
    background: #eaeaea;
  }

  .scaled-invoice-wrapper {
    width: 760px;
    height: 1050px;
    transform: scale(0.28947);
    transform-origin: top left;
    pointer-events: none;
    background: #ffffff;
  }

  .card-name { margin: 0 0 8px; font-size: 14px; font-weight: 600; }

  .card-orientation {
    font-size: 11px; color: var(--muted);
    background: var(--surface);
    border-radius: 999px;
    padding: 3px 10px;
  }

  .empty-state {
    padding: 48px; text-align: center;
    color: var(--muted); font-size: 14px;
    background: #fff; border: 1px dashed var(--line); border-radius: 10px;
  }

  /* Fullscreen template editor popup overlay */
  .editor-overlay {
    position: fixed;
    top: 0; left: 0; right: 0; bottom: 0;
    background: #f3f4f6;
    z-index: 9999;
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
    animation: fade-in-anim 0.2s ease-out;
  }

  .editor-card {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
    overflow: hidden;
  }

  .editor-header {
    height: 64px;
    background: #ffffff;
    border-bottom: 1px solid var(--line);
    padding: 0 24px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-shrink: 0;
  }

  .editor-header h2 {
    font-size: 16px;
    font-weight: 700;
    color: #111827;
    margin: 0 0 2px 0;
  }

  .editor-subtitle {
    font-size: 11.5px;
    color: #6b7280;
  }

  .editor-body {
    flex-grow: 1;
    display: flex;
    overflow: hidden;
    height: calc(100vh - 64px);
    min-height: 0;
  }

  /* Left column customization accordion scrollable */
  .editor-controls-sidebar {
    width: 360px;
    background: #ffffff;
    border-right: 1px solid var(--line);
    padding: 20px;
    overflow-y: auto;
    flex-shrink: 0;
    height: 100%;
    box-sizing: border-box;
  }

  /* Right column centered live drawing */
  .editor-preview-canvas {
    flex-grow: 1;
    background: #eaeaea;
    overflow-y: auto;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 30px;
    height: 100%;
    min-height: 0;
  }

  .editor-preview-paper-card {
    width: 760px;
    background: #ffffff;
    border-radius: 8px;
    box-shadow: 0 10px 40px rgba(0, 0, 0, 0.12);
    padding: 36px;
    margin: 20px auto;
    min-height: 1050px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
  }

  /* Accordion Item styles */
  .accordion-item {
    border: 1px solid var(--line);
    border-radius: 8px;
    overflow: hidden;
    background: #ffffff;
    box-shadow: 0 1px 2px rgba(0,0,0,0.02);
    margin-bottom: 12px;
  }

  .accordion-header {
    padding: 12px 16px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    cursor: pointer;
    background: #ffffff;
    user-select: none;
    transition: background 0.15s;
  }

  .accordion-header:hover {
    background: #fcfcfc;
  }

  .accordion-header.expanded {
    background: #f9fafb;
    border-bottom: 1px solid var(--line);
  }

  .accordion-title-box {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13.5px;
    font-weight: 600;
    color: #374151;
  }

  .arrow-indicator {
    font-size: 10px;
    color: #9ca3af;
  }

  .accordion-content {
    padding: 16px;
    background: #ffffff;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  /* Color picker visual component styles */
  .color-picker-container {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .picker-card-visual {
    height: 180px;
    display: flex;
    gap: 12px;
  }

  .gradient-palette {
    flex-grow: 1;
    border-radius: 8px;
    position: relative;
    border: 1px solid var(--line);
  }

  .picker-point {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 2px solid #ffffff;
    box-shadow: 0 2px 4px rgba(0,0,0,0.35);
    position: absolute;
    transform: translate(-50%, -50%);
    pointer-events: none;
  }

  .hue-bar {
    width: 16px;
    border-radius: 8px;
    background: linear-gradient(to bottom, red 0%, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, red 100%);
    border: 1px solid var(--line);
    position: relative;
  }

  .hue-indicator {
    position: absolute;
    left: -2px;
    right: -2px;
    height: 6px;
    background: #ffffff;
    border: 1px solid #9ca3af;
    border-radius: 3px;
    box-shadow: 0 1px 3px rgba(0,0,0,0.2);
    pointer-events: none;
    transform: translateY(-50%);
  }

  .preset-swatches {
    display: grid;
    grid-template-columns: repeat(8, 1fr);
    gap: 8px;
  }

  .swatch-btn {
    aspect-ratio: 1;
    border-radius: 4px;
    border: 1px solid rgba(0,0,0,0.1);
    cursor: pointer;
    padding: 0;
    transition: transform 0.15s;
  }

  .swatch-btn:hover {
    transform: scale(1.1);
  }

  .active-swatch {
    box-shadow: 0 0 0 2px #ffffff, 0 0 0 4px #008060;
  }

  .hex-color-preview {
    width: 24px;
    height: 24px;
    border-radius: 4px;
    border: 1px solid var(--line);
    flex-shrink: 0;
  }

  .color-input-hex {
    max-width: 120px;
    text-transform: uppercase;
  }

  .native-color-label {
    cursor: pointer;
    font-size: 16px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 6px;
    border: 1px solid var(--line);
    background: #f9fafb;
  }

  .native-color-label:hover {
    background: var(--surface);
  }

  /* Form layouts */
  .checkbox-label {
    display: flex;
    align-items: center;
    gap: 10px;
    cursor: pointer;
    font-size: 13px;
    color: #374151;
    user-select: none;
  }

  .checkbox-label input {
    width: 16px;
    height: 16px;
    cursor: pointer;
    accent-color: #008060;
  }

  .form-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .input-label {
    font-size: 12px;
    font-weight: 600;
    color: #4b5563;
  }

  .text-input {
    padding: 8px 12px;
    border: 1px solid var(--line);
    border-radius: 6px;
    font-size: 13px;
    outline: none;
    width: 100%;
  }

  .text-input:focus {
    border-color: #008060;
  }

  .textarea-input {
    resize: vertical;
    font-family: inherit;
  }

  .select-input {
    padding: 8px 12px;
    border: 1px solid var(--line);
    border-radius: 6px;
    font-size: 13px;
    background: #ffffff;
    outline: none;
    cursor: pointer;
  }

  /* Custom animated toast notification */
  .custom-toast {
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 100000;
    padding: 12px 24px;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 500;
    color: #ffffff;
    background: #10b981;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    animation: fade-in-toast-anim 0.3s ease;
  }

  /* ─── Deep Preview Layout styling matching user mockup ─── */
  .invoice-preview-container {
    position: relative;
    background: transparent;
    color: #111827;
    width: 100%;
    min-height: 100%;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    font-size: 12.5px;
    line-height: 1.4;
    text-align: left;
  }

  .invoice-header-banner {
    display: flex;
    flex-direction: column;
    margin-bottom: 20px;
    border-radius: 6px;
    transition: all 0.25s ease;
  }

  .header-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    width: 100%;
  }

  .header-left {
    display: flex;
    align-items: center;
    gap: 16px;
  }

  .logo-box-wrapper {
    width: 60px;
    height: 60px;
    border: 2px solid #e5e7eb;
    background: #fafafa;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 8px;
    overflow: hidden;
    flex-shrink: 0;
  }

  .invoice-logo-img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }

  .invoice-logo-placeholder {
    font-size: 11px;
    font-weight: 700;
    color: #9ca3af;
    letter-spacing: 0.05em;
  }

  .invoice-title {
    font-size: 24px;
    font-weight: 800;
    letter-spacing: 0.02em;
    margin: 0;
  }

  .header-right {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
  }

  .badge-row {
    display: flex;
    gap: 6px;
  }

  .dark-badge {
    background: #111827;
    color: #ffffff;
    font-size: 10px;
    font-weight: 700;
    padding: 3px 10px;
    border-radius: 4px;
    letter-spacing: 0.02em;
  }

  .outlined-total-box {
    border: 2px solid #111827;
    background: #ffffff;
    border-radius: 6px;
    padding: 6px 16px;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .grand-total-label {
    font-size: 8.5px;
    text-transform: uppercase;
    font-weight: 700;
    color: #6b7280;
    margin-bottom: 2px;
  }

  .grand-total-val {
    font-size: 16px;
    font-weight: 800;
    color: #111827;
  }

  .simple-stripe-line {
    height: 5px;
    width: 100%;
    margin-bottom: 20px;
    border-radius: 2px;
  }

  .addresses-section-row {
    display: grid;
    grid-template-columns: 1.1fr 1fr 1fr;
    gap: 20px;
    border-bottom: 1px solid #f3f4f6;
    padding-bottom: 24px;
    margin-bottom: 24px;
  }

  .address-col {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .store-name-title {
    font-size: 14.5px;
    font-weight: 800;
    color: #111827;
    margin: 0 0 8px 0;
  }

  .address-section-header {
    font-size: 11px;
    font-weight: 800;
    color: #111827;
    letter-spacing: 0.05em;
    margin: 0 0 8px 0;
    text-transform: uppercase;
  }

  .address-details-lines {
    font-size: 11px;
    color: #4b5563;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .address-details-lines p {
    margin: 0;
    line-height: 1.4;
  }

  .address-details-lines strong {
    color: #111827;
    font-weight: 600;
  }

  .gateway-badges-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin: 6px 0;
  }

  .gateway-pill {
    background: #111827;
    color: #ffffff;
    font-size: 9px;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 4px;
  }

  .card-digits-line {
    font-size: 10.5px;
    color: #4b5563;
    margin: 2px 0 0 0;
  }

  /* Items Table Layout */
  .items-table-wrapper {
    width: 100%;
    margin-bottom: 20px;
  }

  .invoice-items-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 11.5px;
  }

  .invoice-items-table th {
    padding: 10px 12px;
    font-weight: 700;
    font-size: 11px;
    text-transform: capitalize;
    color: #ffffff;
  }

  .invoice-items-table td {
    padding: 12px;
    border-bottom: 1px solid #f3f4f6;
    vertical-align: middle;
    color: #4b5563;
  }

  .item-info-cell {
    display: flex;
    gap: 12px;
    align-items: center;
    text-align: left;
  }

  .item-thumbnail-vector {
    width: 40px;
    height: 40px;
    border-radius: 8px;
    border: 1px solid #e5e7eb;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .item-description-lines {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .item-title-bold {
    font-weight: 700;
    color: #111827;
    font-size: 11.5px;
  }

  .item-meta-gray {
    font-size: 10px;
    color: #6b7280;
  }

  .tax-split-item {
    display: block;
    font-size: 10px;
    line-height: 1.3;
  }

  .item-total-qty-row {
    font-size: 11.5px;
    font-weight: 700;
    color: #4b5563;
    padding-top: 10px;
    padding-left: 310px;
    text-align: left;
  }

  .items-hidden-placeholder,
  .totals-hidden-placeholder {
    padding: 24px;
    background: #f9fafb;
    border: 1px dashed #e5e7eb;
    border-radius: 8px;
    color: #9ca3af;
    text-align: center;
    font-size: 12px;
    margin: 10px 0;
  }

  /* Notes & Totals columns layout */
  .notes-and-totals-container {
    display: grid;
    grid-template-columns: 1.2fr 1fr;
    gap: 30px;
    margin-top: 14px;
    margin-bottom: 24px;
    align-items: flex-start;
  }

  .notes-box-left {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11px;
    background: #fafafa;
    padding: 12px;
    border-radius: 6px;
    border-left: 3px solid #d1d5db;
  }

  .notes-box-header {
    font-weight: 700;
    color: #111827;
  }

  .notes-box-content {
    margin: 0;
    color: #4b5563;
  }

  .totals-box-right {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 11px;
    border: 1px solid #e5e7eb;
    border-radius: 6px;
    padding: 16px;
    background: #ffffff;
  }

  .totals-row {
    display: flex;
    justify-content: space-between;
    line-height: 1.4;
  }

  .total-label {
    color: #4b5563;
  }

  .total-val {
    color: #111827;
    font-weight: 600;
  }

  .tax-breakdown-row {
    border-bottom: 1px dashed #e5e7eb;
    padding-bottom: 4px;
    margin-bottom: 2px;
  }

  .indented-split {
    padding-left: 12px;
    font-size: 10px;
  }

  .totals-divider {
    border: none;
    border-top: 1px solid #d1d5db;
    margin: 6px 0;
  }

  .grand-total-row {
    font-size: 13.5px;
    font-weight: 800;
    color: #111827;
    margin-bottom: 6px;
  }

  .grand-total-row .total-label {
    color: #111827;
  }

  .sub-summary-row {
    font-size: 11px;
    border-top: 1px solid #f3f4f6;
    padding-top: 4px;
    margin-top: 2px;
  }

  .highlight-balance {
    background: #fef2f2;
    color: #991b1b;
    padding: 4px 8px;
    border-radius: 4px;
    margin-top: 4px;
  }

  .highlight-balance .total-val {
    color: #991b1b;
    font-weight: 700;
  }

  /* Footer Styling */
  .invoice-footer-section {
    display: flex;
    flex-direction: column;
    gap: 20px;
    align-items: center;
    margin-top: auto;
    border-top: 1px solid #f3f4f6;
    padding-top: 24px;
  }

  .custom-footer-text-block {
    font-size: 11px;
    color: #6b7280;
    text-align: center;
    font-style: italic;
    max-width: 80%;
  }

  .thank-you-footer-block {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
  }

  .thank-you-headline {
    font-size: 12.5px;
    font-weight: 600;
    color: #111827;
    margin: 0;
  }

  .qr-code-wrapper-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  }

  .shop-domain-footer {
    font-size: 10px;
    color: #6b7280;
  }

  .created-by-vify-bottom {
    font-size: 10px;
    color: #9ca3af;
    width: 100%;
    text-align: center;
    padding-top: 14px;
    font-weight: 500;
    letter-spacing: 0.05em;
  }

  @keyframes fade-in-toast-anim {
    from {
      opacity: 0;
      bottom: 12px;
    }
    to {
      opacity: 1;
      bottom: 24px;
    }
  }

  @keyframes fade-in-anim {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  .animate-fade {
    animation: fade-in-anim 0.2s ease-out;
  }
`;