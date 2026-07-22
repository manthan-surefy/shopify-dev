import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import { connectMongo } from "../lib/mongodb.server";
import { Order, Shop, ShopSettings, Invoice } from "../lib/models.server";

export const meta: MetaFunction<typeof loader> = ({ data }) => {
  if (!data || !data.order) {
    return [{ title: "Order Details" }];
  }
  return [{ title: `Order ${data.order.order_name || ""} Details` }];
};

export const loader = async ({ params }: LoaderFunctionArgs) => {
  const { id } = params;
  if (!id) throw new Response("Order ID required", { status: 400 });

  await connectMongo();

  // Flexible search: search by mongo _id, shopify_order_id, or order_name
  const isMongoId = /^[0-9a-fA-F]{24}$/.test(id);
  const searchConditions: any[] = [
    { shopify_order_id: id },
    { order_name: id },
    { order_name: `#${id.replace(/^#/, "")}` },
  ];
  if (isMongoId) {
    searchConditions.unshift({ _id: id });
  }

  const order = await Order.findOne({ $or: searchConditions }).lean<any>();
  if (!order) {
    throw new Response("Order details not found.", { status: 404 });
  }

  const [shop, settings, invoice] = await Promise.all([
    Shop.findOne({ shop_domain: order.shop_domain }).lean<any>(),
    ShopSettings.findOne({ shop_domain: order.shop_domain }).lean<any>(),
    Invoice.findOne({
      shop_domain: order.shop_domain,
      shopify_order_id: order.shopify_order_id,
      is_credit_note: false,
    }).lean<any>(),
  ]);

  const appUrl = (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "");

  return {
    order: JSON.parse(JSON.stringify(order)),
    shop: JSON.parse(JSON.stringify(shop || {})),
    settings: JSON.parse(JSON.stringify(settings || {})),
    downloadToken: invoice?.download_token || null,
    invoiceNumber: invoice?.invoice_number || null,
    appUrl,
  };
};

export default function PublicOrderDetailsPage() {
  const { order, shop, downloadToken, invoiceNumber, appUrl } = useLoaderData<typeof loader>();

  const currency = order.currency || shop.currency || "USD";
  const currencySymbol = currency === "EUR" ? "€" : currency === "GBP" ? "£" : currency === "USD" ? "$" : `${currency} `;

  const formatDate = (dateStr: string) => {
    if (!dateStr) return "N/A";
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? dateStr : d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
  };

  const statusBadgeColor = (status: string) => {
    const s = (status || "").toLowerCase();
    if (s === "paid" || s === "fulfilled") return { bg: "#dcfce7", color: "#15803d" };
    if (s === "pending" || s === "unfulfilled") return { bg: "#fef9c3", color: "#a16207" };
    if (s === "refunded" || s === "cancelled") return { bg: "#fee2e2", color: "#b91c1c" };
    return { bg: "#f3f4f6", color: "#4b5563" };
  };

  const finStyle = statusBadgeColor(order.financial_status);
  const fulStyle = statusBadgeColor(order.fulfillment_status);

  return (
    <div className="order-details-container">
      <style dangerouslySetInnerHTML={{ __html: styles }} />

      <div className="order-card">
        {/* Header Section */}
        <header className="order-header">
          <div className="header-brand">
            {shop.logo_url ? (
              <img src={shop.logo_url} alt={shop.store_name || shop.shop_domain} className="brand-logo" />
            ) : (
              <div className="brand-avatar">{(shop.store_name || shop.shop_domain || "S").charAt(0).toUpperCase()}</div>
            )}
            <div>
              <h1 className="store-name">{shop.store_name || shop.legal_name || shop.shop_domain}</h1>
              <p className="store-sub">{shop.address1 ? `${shop.address1}, ${shop.city || ""}` : shop.shop_domain}</p>
            </div>
          </div>

          <div className="header-meta">
            <span className="order-title">Order {order.order_name || `#${order.order_number}`}</span>
            <span className="order-date">Placed on {formatDate(order.created_at)}</span>
            {invoiceNumber && <span className="invoice-num">Invoice #: {invoiceNumber}</span>}
          </div>
        </header>

        {/* Status Badges */}
        <div className="status-row">
          <div className="badge-item">
            <span className="badge-label">Payment Status</span>
            <span className="status-badge" style={{ backgroundColor: finStyle.bg, color: finStyle.color }}>
              {order.financial_status || "Pending"}
            </span>
          </div>

          <div className="badge-item">
            <span className="badge-label">Fulfillment Status</span>
            <span className="status-badge" style={{ backgroundColor: fulStyle.bg, color: fulStyle.color }}>
              {order.fulfillment_status || "Unfulfilled"}
            </span>
          </div>

          {downloadToken && (
            <div className="badge-item download-badge">
              <a
                href={`${appUrl}/download/invoice/${downloadToken}?download=true`}
                target="_blank"
                rel="noreferrer"
                className="download-btn"
              >
                <svg className="icon" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                Download Invoice PDF
              </a>
            </div>
          )}
        </div>

        {/* Items Table */}
        <section className="section">
          <h2 className="section-title">Order Items</h2>
          <div className="table-wrapper">
            <table className="items-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU</th>
                  <th style={{ textAlign: "center" }}>Qty</th>
                  <th style={{ textAlign: "right" }}>Price</th>
                  <th style={{ textAlign: "right" }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {(order.line_items || []).map((item: any, idx: number) => {
                  const unitPrice = parseFloat(item.price || "0").toFixed(2);
                  const total = (parseFloat(item.price || "0") * (item.quantity || 1)).toFixed(2);
                  return (
                    <tr key={item.id || idx}>
                      <td>
                        <div className="item-name">{item.title}</div>
                        {item.variant_title && item.variant_title !== "Default Title" && (
                          <div className="item-variant">{item.variant_title}</div>
                        )}
                      </td>
                      <td className="item-sku">{item.sku || "—"}</td>
                      <td style={{ textAlign: "center" }}>{item.quantity}</td>
                      <td style={{ textAlign: "right" }}>{currencySymbol}{unitPrice}</td>
                      <td style={{ textAlign: "right" }}>{currencySymbol}{total}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Addresses & Totals Grid */}
        <div className="details-grid">
          {/* Customer Addresses */}
          <div className="address-col">
            {order.shipping_address && (
              <div className="address-box">
                <h3 className="box-title">Shipping Address</h3>
                <p className="address-name">{order.shipping_address.name || order.customer_name}</p>
                <p>{order.shipping_address.address1}</p>
                {order.shipping_address.address2 && <p>{order.shipping_address.address2}</p>}
                <p>{order.shipping_address.city}, {order.shipping_address.province} {order.shipping_address.zip}</p>
                <p>{order.shipping_address.country}</p>
              </div>
            )}

            {order.billing_address && (
              <div className="address-box" style={{ marginTop: "16px" }}>
                <h3 className="box-title">Billing Address</h3>
                <p className="address-name">{order.billing_address.name || order.customer_name}</p>
                <p>{order.billing_address.address1}</p>
                {order.billing_address.address2 && <p>{order.billing_address.address2}</p>}
                <p>{order.billing_address.city}, {order.billing_address.province} {order.billing_address.zip}</p>
                <p>{order.billing_address.country}</p>
              </div>
            )}
          </div>

          {/* Order Summary Totals */}
          <div className="totals-col">
            <div className="totals-box">
              <h3 className="box-title">Order Summary</h3>

              <div className="summary-row">
                <span>Subtotal</span>
                <span>{currencySymbol}{parseFloat(order.subtotal_price || "0").toFixed(2)}</span>
              </div>

              {parseFloat(order.total_discounts || "0") > 0 && (
                <div className="summary-row discount">
                  <span>Discounts</span>
                  <span>-{currencySymbol}{parseFloat(order.total_discounts || "0").toFixed(2)}</span>
                </div>
              )}

              {parseFloat(order.total_shipping || "0") > 0 && (
                <div className="summary-row">
                  <span>Shipping</span>
                  <span>{currencySymbol}{parseFloat(order.total_shipping || "0").toFixed(2)}</span>
                </div>
              )}

              {parseFloat(order.total_tax || "0") > 0 && (
                <div className="summary-row">
                  <span>Tax</span>
                  <span>{currencySymbol}{parseFloat(order.total_tax || "0").toFixed(2)}</span>
                </div>
              )}

              <div className="summary-row total-row">
                <span>Total</span>
                <span>{currencySymbol}{parseFloat(order.total_price || "0").toFixed(2)}</span>
              </div>
            </div>
          </div>
        </div>

        <footer className="order-footer">
          <p>Thank you for shopping with {shop.store_name || shop.shop_domain}!</p>
        </footer>
      </div>
    </div>
  );
}

const styles = `
  body {
    background-color: #f4f6f8;
    margin: 0;
    padding: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: #1a1a1a;
  }
  .order-details-container {
    min-height: 100vh;
    padding: 32px 16px;
    box-sizing: border-box;
    display: flex;
    justify-content: center;
  }
  .order-card {
    background: #ffffff;
    border-radius: 12px;
    box-shadow: 0 4px 20px rgba(0, 0, 0, 0.06);
    max-width: 800px;
    width: 100%;
    padding: 32px;
    box-sizing: border-box;
  }
  .order-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 1px solid #e5e7eb;
    padding-bottom: 24px;
    gap: 16px;
    flex-wrap: wrap;
  }
  .header-brand {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .brand-logo {
    max-height: 48px;
    max-width: 140px;
    object-fit: contain;
  }
  .brand-avatar {
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: #111827;
    color: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 700;
    font-size: 20px;
  }
  .store-name {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    color: #111827;
  }
  .store-sub {
    margin: 4px 0 0 0;
    font-size: 13px;
    color: #6b7280;
  }
  .header-meta {
    text-align: right;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .order-title {
    font-size: 22px;
    font-weight: 800;
    color: #111827;
  }
  .order-date {
    font-size: 13px;
    color: #6b7280;
  }
  .invoice-num {
    font-size: 13px;
    font-weight: 600;
    color: #3b82f6;
  }
  .status-row {
    display: flex;
    align-items: center;
    gap: 24px;
    margin-top: 24px;
    padding: 16px;
    background: #f9fafb;
    border-radius: 8px;
    flex-wrap: wrap;
  }
  .badge-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .download-badge {
    margin-left: auto;
  }
  .badge-label {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #6b7280;
    font-weight: 600;
  }
  .status-badge {
    display: inline-block;
    padding: 4px 10px;
    border-radius: 9999px;
    font-size: 13px;
    font-weight: 600;
    text-transform: capitalize;
  }
  .download-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    background: #008060;
    color: #ffffff;
    padding: 8px 16px;
    border-radius: 6px;
    font-size: 14px;
    font-weight: 600;
    text-decoration: none;
    transition: background 0.2s;
  }
  .download-btn:hover {
    background: #006e52;
  }
  .download-btn .icon {
    width: 18px;
    height: 18px;
  }
  .section {
    margin-top: 32px;
  }
  .section-title {
    font-size: 16px;
    font-weight: 700;
    margin-bottom: 12px;
    color: #111827;
  }
  .table-wrapper {
    overflow-x: auto;
  }
  .items-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 14px;
  }
  .items-table th {
    text-align: left;
    padding: 12px;
    background: #f3f4f6;
    color: #4b5563;
    font-weight: 600;
    border-bottom: 1px solid #e5e7eb;
  }
  .items-table td {
    padding: 12px;
    border-bottom: 1px solid #e5e7eb;
  }
  .item-name {
    font-weight: 600;
    color: #111827;
  }
  .item-variant {
    font-size: 12px;
    color: #6b7280;
  }
  .item-sku {
    font-family: monospace;
    color: #6b7280;
    font-size: 13px;
  }
  .details-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 24px;
    margin-top: 32px;
  }
  @media (max-width: 640px) {
    .details-grid {
      grid-template-columns: 1fr;
    }
    .header-meta {
      text-align: left;
    }
    .download-badge {
      margin-left: 0;
      width: 100%;
    }
    .download-btn {
      width: 100%;
      justify-content: center;
    }
  }
  .address-box, .totals-box {
    background: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 8px;
    padding: 20px;
  }
  .box-title {
    margin: 0 0 12px 0;
    font-size: 14px;
    font-weight: 700;
    color: #111827;
    text-transform: uppercase;
    letter-spacing: 0.5px;
  }
  .address-name {
    font-weight: 600;
    margin-bottom: 4px;
  }
  .address-box p {
    margin: 2px 0;
    font-size: 14px;
    color: #4b5563;
  }
  .summary-row {
    display: flex;
    justify-content: space-between;
    padding: 8px 0;
    font-size: 14px;
    color: #4b5563;
  }
  .summary-row.discount {
    color: #16a34a;
  }
  .total-row {
    border-top: 2px solid #e5e7eb;
    padding-top: 12px;
    margin-top: 8px;
    font-size: 18px;
    font-weight: 800;
    color: #111827;
  }
  .order-footer {
    margin-top: 40px;
    padding-top: 20px;
    border-top: 1px solid #e5e7eb;
    text-align: center;
    font-size: 13px;
    color: #6b7280;
  }
`;
