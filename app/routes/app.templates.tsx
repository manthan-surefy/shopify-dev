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
    const templateId = form.get("templateId");
    try {
      const updated = await ShopSettings.findOneAndUpdate(
        { shop_domain: session.shop },
        { $set: { selected_template_id: templateId } },
        { upsert: true, new: true }
      );
      return { ok: true, intent, selectedTemplateId: String(templateId) };
    } catch (err: any) {
      console.error("Database update error:", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  if (intent === "save_template_customizations") {
    const templateId = form.get("templateId");
    const logoEnabled = form.get("logo_enabled") === "true";
    const logoUrl = form.get("logo_url") || "";
    const primaryColor = form.get("primary_color") || "#000000";
    const font = form.get("font") || "Inter";
    const showOrderInfo = form.get("show_order_info") === "true";
    const showPaymentInfo = form.get("show_payment_info") === "true";
    const showShippingInfo = form.get("show_shipping_info") === "true";
    const showCustomerInfo = form.get("show_customer_info") === "true";
    const showItemsInfo = form.get("show_items_info") === "true";
    const showOrderTotal = form.get("show_order_total") === "true";
    const footerText = form.get("footer_text") || "";
    const showSocial = form.get("show_social") === "true";

    try {
      let settings = await ShopSettings.findOne({ shop_domain: session.shop });
      if (!settings) {
        settings = new ShopSettings({ shop_domain: session.shop });
      }

      if (!settings.template_customizations) {
        settings.template_customizations = new Map();
      }

      settings.template_customizations.set(templateId, {
        logo_url: logoUrl,
        logo_enabled: logoEnabled,
        primary_color: primaryColor,
        font: font,
        show_order_info: showOrderInfo,
        show_payment_info: showPaymentInfo,
        show_shipping_info: showShippingInfo,
        show_customer_info: showCustomerInfo,
        show_items_info: showItemsInfo,
        show_order_total: showOrderTotal,
        footer_text: footerText,
        show_social: showSocial,
      });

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
  "Packing Slip": [],
  Refund: [],
  "Draft Orders": [],
  Quotation: [],
};

/** TemplatePreview outputs a fully detailed, styled HTML printed invoice sheet matching the user's detailed layout */
function TemplatePreview({ template, customizations, shop, lastOrder }: { template: Template; customizations?: CustomizationOptions; shop?: any; lastOrder?: any }) {
  const { id } = template;
  const accent = customizations?.primary_color || template.accent;
  const fontFamily = customizations?.font || "Inter, sans-serif";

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
    <div className={`invoice-preview-container ${id}`} style={{ fontFamily }}>
      {/* Header Block (Customized per template) */}
      <div className="invoice-header-banner" style={{
        background: id === "bold-banner" ? accent : id === "color-band" ? accent : "transparent",
        color: (id === "bold-banner" || id === "color-band") ? "#ffffff" : "#111827",
        borderTop: id === "full-breakdown" ? `6px solid ${accent}` : "none",
        padding: (id === "bold-banner" || id === "color-band") ? "24px 20px" : "10px 0 20px 0"
      }}>
        <div className="header-row">
          <div className="header-left">
            {logoEnabled && (
              <div className="logo-box-wrapper" style={{ borderColor: (id === "bold-banner" || id === "color-band") ? "rgba(255,255,255,0.4)" : "#e5e7eb" }}>
                {customizations?.logo_url ? (
                  <img src={customizations.logo_url} alt="Logo" className="invoice-logo-img" />
                ) : (
                  <div className="invoice-logo-placeholder" style={{ color: (id === "bold-banner" || id === "color-band") ? "#ffffff" : "#9ca3af" }}>LOGO</div>
                )}
              </div>
            )}
            <h1 className="invoice-title" style={{ color: (id === "bold-banner" || id === "color-band") ? "#ffffff" : "#111827" }}>INVOICE</h1>
          </div>
          
          <div className="header-right">
            {showOrderInfo && (
              <div className="badge-row">
                <span className="dark-badge">Invoice #{lastOrder?.order_number || "1007"}</span>
                <span className="dark-badge">
                  {lastOrder?.created_at 
                    ? new Date(lastOrder.created_at).toLocaleString("en-US", { hour12: false }).replace(',', '') 
                    : "2023-08-21 00:26:27"}
                </span>
              </div>
            )}
            {showOrderTotal && (
              <div className="outlined-total-box" style={{ borderColor: (id === "bold-banner" || id === "color-band") ? "#ffffff" : "#111827" }}>
                <span className="grand-total-label">Grand Total</span>
                <span className="grand-total-val">${lastOrder?.total_price ? parseFloat(lastOrder.total_price).toFixed(2) : "4,188.90"}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {id === "simple-stripe" && (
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
            {lastOrder?.shipping_address ? (
              <div className="address-details-lines">
                <p><strong>Name:</strong> {lastOrder.shipping_address.name || lastOrder.customer_name || "Russell Winfield"}</p>
                {lastOrder.shipping_address.company && <p><strong>Company:</strong> {lastOrder.shipping_address.company}</p>}
                <p><strong>Phone:</strong> {lastOrder.shipping_address.phone || lastOrder.billing_address?.phone || "(099) 555-666"}</p>
                <p><strong>Email:</strong> {lastOrder.customer_email || "russell.winfield@example.com"}</p>
                <p><strong>Address:</strong> {[lastOrder.shipping_address.address1, lastOrder.shipping_address.address2, lastOrder.shipping_address.city, lastOrder.shipping_address.province, lastOrder.shipping_address.zip, lastOrder.shipping_address.country].filter(Boolean).join(", ") || "105 Victoria St, Toronto, Vic Province, M5C1N7, Canada"}</p>
              </div>
            ) : (
              <div className="address-details-lines">
                <p><strong>Name:</strong> Russell Winfield</p>
                <p><strong>Company:</strong> Company Name</p>
                <p><strong>Phone:</strong> (099) 555-666</p>
                <p><strong>Email:</strong> russell.winfield@example.com</p>
                <p><strong>Address:</strong> 105 Victoria St, Toronto, Vic Province, M5C1N7, Canada</p>
              </div>
            )}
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
            {lastOrder?.billing_address ? (
              <div className="address-details-lines">
                <p><strong>Name:</strong> {lastOrder.billing_address.name || lastOrder.customer_name || "Russell Winfield"}</p>
                {lastOrder.billing_address.company && <p><strong>Company:</strong> {lastOrder.billing_address.company}</p>}
                <p><strong>Address:</strong> {[lastOrder.billing_address.address1, lastOrder.billing_address.address2, lastOrder.billing_address.city, lastOrder.billing_address.zip, lastOrder.billing_address.country].filter(Boolean).join(", ") || "105 Victoria St, Toronto, M5C1N7, Canada"}</p>
                <div className="gateway-badges-row">
                  <span className="gateway-pill">{lastOrder.financial_status || "Paid"}</span>
                  {lastOrder.gateway && <span className="gateway-pill">{lastOrder.gateway}</span>}
                </div>
              </div>
            ) : (
              <div className="address-details-lines">
                <p><strong>Name:</strong> Russell Winfield</p>
                <p><strong>Company:</strong> Company Name</p>
                <p><strong>Address:</strong> 105 Victoria St, Toronto, M5C1N7, Canada</p>
                <div className="gateway-badges-row">
                  <span className="gateway-pill">Manual</span>
                  <span className="gateway-pill">authorize_net</span>
                  <span className="gateway-pill">Cash on Delivery (COD)</span>
                </div>
                <p className="card-digits-line">Visa: **** **** **** 4242</p>
              </div>
            )}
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
              <tr style={{ background: id === "color-band" ? accent : "#1f2430", color: "#ffffff" }}>
                <th style={{ textAlign: "left", width: "40%" }}>Items</th>
                <th>Qty</th>
                <th>Price</th>
                <th>Discount</th>
                <th>Tax</th>
                <th>Tax Amount</th>
                <th>Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {lastOrder?.line_items && lastOrder.line_items.length > 0 ? (
                lastOrder.line_items.map((item: any, idx: number) => {
                  const price = parseFloat(item.price || "0");
                  const qty = parseInt(item.quantity || "1");
                  const discount = parseFloat(item.total_discount || "0");
                  const taxVal = item.tax_lines && item.tax_lines.length > 0
                    ? item.tax_lines.reduce((acc: number, t: any) => acc + parseFloat(t.price || "0"), 0)
                    : 0;
                  const subtotal = (price * qty) - discount + taxVal;

                  return (
                    <tr key={item.id || idx}>
                      <td className="item-info-cell">
                        <div className="item-thumbnail-vector">
                          <svg viewBox="0 0 40 40" width="36" height="36" style={{ background: accent + "20" }}>
                            <rect x="18" y="4" width="4" height="32" rx="2" fill={accent} transform={`rotate(${15 + idx * 15} 20 20)`} />
                            <line x1="12" y1="12" x2="28" y2="28" stroke="#ffffff" strokeWidth="2" />
                          </svg>
                        </div>
                        <div className="item-description-lines">
                          <span className="item-title-bold">{item.title}</span>
                          {item.sku && <span className="item-meta-gray">SKU: {item.sku}</span>}
                          {item.variant_title && <span className="item-meta-gray">Variant: {item.variant_title}</span>}
                        </div>
                      </td>
                      <td style={{ textAlign: "center" }}>{qty}</td>
                      <td>${price.toFixed(2)}</td>
                      <td>${discount.toFixed(2)}</td>
                      <td>
                        {item.tax_lines && item.tax_lines.length > 0 ? (
                          item.tax_lines.map((t: any, tid: number) => (
                            <span key={tid} className="tax-split-item">{t.title}: {(parseFloat(t.rate) * 100).toFixed(0)}%</span>
                          ))
                        ) : (
                          <span className="tax-split-item">0%</span>
                        )}
                      </td>
                      <td>${taxVal.toFixed(2)}</td>
                      <td style={{ fontWeight: 600, color: "#111827" }}>${subtotal.toFixed(2)}</td>
                    </tr>
                  );
                })
              ) : (
                <>
                  {/* Fallback to standard mock items from the screenshot */}
                  <tr>
                    <td className="item-info-cell">
                      <div className="item-thumbnail-vector">
                        <svg viewBox="0 0 40 40" width="36" height="36" style={{ background: accent + "20" }}>
                          <rect x="18" y="4" width="4" height="32" rx="2" fill={accent} transform="rotate(15 20 20)" />
                          <line x1="12" y1="12" x2="28" y2="28" stroke="#ffffff" strokeWidth="2" />
                        </svg>
                      </div>
                      <div className="item-description-lines">
                        <span className="item-title-bold">The Complete Snowboard</span>
                        <span className="item-meta-gray">SKU: snowboard_1</span>
                        <span className="item-meta-gray">Variant: Powder</span>
                        <span className="item-meta-gray">Type: Snowboards</span>
                      </div>
                    </td>
                    <td style={{ textAlign: "center" }}>1</td>
                    <td>$690.00</td>
                    <td>$10.00</td>
                    <td>
                      <span className="tax-split-item">VAT: 10%</span>
                      <span className="tax-split-item">VAT: 5%</span>
                    </td>
                      <td>$58.65</td>
                    <td style={{ fontWeight: 600, color: "#111827" }}>$748.65</td>
                  </tr>

                  <tr>
                    <td className="item-info-cell">
                      <div className="item-thumbnail-vector">
                        <svg viewBox="0 0 40 40" width="36" height="36" style={{ background: accent + "20" }}>
                          <rect x="18" y="4" width="4" height="32" rx="2" fill={accent} transform="rotate(30 20 20)" />
                          <line x1="8" y1="18" x2="32" y2="18" stroke="#ffffff" strokeWidth="2" />
                        </svg>
                      </div>
                      <div className="item-description-lines">
                        <span className="item-title-bold">The Complete Snowboard</span>
                        <span className="item-meta-gray">SKU: snowboard_2</span>
                        <span className="item-meta-gray">Variant: Electric</span>
                        <span className="item-meta-gray">Type: Snowboards</span>
                      </div>
                    </td>
                    <td style={{ textAlign: "center" }}>2</td>
                    <td>$700.00</td>
                    <td>$0.00</td>
                    <td>
                      <span className="tax-split-item">VAT: 10%</span>
                    </td>
                    <td>$119.00</td>
                    <td style={{ fontWeight: 600, color: "#111827" }}>$1,519.00</td>
                  </tr>

                  <tr>
                    <td className="item-info-cell">
                      <div className="item-thumbnail-vector">
                        <svg viewBox="0 0 40 40" width="36" height="36" style={{ background: accent + "20" }}>
                          <rect x="18" y="4" width="4" height="32" rx="2" fill={accent} transform="rotate(45 20 20)" />
                        </svg>
                      </div>
                      <div className="item-description-lines">
                        <span className="item-title-bold">The Hidden Snowboard</span>
                        <span className="item-meta-gray">SKU: snowboard_3</span>
                        <span className="item-meta-gray">Type: Snowboards</span>
                      </div>
                    </td>
                    <td style={{ textAlign: "center" }}>3</td>
                    <td>$750.00</td>
                    <td>$0.00</td>
                    <td>
                      <span className="tax-split-item">VAT: 10%</span>
                    </td>
                    <td>$191.25</td>
                    <td style={{ fontWeight: 600, color: "#111827" }}>$2,441.25</td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
          <div className="item-total-qty-row">
            {lastOrder?.line_items && lastOrder.line_items.length > 0 
              ? lastOrder.line_items.reduce((acc: number, item: any) => acc + parseInt(item.quantity || "1"), 0)
              : 6
            }
          </div>
        </div>
      ) : (
        <div className="items-hidden-placeholder">Line items breakdown is hidden.</div>
      )}

      {/* Notes & Totals Layout Grid */}
      <div className="notes-and-totals-container">
        {/* Left Notes info */}
        <div className="notes-box-left">
          <span className="notes-box-header">Notes:</span>
          <p className="notes-box-content">{lastOrder?.note || "The order note example"}</p>
        </div>

        {/* Right Totals Box */}
        {showOrderTotal ? (
          <div className="totals-box-right">
            {lastOrder ? (
              <>
                <div className="totals-row">
                  <span className="total-label">Subtotal</span>
                  <span className="total-val">${parseFloat(lastOrder.subtotal_price || "0").toFixed(2)}</span>
                </div>
                {parseFloat(lastOrder.total_discounts || "0") > 0 && (
                  <div className="totals-row">
                    <span className="total-label">Discount</span>
                    <span className="total-val">-$${parseFloat(lastOrder.total_discounts).toFixed(2)}</span>
                  </div>
                )}
                <div className="totals-row">
                  <span className="total-label">Shipping</span>
                  <span className="total-val">${parseFloat(lastOrder.total_shipping || "0").toFixed(2)}</span>
                </div>
                <div className="totals-row tax-breakdown-row">
                  <span className="total-label">Tax</span>
                  <span className="total-val">${parseFloat(lastOrder.total_tax || "0").toFixed(2)}</span>
                </div>
                
                <hr className="totals-divider" />
                
                <div className="totals-row grand-total-row">
                  <span className="total-label">Grand total</span>
                  <span className="total-val">${parseFloat(lastOrder.total_price || "0").toFixed(2)}</span>
                </div>

                <div className="totals-row sub-summary-row">
                  <span className="total-label">Paid by customer</span>
                  <span className="total-val">${lastOrder.financial_status === "paid" ? parseFloat(lastOrder.total_price || "0").toFixed(2) : "0.00"}</span>
                </div>
                <div className="totals-row sub-summary-row highlight-balance">
                  <span className="total-label">Balance</span>
                  <span className="total-val">
                    ${lastOrder.financial_status === "paid" ? "0.00" : parseFloat(lastOrder.total_price || "0").toFixed(2)}
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="totals-row">
                  <span className="total-label">Subtotal</span>
                  <span className="total-val">$4,350.00</span>
                </div>
                <div className="totals-row">
                  <span className="total-label">Discount</span>
                  <span className="total-val">-$661.00</span>
                </div>
                <div className="totals-row">
                  <span className="total-label">Shipping</span>
                  <span className="total-val">$30.00</span>
                </div>
                <div className="totals-row tax-breakdown-row">
                  <span className="total-label">Tax</span>
                  <span className="total-val">$157.50</span>
                </div>
                <div className="totals-row indented-split">
                  <span className="total-label">VAT: 10%</span>
                  <span className="total-val">$105.00</span>
                </div>
                <div className="totals-row indented-split">
                  <span className="total-label">VAT: 5%</span>
                  <span className="total-val">$52.50</span>
                </div>
                
                <hr className="totals-divider" />
                
                <div className="totals-row grand-total-row">
                  <span className="total-label">Grand total</span>
                  <span className="total-val">$4,188.90</span>
                </div>

                <div className="totals-row sub-summary-row">
                  <span className="total-label">Paid by customer</span>
                  <span className="total-val">$1,807.00</span>
                </div>
                <div className="totals-row sub-summary-row">
                  <span className="total-label">Refunded</span>
                  <span className="total-val">-$1,807.00</span>
                </div>
                <div className="totals-row sub-summary-row">
                  <span className="total-label">Net payment</span>
                  <span className="total-val">$1,807.00</span>
                </div>
                <div className="totals-row sub-summary-row highlight-balance">
                  <span className="total-label">Balance</span>
                  <span className="total-val">$2,280.90</span>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="totals-hidden-placeholder">Totals information is hidden.</div>
        )}
      </div>

      {/* Footer row */}
      <footer className="invoice-footer-section">
        {footerText && (
          <div className="custom-footer-text-block">
            {footerText}
          </div>
        )}

        <div className="thank-you-footer-block">
          <p className="thank-you-headline">Thank you for your purchase!</p>
          {showSocial && (
            <div className="qr-code-wrapper-box">
              {/* Mock QR Code vector */}
              <svg viewBox="0 0 100 100" width="56" height="56" style={{ background: "#ffffff", padding: "2px" }}>
                <rect x="0" y="0" width="25" height="25" fill="#111827" />
                <rect x="4" y="4" width="17" height="17" fill="#ffffff" />
                <rect x="8" y="8" width="9" height="9" fill="#111827" />
                
                <rect x="75" y="0" width="25" height="25" fill="#111827" />
                <rect x="79" y="4" width="17" height="17" fill="#ffffff" />
                <rect x="83" y="8" width="9" height="9" fill="#111827" />
                
                <rect x="0" y="75" width="25" height="25" fill="#111827" />
                <rect x="4" y="79" width="17" height="17" fill="#ffffff" />
                <rect x="8" y="83" width="9" height="9" fill="#111827" />

                <rect x="35" y="10" width="12" height="15" fill="#111827" />
                <rect x="55" y="5" width="8" height="22" fill="#111827" />
                <rect x="30" y="45" width="40" height="10" fill="#111827" />
                <rect x="45" y="60" width="15" height="25" fill="#111827" />
                <rect x="70" y="45" width="15" height="40" fill="#111827" />
              </svg>
              <span className="shop-domain-footer">{shop?.shop_domain || "bhavindev.myshopify.com"}</span>
            </div>
          )}
        </div>

        <div className="created-by-vify-bottom" style={{ borderBottom: id === "full-breakdown" ? `6px solid ${accent}` : "none", borderTop: id === "full-breakdown" ? `1px solid ${accent}` : "none" }}>
          Created by VIFY
        </div>
      </footer>
    </div>
  );
}

export default function Templates() {
  const { selectedTemplateId, templateCustomizations, shop, lastOrder } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const [activeTab, setActiveTab] = useState<DocType>("Invoice");
  const [selectedId, setSelectedId] = useState<string>(selectedTemplateId || "bold-banner");
  const [bannerOpen, setBannerOpen] = useState(true);

  // Template customizations state (synced with loaded settings)
  const [customizationsMap, setCustomizationsMap] = useState<Record<string, CustomizationOptions>>(templateCustomizations || {});

  // Edit Popup States
  const [editingTemplate, setEditingTemplate] = useState<Template | null>(null);
  const [localCustomizations, setLocalCustomizations] = useState<CustomizationOptions>({});
  const [expandedSection, setExpandedSection] = useState<string | null>("Color");

  // Custom Toast State
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (fetcher.data && fetcher.state === "idle") {
      if (fetcher.data.ok) {
        if (fetcher.data.intent === "apply_template" && fetcher.data.selectedTemplateId) {
          setSelectedId(fetcher.data.selectedTemplateId);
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
    setLocalCustomizations({
      logo_enabled: existing.logo_enabled !== false,
      logo_url: existing.logo_url || "",
      primary_color: existing.primary_color || template.accent,
      font: existing.font || "Inter",
      show_order_info: existing.show_order_info !== false,
      show_payment_info: existing.show_payment_info !== false,
      show_shipping_info: existing.show_shipping_info !== false,
      show_customer_info: existing.show_customer_info !== false,
      show_items_info: existing.show_items_info !== false,
      show_order_total: existing.show_order_total !== false,
      footer_text: existing.footer_text || "",
      show_social: existing.show_social !== false,
    });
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

        {bannerOpen && (
          <section className="support-banner">
            <button
              className="banner-close"
              aria-label="Dismiss"
              onClick={() => setBannerOpen(false)}
            >
              ×
            </button>
            <div className="banner-text">
              <h2>24/7 live chat support</h2>
              <p>
                If you run into any trouble setting up or using the app, reach out any
                time — we're here to help with guidance or customizing your template as
                quickly as possible.
              </p>
              <button className="btn btn-secondary">Chat now</button>
            </div>
            <div className="banner-illustration">
              <ChatBubbleIcon />
            </div>
          </section>
        )}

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
              const isSelected = template.id === selectedId;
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
                    <div className="scaled-invoice-wrapper">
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
                        <div className="form-group">
                          <label className="input-label">Logo Image URL</label>
                          <input 
                            type="text" 
                            className="text-input" 
                            value={localCustomizations.logo_url || ""} 
                            onChange={(e) => handleCustomizationChange("logo_url", e.target.value)} 
                            placeholder="e.g. https://domain.com/logo.png"
                          />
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
                        {/* Red gradient picker mockup */}
                        <div className="picker-card-visual">
                          <div className="gradient-palette">
                            <div className="picker-point" style={{ background: localCustomizations.primary_color || editingTemplate.accent }}></div>
                          </div>
                          <div className="hue-bar"></div>
                        </div>

                        {/* Presets Grid */}
                        <div className="preset-swatches">
                          {swatchColors.map((color) => (
                            <button 
                              key={color} 
                              className={`swatch-btn ${localCustomizations.primary_color === color ? "active-swatch" : ""}`}
                              style={{ background: color }}
                              onClick={() => handleCustomizationChange("primary_color", color)}
                              title={color}
                            />
                          ))}
                        </div>

                        {/* Hex text input */}
                        <div className="form-group" style={{ marginTop: "12px" }}>
                          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                            <div className="hex-color-preview" style={{ background: localCustomizations.primary_color || editingTemplate.accent }} />
                            <input 
                              type="text" 
                              className="text-input color-input-hex" 
                              value={localCustomizations.primary_color || ""} 
                              onChange={(e) => handleCustomizationChange("primary_color", e.target.value)} 
                            />
                            <label className="native-color-label" title="Choose color">
                              🎨
                              <input 
                                type="color" 
                                value={localCustomizations.primary_color || editingTemplate.accent} 
                                onChange={(e) => handleCustomizationChange("primary_color", e.target.value)}
                                style={{ display: "none" }}
                              />
                            </label>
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
                          value={localCustomizations.font || "Inter"}
                          onChange={(e) => handleCustomizationChange("font", e.target.value)}
                        >
                          <option value="Inter, sans-serif">Inter (Modern Sans)</option>
                          <option value="'Roboto', sans-serif">Roboto (Clean Sans)</option>
                          <option value="'Playfair Display', serif">Playfair (Elegant Serif)</option>
                          <option value="'Courier New', monospace">Courier (Technical Monospace)</option>
                          <option value="system-ui, sans-serif">System UI</option>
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
                    <div className="accordion-content animate-fade">
                      <label className="checkbox-label">
                        <input 
                          type="checkbox" 
                          checked={localCustomizations.show_order_info !== false} 
                          onChange={(e) => handleCustomizationChange("show_order_info", e.target.checked)} 
                        />
                        <span>Show order details and dates</span>
                      </label>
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
                    <div className="accordion-content animate-fade">
                      <label className="checkbox-label">
                        <input 
                          type="checkbox" 
                          checked={localCustomizations.show_payment_info !== false} 
                          onChange={(e) => handleCustomizationChange("show_payment_info", e.target.checked)} 
                        />
                        <span>Show payment method & invoice status</span>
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
                    <div className="accordion-content animate-fade">
                      <label className="checkbox-label">
                        <input 
                          type="checkbox" 
                          checked={localCustomizations.show_shipping_info !== false} 
                          onChange={(e) => handleCustomizationChange("show_shipping_info", e.target.checked)} 
                        />
                        <span>Show shipping addresses</span>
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
                    <div className="accordion-content animate-fade">
                      <label className="checkbox-label">
                        <input 
                          type="checkbox" 
                          checked={localCustomizations.show_customer_info !== false} 
                          onChange={(e) => handleCustomizationChange("show_customer_info", e.target.checked)} 
                        />
                        <span>Show billing coordinates</span>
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
                    <div className="accordion-content animate-fade">
                      <label className="checkbox-label">
                        <input 
                          type="checkbox" 
                          checked={localCustomizations.show_items_info !== false} 
                          onChange={(e) => handleCustomizationChange("show_items_info", e.target.checked)} 
                        />
                        <span>Show line items details</span>
                      </label>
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
                    <div className="accordion-content animate-fade">
                      <label className="checkbox-label">
                        <input 
                          type="checkbox" 
                          checked={localCustomizations.show_order_total !== false} 
                          onChange={(e) => handleCustomizationChange("show_order_total", e.target.checked)} 
                        />
                        <span>Show total amounts and taxes</span>
                      </label>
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
                    <div className="accordion-content animate-fade">
                      <div className="form-group">
                        <label className="input-label">Custom Footer Text</label>
                        <textarea 
                          className="text-input textarea-input"
                          rows={3}
                          value={localCustomizations.footer_text || ""}
                          onChange={(e) => handleCustomizationChange("footer_text", e.target.value)}
                          placeholder="e.g. Thank you for your purchase!"
                        />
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
                    <div className="accordion-content animate-fade">
                      <label className="checkbox-label">
                        <input 
                          type="checkbox" 
                          checked={localCustomizations.show_social !== false} 
                          onChange={(e) => handleCustomizationChange("show_social", e.target.checked)} 
                        />
                        <span>Show social media links row</span>
                      </label>
                    </div>
                  )}
                </div>
              </div>

              {/* Right Side: Center Deep Live Preview */}
              <div className="editor-preview-canvas">
                <div className="editor-preview-paper-card">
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
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
);
const ColorOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 14.7255 3.09032 17.1962 4.85857 19C5.00499 19.1464 5.09346 19.3492 5.09346 19.5563V20.5C5.09346 21.3284 5.76503 22 6.59346 22H12Z"/><circle cx="7.5" cy="10.5" r="1.5"/><circle cx="11.5" cy="7.5" r="1.5"/><circle cx="16.5" cy="9.5" r="1.5"/><circle cx="15.5" cy="14.5" r="1.5"/></svg>
);
const FontOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/></svg>
);
const OrderOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
);
const PaymentOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
);
const ShippingOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>
);
const CustomerOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
);
const ItemsOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
);
const TotalsOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
);
const ExtraOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>
);
const SocialOptionIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 1 1-7.6-14h.9a6.3 6.3 0 0 1 5.3 5.3 3.1 3.1 0 0 1 2.3 2.9v1z"/></svg>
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
    animation: fade-in-anim 0.2s ease-out;
  }

  .editor-card {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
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
  }

  /* Left column customization accordion scrollable */
  .editor-controls-sidebar {
    width: 360px;
    background: #ffffff;
    border-right: 1px solid var(--line);
    padding: 20px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    flex-shrink: 0;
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
    background: linear-gradient(to bottom, transparent, #000), linear-gradient(to right, #fff, red);
    background-blend-mode: multiply;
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
    top: 15px;
    right: 15px;
  }

  .hue-bar {
    width: 16px;
    border-radius: 8px;
    background: linear-gradient(to bottom, red 0%, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, red 100%);
    border: 1px solid var(--line);
    position: relative;
  }

  .hue-bar::after {
    content: "";
    position: absolute;
    left: -2px;
    right: -2px;
    top: 15px;
    height: 6px;
    background: #ffffff;
    border: 1px solid #9ca3af;
    border-radius: 3px;
    box-shadow: 0 1px 3px rgba(0,0,0,0.2);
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
    background: #ffffff;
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