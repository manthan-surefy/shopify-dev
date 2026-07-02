import type { LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useFetcher, Form, redirect } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Order, Shop, Invoice } from "../lib/models.server";
import { generateInvoiceForOrder, sendInvoiceEmailForInvoice } from "../lib/generate-invoice.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  const url = new URL(request.url);
  const page = parseInt(url.searchParams.get("page") || "1", 10);
  const limit = 20;
  const status = url.searchParams.get("status") || "";
  const search = url.searchParams.get("q") || "";

  const filter: any = { shop_domain: session.shop };
  if (status) filter.invoice_status = status;
  if (search) {
    filter.$or = [
      { order_name: { $regex: search, $options: "i" } },
      { customer_name: { $regex: search, $options: "i" } },
      { customer_email: { $regex: search, $options: "i" } },
    ];
  }

  const [orders, total, shop] = await Promise.all([
    Order.find(filter)
      .sort({ created_at: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select(
        "order_name order_number customer_name customer_email subtotal_price total_discounts total_tax total_price currency invoice_status financial_status fulfillment_status created_at",
      )
      .lean(),
    Order.countDocuments(filter),
    Shop.findOne({ shop_domain: session.shop }).select("currency").lean<any>(),
  ]);

  // Fetch download tokens for these orders
  const orderIds = orders.map((o) => o.shopify_order_id);
  const invoices = await Invoice.find({
    shop_domain: session.shop,
    shopify_order_id: { $in: orderIds },
    is_credit_note: false,
  })
    .select("shopify_order_id download_token")
    .lean<any[]>();

  const tokenMap = new Map();
  invoices.forEach((inv) => {
    tokenMap.set(inv.shopify_order_id, inv.download_token);
  });

  const ordersWithTokens = orders.map((o) => ({
    ...o,
    download_token: tokenMap.get(o.shopify_order_id) || null,
  }));

  return {
    orders: JSON.parse(JSON.stringify(ordersWithTokens)),
    total,
    page,
    totalPages: Math.ceil(total / limit),
    status,
    search,
    shopCurrency: shop?.currency || "USD",
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "generate_invoice") {
    const orderId = form.get("orderId");
    try {
      const order = await Order.findOne({ _id: orderId, shop_domain: session.shop });
      if (!order) return { ok: false, error: "Order not found" };

      const invoice = await generateInvoiceForOrder({
        shopDomain: session.shop,
        orderId: order.shopify_order_id,
      });

      if (invoice) {
        return { ok: true, orderId, downloadToken: invoice.download_token };
      }
      return { ok: false, error: "Could not generate invoice" };
    } catch (err: any) {
      console.error("Row invoice generation error:", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  if (intent === "send_email") {
    const orderId = form.get("orderId");
    try {
      const order = await Order.findOne({ _id: orderId, shop_domain: session.shop });
      if (!order) {
        return { ok: false, error: "Order not found" };
      }

      // Generate invoice if it doesn't exist
      const invoice = await generateInvoiceForOrder({
        shopDomain: session.shop,
        orderId: order.shopify_order_id,
      });

      const shop = await Shop.findOne({ shop_domain: session.shop });
      if (invoice && shop) {
        await sendInvoiceEmailForInvoice(invoice, shop);
        return { ok: true, orderId, message: `Email sent to ${order.customer_email || "customer"}` };
      }
      return { ok: false, error: "Could not generate invoice or locate shop settings" };
    } catch (err: any) {
      console.error("Row email send error:", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  return { ok: false };
};

import { useState, useEffect } from "react";

function FinancialPill({ value }: { value: string }) {
  const isPaid = value === "paid";
  const isRefunded = value === "refunded";
  
  let bg = "#fff4e4";
  let fg = "#a35a00";
  let dotColor = "#f59e0b";
  let label = value || "Pending";

  if (isPaid) {
    bg = "#def7ec";
    fg = "#03543f";
    dotColor = "#31c48d";
    label = "Paid";
  } else if (isRefunded) {
    bg = "#f0eaf7";
    fg = "#6b3fa0";
    dotColor = "#9c27b0";
    label = "Refunded";
  }

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "3px 10px",
        borderRadius: 9999,
        fontSize: 12,
        fontWeight: 600,
        background: bg,
        color: fg,
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{
          display: "inline-block",
          width: 6,
          height: 6,
          borderRadius: "50%",
          background: dotColor,
          marginRight: 6,
        }}
      />
      {label}
    </span>
  );
}

function FulfillmentPill({ value }: { value: string }) {
  const isFulfilled = value === "fulfilled";
  const bg = isFulfilled ? "#def7ec" : "#fffbeb";
  const fg = isFulfilled ? "#03543f" : "#92400e";
  const label = isFulfilled ? "Fulfilled" : "Unfulfilled";
  const dotColor = isFulfilled ? "#31c48d" : "#f59e0b";

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "3px 10px",
        borderRadius: 9999,
        fontSize: 12,
        fontWeight: 600,
        background: bg,
        color: fg,
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{
          display: "inline-block",
          width: 6,
          height: 6,
          borderRadius: "50%",
          background: dotColor,
          marginRight: 6,
        }}
      />
      {label}
    </span>
  );
}

export default function Invoices() {
  const { orders, total, page, totalPages, status, search, shopCurrency } =
    useLoaderData<typeof loader>();
  const emailFetcher = useFetcher<typeof action>();
  const generateFetcher = useFetcher<typeof action>();

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [waitingOrderId, setWaitingOrderId] = useState<string | null>(null);
  const [waitingAction, setWaitingAction] = useState<'print' | 'download' | null>(null);

  useEffect(() => {
    if (emailFetcher.state === "idle" && emailFetcher.data) {
      const res = emailFetcher.data as any;
      if (res.ok) {
        setToastMessage(res.message || "Email sent successfully!");
        const timer = setTimeout(() => setToastMessage(null), 4000);
        return () => clearTimeout(timer);
      } else if (res.error) {
        setToastMessage(`Error: ${res.error}`);
        const timer = setTimeout(() => setToastMessage(null), 6000);
        return () => clearTimeout(timer);
      }
    }
  }, [emailFetcher.state, emailFetcher.data]);

  useEffect(() => {
    if (generateFetcher.state === "idle" && generateFetcher.data && waitingOrderId) {
      const res = generateFetcher.data as any;
      if (res.ok && res.downloadToken) {
        const query = waitingAction === "print" ? "?print=true" : "?download=true";
        const url = `/download/invoice/${res.downloadToken}${query}`;
        window.open(url, "_blank");
      } else if (res.error) {
        setToastMessage(`Error: ${res.error}`);
      }
      setWaitingOrderId(null);
      setWaitingAction(null);
    }
  }, [generateFetcher.state, generateFetcher.data, waitingOrderId, waitingAction]);

  const handleMouseEnter = (o: any) => {
    if (!o.download_token && generateFetcher.state === "idle") {
      generateFetcher.submit(
        { intent: "generate_invoice", orderId: o._id },
        { method: "post" }
      );
    }
  };

  const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.checked) {
      setSelectedIds(orders.map((o: any) => o._id));
    } else {
      setSelectedIds([]);
    }
  };

  const handleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const formatCurrency = (val: string | number, currency: string) => {
    const num = parseFloat(String(val || "0"));
    const activeCurrency = currency || shopCurrency || "USD";
    return new Intl.NumberFormat(activeCurrency === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency: activeCurrency,
    }).format(num);
  };

  const systemFont = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

  const thStyle: React.CSSProperties = {
    textAlign: "left",
    fontSize: 12,
    fontWeight: 600,
    color: "#4b5563",
    padding: "10px 16px",
    borderBottom: "1px solid #e5e7eb",
    background: "#f9fafb",
  };

  const tdStyle: React.CSSProperties = {
    padding: "12px 16px",
    borderBottom: "1px solid #f3f4f6",
    fontSize: 13,
    color: "#374151",
    verticalAlign: "middle",
  };

  const actionBtnStyle: React.CSSProperties = {
    background: "none",
    border: "none",
    padding: 6,
    borderRadius: 4,
    color: "#6b7280",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    transition: "all 0.15s ease",
  };

  return (
    <div 
      style={{ 
        width: "100%", 
        padding: "24px 32px",
        boxSizing: "border-box",
        fontFamily: systemFont,
        background: "#f9fafb",
        minHeight: "100vh"
      }}
    >
      <style>{`
        *, input, select, button, a, h1 {
          font-family: ${systemFont} !important;
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .action-btn:hover {
          background-color: #f3f4f6 !important;
          color: #111827 !important;
        }
      `}</style>

      {/* Toast Alert */}
      {toastMessage && (
        <div style={{
          position: "fixed",
          bottom: 24,
          right: 24,
          background: toastMessage.startsWith("Error") ? "#fef2f2" : "#f0fdf4",
          border: `1px solid ${toastMessage.startsWith("Error") ? "#fecaca" : "#bbf7d0"}`,
          borderRadius: 8,
          padding: "12px 16px",
          color: toastMessage.startsWith("Error") ? "#991b1b" : "#166534",
          fontSize: 13,
          fontWeight: 600,
          boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)",
          zIndex: 9999,
          display: "flex",
          alignItems: "center",
          gap: 8
        }}>
          {toastMessage.startsWith("Error") ? (
            <svg width="16" height="16" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
            </svg>
          ) : (
            <svg width="16" height="16" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
            </svg>
          )}
          {toastMessage}
        </div>
      )}

      {/* Header Area */}
      <div style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: 20
      }}>
        <h1 style={{
          fontSize: 20,
          fontWeight: 700,
          color: "#111827",
          margin: 0
        }}>
          Invoices ({total})
        </h1>
      </div>

      {/* Search and Filters Area */}
      <div style={{
        background: "#fff",
        border: "1px solid #e5e7eb",
        borderRadius: "8px 8px 0 0",
        padding: "12px 16px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        borderBottom: "none",
        flexWrap: "wrap",
        gap: 12
      }}>
        {/* Left Filters */}
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {/* Add Filter */}
          <button style={{
            background: "#fff",
            border: "1px solid #e5e7eb",
            borderRadius: 6,
            padding: "6px 12px",
            fontSize: 13,
            fontWeight: 500,
            color: "#374151",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: 6
          }}>
            Add filter +
          </button>

          {/* Text search */}
          <Form method="get" style={{ display: "flex", gap: 8 }}>
            <input
              type="text"
              name="q"
              defaultValue={search}
              placeholder="Search order or customer..."
              style={{
                padding: "6px 12px",
                border: "1px solid #d1d5db",
                borderRadius: 6,
                fontSize: 13,
                width: 220,
                outline: "none"
              }}
            />
            <select
              name="status"
              defaultValue={status}
              style={{
                padding: "6px 12px",
                border: "1px solid #d1d5db",
                borderRadius: 6,
                fontSize: 13,
                background: "#fff",
                outline: "none"
              }}
            >
              <option value="">All invoice statuses</option>
              <option value="pending">Pending</option>
              <option value="generated">Generated</option>
              <option value="sent">Sent</option>
              <option value="failed">Failed</option>
            </select>
            <button
              type="submit"
              style={{
                padding: "6px 12px",
                border: "1px solid #d1d5db",
                borderRadius: 6,
                background: "#fff",
                color: "#374151",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer"
              }}
            >
              Filter
            </button>
          </Form>
        </div>

        {/* Right Action */}
        <button style={{
          background: "#fff",
          border: "1px solid #e5e7eb",
          borderRadius: 6,
          padding: "6px 12px",
          fontSize: 13,
          fontWeight: 500,
          color: "#374151",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          gap: 6
        }}>
          Properties
          <svg width="12" height="12" viewBox="0 0 20 20" fill="currentColor" style={{ color: "#9ca3af" }}>
            <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
          </svg>
        </button>
      </div>

      {/* Table Data Area */}
      {orders.length === 0 ? (
        <div
          style={{
            padding: "48px 20px",
            textAlign: "center",
            color: "#6b7280",
            border: "1px solid #e5e7eb",
            borderRadius: "0 0 8px 8px",
            background: "#fff",
            fontSize: 14
          }}
        >
          No orders match your filters.
        </div>
      ) : (
        <div
          style={{
            border: "1px solid #e5e7eb",
            borderRadius: "0 0 8px 8px",
            overflowX: "auto",
            background: "#fff",
            boxShadow: "0 1px 3px 0 rgba(0, 0, 0, 0.05)"
          }}
        >
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
            }}
          >
            <thead>
              <tr>
                <th style={{ ...thStyle, width: 40, textAlign: "center" }}>
                  <input
                    type="checkbox"
                    checked={selectedIds.length === orders.length && orders.length > 0}
                    onChange={handleSelectAll}
                    style={{ cursor: "pointer" }}
                  />
                </th>
                <th style={thStyle}>Name</th>
                <th style={thStyle}>Customer</th>
                <th style={thStyle}>Subtotal</th>
                <th style={thStyle}>Discount</th>
                <th style={thStyle}>Total</th>
                <th style={thStyle}>Total tax</th>
                <th style={thStyle}>Financial status</th>
                <th style={thStyle}>Fulfillment status</th>
                <th style={{ ...thStyle, textAlign: "center" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o: any) => {
                const isSelected = selectedIds.includes(o._id);
                const isSendingEmail = emailFetcher.state !== "idle" && emailFetcher.formData?.get("orderId") === o._id;
                const isGeneratingThisRow = generateFetcher.state !== "idle" && generateFetcher.formData?.get("orderId") === o._id;

                return (
                  <tr key={o._id} style={{ background: isSelected ? "#f9fafb" : "transparent" }}>
                    {/* Checkbox cell */}
                    <td style={{ ...tdStyle, textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleSelectOne(o._id)}
                        style={{ cursor: "pointer" }}
                      />
                    </td>

                    {/* Order Name */}
                    <td style={{ ...tdStyle, fontWeight: 600 }}>
                      <a
                        href={`/app/invoices/${o._id}`}
                        style={{
                          color: "#111827",
                          textDecoration: "none",
                          display: "inline-flex",
                          alignItems: "center"
                        }}
                      >
                        {o.order_name}
                        {/* Document Icon */}
                        <svg width="13" height="13" viewBox="0 0 20 20" fill="currentColor" style={{ color: "#9ca3af", marginLeft: 6 }}>
                          <path fillRule="evenodd" d="M4 4a2 2 0 012-2h4.586A2 2 0 0112 2.586L15.414 6A2 2 0 0116 7.414V16a2 2 0 01-2 2H6a2 2 0 01-2-2V4zm2 6a1 1 0 011-1h6a1 1 0 110 2H7a1 1 0 01-1-1zm1 3a1 1 0 100 2h6a1 1 0 100-2H7z" clipRule="evenodd" />
                        </svg>
                      </a>
                    </td>

                    {/* Customer */}
                    <td style={tdStyle}>
                      <div style={{ fontWeight: 600, color: "#111827" }}>
                        {o.customer_name || "—"}
                      </div>
                      <div style={{ fontSize: 11, color: "#6b7280", marginTop: 2 }}>
                        {o.customer_email || "no-email@shopify.com"}
                      </div>
                    </td>

                    {/* Subtotal */}
                    <td style={tdStyle}>
                      {formatCurrency(o.subtotal_price, o.currency)}
                    </td>

                    {/* Discount */}
                    <td style={tdStyle}>
                      {formatCurrency(o.total_discounts, o.currency)}
                    </td>

                    {/* Total */}
                    <td style={{ ...tdStyle, fontWeight: 600 }}>
                      {formatCurrency(o.total_price, o.currency)}
                    </td>

                    {/* Total Tax */}
                    <td style={tdStyle}>
                      {formatCurrency(o.total_tax, o.currency)}
                    </td>

                    {/* Financial status */}
                    <td style={tdStyle}>
                      <FinancialPill value={o.financial_status} />
                    </td>

                    {/* Fulfillment status */}
                    <td style={tdStyle}>
                      <FulfillmentPill value={o.fulfillment_status} />
                    </td>

                    {/* Row Actions */}
                    <td style={tdStyle}>
                      <div style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 4
                      }}>
                        {/* Print PDF Button */}
                        {o.download_token ? (
                          <a
                            href={`/download/invoice/${o.download_token}?print=true`}
                            target="_blank"
                            rel="noreferrer"
                            title="Print Invoice"
                            className="action-btn"
                            style={actionBtnStyle}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="6 9 6 2 18 2 18 9" />
                              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                              <rect x="6" y="14" width="12" height="8" />
                            </svg>
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setWaitingOrderId(o._id);
                              setWaitingAction('print');
                              generateFetcher.submit(
                                { intent: "generate_invoice", orderId: o._id },
                                { method: "post" }
                              );
                            }}
                            onMouseEnter={() => handleMouseEnter(o)}
                            disabled={isGeneratingThisRow}
                            title="Print Invoice (Generating...)"
                            className="action-btn"
                            style={{
                              ...actionBtnStyle,
                              color: (waitingOrderId === o._id && waitingAction === 'print') ? "#1b50c2" : "#9ca3af"
                            }}
                          >
                            {(waitingOrderId === o._id && waitingAction === 'print' && isGeneratingThisRow) ? (
                              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ animation: "spin 1s linear infinite" }}>
                                <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
                              </svg>
                            ) : (
                              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="6 9 6 2 18 2 18 9" />
                                <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                                <rect x="6" y="14" width="12" height="8" />
                              </svg>
                            )}
                          </button>
                        )}

                        {/* Download PDF Button */}
                        {o.download_token ? (
                          <a
                            href={`/download/invoice/${o.download_token}?download=true`}
                            target="_blank"
                            rel="noreferrer"
                            title="Download PDF"
                            className="action-btn"
                            style={actionBtnStyle}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                              <polyline points="7 10 12 15 17 10" />
                              <line x1="12" y1="15" x2="12" y2="3" />
                            </svg>
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setWaitingOrderId(o._id);
                              setWaitingAction('download');
                              generateFetcher.submit(
                                { intent: "generate_invoice", orderId: o._id },
                                { method: "post" }
                              );
                            }}
                            onMouseEnter={() => handleMouseEnter(o)}
                            disabled={isGeneratingThisRow}
                            title="Download PDF (Generating...)"
                            className="action-btn"
                            style={{
                              ...actionBtnStyle,
                              color: (waitingOrderId === o._id && waitingAction === 'download') ? "#1b50c2" : "#9ca3af"
                            }}
                          >
                            {(waitingOrderId === o._id && waitingAction === 'download' && isGeneratingThisRow) ? (
                              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ animation: "spin 1s linear infinite" }}>
                                <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
                              </svg>
                            ) : (
                              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                <polyline points="7 10 12 15 17 10" />
                                <line x1="12" y1="15" x2="12" y2="3" />
                              </svg>
                            )}
                          </button>
                        )}

                        {/* Email Send Button */}
                        <emailFetcher.Form method="post" style={{ display: "inline" }}>
                          <input type="hidden" name="intent" value="send_email" />
                          <input type="hidden" name="orderId" value={o._id} />
                          <button
                            type="submit"
                            title="Send Invoice Email"
                            disabled={isSendingEmail}
                            className="action-btn"
                            style={{
                              ...actionBtnStyle,
                              color: isSendingEmail ? "#1b50c2" : "#6b7280",
                              cursor: isSendingEmail ? "default" : "pointer"
                            }}
                          >
                            {isSendingEmail ? (
                              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ animation: "spin 1s linear infinite" }}>
                                <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
                              </svg>
                            ) : (
                              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="2" y="4" width="20" height="16" rx="2" />
                                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                              </svg>
                            )}
                          </button>
                        </emailFetcher.Form>

                        {/* Edit Button */}
                        <a
                          href={`/app/invoices/${o._id}`}
                          title="Edit Invoice Details"
                          className="action-btn"
                          style={actionBtnStyle}
                        >
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                            <path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z" />
                          </svg>
                        </a>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination control */}
      {totalPages > 1 && (
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            gap: 16,
            marginTop: 20,
            fontSize: 13,
          }}
        >
          {page > 1 && (
            <a
              href={`/app/invoices?page=${page - 1}&status=${status}&q=${search}`}
              style={{ color: "#1b50c2", textDecoration: "none", fontWeight: 600 }}
            >
              ← Previous
            </a>
          )}
          <span style={{ color: "#6b7280", fontWeight: 500 }}>
            Page {page} of {totalPages}
          </span>
          {page < totalPages && (
            <a
              href={`/app/invoices?page=${page + 1}&status=${status}&q=${search}`}
              style={{ color: "#1b50c2", textDecoration: "none", fontWeight: 600 }}
            >
              Next →
            </a>
          )}
        </div>
      )}
    </div>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);