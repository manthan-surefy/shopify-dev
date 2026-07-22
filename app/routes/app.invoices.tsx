import type { LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useFetcher, Form, redirect, Link } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Order, Shop, Invoice, ShopSettings, TempExport } from "../lib/models.server";
import { generateInvoiceForOrder, sendInvoiceEmailForInvoice } from "../lib/generate-invoice.server";
import { renderInvoicePdf } from "../lib/pdf.server";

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
    Shop.findOne({ shop_domain: session.shop }).select("currency plan").lean<any>(),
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

  // Calculate current month's invoice usage (matching the pricing page)
  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);

  const usageCount = await Invoice.countDocuments({
    shop_domain: session.shop,
    is_credit_note: false,
    invoice_date: { $gte: startOfMonth },
  });

  const plan = shop?.plan || "free";
  const PLAN_LIMITS: Record<string, number> = {
    free: 20,
    pro: 100,
    elite: 500,
  };
  const planLimit = PLAN_LIMITS[plan] ?? 20;
  const isLimitExceeded = usageCount >= planLimit;

  // Get all orders received in the current calendar month, sorted oldest to newest
  const currentMonthOrders = await Order.find({
    shop_domain: session.shop,
    created_at: { $gte: startOfMonth },
  })
    .sort({ created_at: 1 })
    .select("_id")
    .lean();

  const currentMonthOrderIds = currentMonthOrders.map((o) => String(o._id));
  const allowedCurrentMonthIds = new Set(currentMonthOrderIds.slice(0, planLimit));

  // Disable actions for all orders that exceed the plan limit for their month
  const exceededOrderIds = ordersWithTokens
    .filter((o) => {
      const isCreatedThisMonth = currentMonthOrderIds.includes(String(o._id));
      if (!isCreatedThisMonth) return false;

      const isAllowed = allowedCurrentMonthIds.has(String(o._id));
      if (isAllowed) return false;

      return true;
    })
    .map((o) => String(o._id));

  return {
    orders: JSON.parse(JSON.stringify(ordersWithTokens)),
    total,
    page,
    totalPages: Math.ceil(total / limit),
    status,
    search,
    shopCurrency: shop?.currency || "USD",
    plan,
    planLimit,
    usageCount,
    isLimitExceeded,
    exceededOrderIds,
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
        bypassLimit: false,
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
        bypassLimit: false,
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

  if (intent === "bulk_download_zip") {
    const idsJson = form.get("orderIds") as string;
    if (!idsJson) return { ok: false, error: "No orders selected" };

    try {
      const orderIds = JSON.parse(idsJson) as string[];
      if (orderIds.length === 0) return { ok: false, error: "No orders selected" };

      const JSZip = (await import("jszip")).default;
      const zip = new JSZip();

      // Fetch selected orders
      const orders = await Order.find({ _id: { $in: orderIds }, shop_domain: session.shop });

      const shop = await Shop.findOne({ shop_domain: session.shop });
      const settings = await ShopSettings.findOne({ shop_domain: session.shop });

      for (const order of orders) {
        try {
          // Find existing invoice or generate it on-the-fly
          let invoice = await Invoice.findOne({
            shop_domain: session.shop,
            shopify_order_id: order.shopify_order_id,
            is_credit_note: false,
          });

          if (!invoice) {
            invoice = await generateInvoiceForOrder({
              shopDomain: session.shop,
              orderId: order.shopify_order_id,
              bypassLimit: false,
            });
          }

          let pdfBuffer = invoice?.pdf_data;
          let actualBuffer = pdfBuffer && (Buffer.isBuffer(pdfBuffer) ? pdfBuffer : (pdfBuffer as any).buffer);

          // If buffer is missing or empty, render it dynamically
          if (invoice && (!actualBuffer || actualBuffer.length === 0) && shop && settings) {
            const templateId = settings.selected_template_id || "bold-banner";
            let customizations = null;
            if (settings.template_customizations) {
              customizations = settings.template_customizations instanceof Map
                ? settings.template_customizations.get(templateId)
                : (settings.template_customizations as any)[templateId];
            }

            actualBuffer = await renderInvoicePdf({
              order,
              shop,
              invoiceNumber: invoice.invoice_number,
              isCreditNote: false,
              templateId,
              customizations,
            });

            // Update stored cache in DB
            await Invoice.updateOne({ _id: invoice._id }, { $set: { pdf_data: actualBuffer } });
          }

          if (invoice && actualBuffer && actualBuffer.length > 0) {
            const fileName = `${invoice.invoice_number}.pdf`;
            zip.file(fileName, actualBuffer);
          }
        } catch (itemErr) {
          console.error(`Error processing invoice for order ${order.order_name}:`, itemErr);
        }
      }

      const zipBuffer = await zip.generateAsync({ type: "nodebuffer" });
      const downloadToken = (await import("node:crypto")).randomBytes(24).toString("hex");

      await TempExport.create({
        token: downloadToken,
        content_type: "application/zip",
        filename: `invoices_${Date.now()}.zip`,
        data: zipBuffer,
      });

      return { ok: true, downloadToken };
    } catch (err: any) {
      console.error("Bulk ZIP export error:", err);
      return { ok: false, error: `Bulk ZIP export failed: ${err?.message || String(err)}` };
    }
  }

  if (intent === "bulk_export_csv") {
    const idsJson = form.get("orderIds") as string;
    if (!idsJson) return { ok: false, error: "No orders selected" };

    try {
      const orderIds = JSON.parse(idsJson) as string[];
      if (orderIds.length === 0) return { ok: false, error: "No orders selected" };

      const orders = await Order.find({ _id: { $in: orderIds }, shop_domain: session.shop });
      const appUrl = (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "");
      const shop = await Shop.findOne({ shop_domain: session.shop });
      const taxId = shop?.tax_id || "";

      // CSV headers
      const csvRows = [
        [
          "Invoice Number",
          "Order Number",
          "Customer Name",
          "Customer Email",
          "Tax ID",
          "Net",
          "Tax",
          "Gross",
          "Currency",
          "Country",
          "Issue Date",
          "Due Date",
          "Document URL"
        ].join(",")
      ];

      for (const order of orders) {
        try {
          let invoice = await Invoice.findOne({
            shop_domain: session.shop,
            shopify_order_id: order.shopify_order_id,
            is_credit_note: false,
          });

          if (!invoice) {
            invoice = await generateInvoiceForOrder({
              shopDomain: session.shop,
              orderId: order.shopify_order_id,
              bypassLimit: true,
            });
          }

          const country = order.billing_address?.country || "";
          const issueDate = invoice?.invoice_date ? new Date(invoice.invoice_date).toISOString().split("T")[0] : "";
          const dueDate = invoice?.due_date ? new Date(invoice.due_date).toISOString().split("T")[0] : "";
          const documentUrl = invoice?.download_token ? `${appUrl}/download/invoice/${invoice.download_token}` : "";

          const escapeCsv = (val: string) => {
            const str = String(val ?? "").replace(/"/g, '""');
            return str.includes(",") || str.includes("\n") || str.includes('"') ? `"${str}"` : str;
          };

          const row = [
            escapeCsv(invoice?.invoice_number || ""),
            escapeCsv(order.order_name || ""),
            escapeCsv(order.customer_name || ""),
            escapeCsv(order.customer_email || ""),
            escapeCsv(taxId),
            parseFloat(order.subtotal_price || "0").toFixed(2),
            parseFloat(order.total_tax || "0").toFixed(2),
            parseFloat(order.total_price || "0").toFixed(2),
            escapeCsv(order.currency || ""),
            escapeCsv(country),
            escapeCsv(issueDate),
            escapeCsv(dueDate),
            escapeCsv(documentUrl),
          ].join(",");

          csvRows.push(row);
        } catch (itemErr) {
          console.error(`Error processing CSV row for order ${order.order_name}:`, itemErr);
        }
      }

      const csvContent = "\ufeff" + csvRows.join("\n");
      const downloadToken = (await import("node:crypto")).randomBytes(24).toString("hex");

      await TempExport.create({
        token: downloadToken,
        content_type: "text/csv; charset=utf-8",
        filename: `invoice_register_${Date.now()}.csv`,
        data: Buffer.from(csvContent),
      });

      return { ok: true, downloadToken };
    } catch (err: any) {
      console.error("Bulk CSV export error:", err);
      return { ok: false, error: `Bulk CSV export failed: ${err?.message || String(err)}` };
    }
  }

  if (intent === "bulk_export_line_items_csv") {
    const idsJson = form.get("orderIds") as string;
    if (!idsJson) return { ok: false, error: "No orders selected" };

    try {
      const orderIds = JSON.parse(idsJson) as string[];
      if (orderIds.length === 0) return { ok: false, error: "No orders selected" };

      const orders = await Order.find({ _id: { $in: orderIds }, shop_domain: session.shop });

      // CSV headers
      const csvRows = [
        [
          "Invoice Number",
          "Order Number",
          "Customer Name",
          "Product Title",
          "Variant Title",
          "SKU",
          "Quantity",
          "Price",
          "Discount",
          "Tax",
          "Total",
          "HS Code"
        ].join(",")
      ];

      for (const order of orders) {
        try {
          let invoice = await Invoice.findOne({
            shop_domain: session.shop,
            shopify_order_id: order.shopify_order_id,
            is_credit_note: false,
          });

          if (!invoice) {
            invoice = await generateInvoiceForOrder({
              shopDomain: session.shop,
              orderId: order.shopify_order_id,
              bypassLimit: true,
            });
          }

          const escapeCsv = (val: string) => {
            const str = String(val ?? "").replace(/"/g, '""');
            return str.includes(",") || str.includes("\n") || str.includes('"') ? `"${str}"` : str;
          };

          const items = order.line_items || [];
          for (const item of items) {
            const qty = item.quantity || 0;
            const price = parseFloat(item.price || "0");
            const discount = parseFloat(item.total_discount || "0");
            const lineTax = (item.tax_lines || []).reduce((acc: number, tl: any) => acc + parseFloat(tl.price || "0"), 0);
            const lineTotal = (qty * price) - discount;

            const row = [
              escapeCsv(invoice?.invoice_number || ""),
              escapeCsv(order.order_name || ""),
              escapeCsv(order.customer_name || ""),
              escapeCsv(item.title || ""),
              escapeCsv(item.variant_title || ""),
              escapeCsv(item.sku || ""),
              qty,
              price.toFixed(2),
              discount.toFixed(2),
              lineTax.toFixed(2),
              lineTotal.toFixed(2),
              escapeCsv(item.hs_code || ""),
            ].join(",");

            csvRows.push(row);
          }
        } catch (itemErr) {
          console.error(`Error processing line items CSV row for order ${order.order_name}:`, itemErr);
        }
      }

      const csvContent = "\ufeff" + csvRows.join("\n");
      const downloadToken = (await import("node:crypto")).randomBytes(24).toString("hex");

      await TempExport.create({
        token: downloadToken,
        content_type: "text/csv; charset=utf-8",
        filename: `line_items_export_${Date.now()}.csv`,
        data: Buffer.from(csvContent),
      });

      return { ok: true, downloadToken };
    } catch (err: any) {
      console.error("Bulk Line-item CSV export error:", err);
      return { ok: false, error: `Bulk Line-item CSV export failed: ${err?.message || String(err)}` };
    }
  }

  return { ok: false };
};

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";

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
  const { orders, total, page, totalPages, status, search, shopCurrency, plan, planLimit, usageCount, isLimitExceeded, exceededOrderIds } =
    useLoaderData<typeof loader>();
  const emailFetcher = useFetcher<typeof action>();
  const generateFetcher = useFetcher<typeof action>();
  const bulkFetcher = useFetcher<typeof action>();
  const [isBulkLoading, setIsBulkLoading] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [waitingOrderId, setWaitingOrderId] = useState<string | null>(null);
  const [waitingAction, setWaitingAction] = useState<'print' | 'invoice' | 'packing_slip' | 'refund' | null>(null);
  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);
  const [dropdownPosition, setDropdownPosition] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    const handleDocumentClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest(".action-btn") || target.closest(".dropdown-menu")) {
        return;
      }
      setOpenDropdownId(null);
      setDropdownPosition(null);
    };

    const handleScroll = () => {
      setOpenDropdownId(null);
      setDropdownPosition(null);
    };

    document.addEventListener("click", handleDocumentClick);
    window.addEventListener("scroll", handleScroll, true);

    return () => {
      document.removeEventListener("click", handleDocumentClick);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, []);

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
        if (waitingAction === "print") {
          const url = `/download/invoice/${res.downloadToken}?print=true`;
          window.open(url, "_blank");
        } else if (waitingAction) {
          const url = `/download/invoice/${res.downloadToken}?download=true&type=${waitingAction}`;
          window.location.href = url;
        }
      } else if (res.error) {
        setToastMessage(`Error: ${res.error}`);
      }
      setWaitingOrderId(null);
      setWaitingAction(null);
    }
  }, [generateFetcher.state, generateFetcher.data, waitingOrderId, waitingAction]);

  useEffect(() => {
    if (bulkFetcher.state === "idle" && bulkFetcher.data) {
      setIsBulkLoading(false);
      const res = bulkFetcher.data as any;
      if (res.ok && res.downloadToken) {
        const url = `/download/bulk/${res.downloadToken}`;
        window.location.href = url;
        setSelectedIds([]);
      } else if (res.error) {
        setToastMessage(`Error: ${res.error}`);
      }
    } else if (bulkFetcher.state !== "idle") {
      setIsBulkLoading(true);
    }
  }, [bulkFetcher.state, bulkFetcher.data]);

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
      const allowedOrders = orders.filter((o: any) => !exceededOrderIds.includes(String(o._id)));
      setSelectedIds(allowedOrders.map((o: any) => o._id));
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
    background: "#ffffff",
    border: "1px solid #d1d5db",
    padding: 8,
    borderRadius: 8,
    color: "#4b5563",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    transition: "all 0.15s ease",
    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.05)",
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
         .dropdown-container {
          position: relative;
          display: inline-block;
        }
        .dropdown-menu {
          position: absolute;
          bottom: 100%;
          left: 50%;
          transform: translateX(-50%);
          margin-bottom: 8px;
          background: #ffffff;
          border: 1px solid #e5e7eb;
          border-radius: 12px;
          box-shadow: 0 -10px 25px -5px rgba(0, 0, 0, 0.08), 0 -8px 10px -6px rgba(0, 0, 0, 0.08);
          z-index: 1000;
          min-width: 200px;
          padding: 6px 0;
          display: flex;
          flex-direction: column;
        }
        .dropdown-item {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px 16px;
          font-size: 13.5px;
          color: #374151;
          text-decoration: none;
          background: none;
          border: none;
          text-align: left;
          width: 100%;
          cursor: pointer;
          transition: background 0.1s ease, color 0.1s ease;
        }
        .dropdown-item:hover:not(.disabled) {
          background-color: #f3f4f6;
          color: #111827;
        }
        .dropdown-item.disabled {
          color: #9ca3af;
          cursor: not-allowed;
          opacity: 0.6;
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

      {isLimitExceeded && (
        <div style={{
          background: "#fff8e6",
          border: "1px solid #ffe7b3",
          borderRadius: 8,
          padding: "16px 20px",
          marginBottom: 24,
          display: "flex",
          alignItems: "flex-start",
          gap: 12,
          boxShadow: "0 1px 3px rgba(0, 0, 0, 0.05)"
        }}>
          <svg width="20" height="20" fill="#b98900" viewBox="0 0 20 20" style={{ flexShrink: 0, marginTop: 1 }}>
            <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
          </svg>
          <div>
            <h4 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: "#5c4300" }}>Monthly order limit reached</h4>
            <p style={{ margin: "4px 0 0 0", fontSize: 13, color: "#5c4300", lineHeight: 1.4 }}>
              You have received <strong>{usageCount}</strong> of <strong>{planLimit}</strong> allowed orders this month under the <strong>{plan.charAt(0).toUpperCase() + plan.slice(1)} Plan</strong>.
              Actions for orders received after the limit was exceeded are disabled. <Link to="/app/pricing" style={{ color: "#008060", fontWeight: 600, textDecoration: "underline" }}>Upgrade your plan</Link> to continue generating invoices.
            </p>
          </div>
        </div>
      )}

      {/* Bulk Actions Bar */}
      {selectedIds.length > 0 && (
        <div style={{
          background: "#008060", // Shopify green
          color: "#ffffff",
          borderRadius: 8,
          padding: "12px 20px",
          marginBottom: 16,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.08), 0 2px 4px -1px rgba(0, 0, 0, 0.04)",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>
              Selected {selectedIds.length} {selectedIds.length === 1 ? "order" : "orders"}
            </span>
            <button
              onClick={() => setSelectedIds([])}
              style={{
                background: "transparent",
                border: "none",
                color: "#def7ec",
                cursor: "pointer",
                fontSize: 13,
                textDecoration: "underline",
                padding: 0
              }}
            >
              Clear selection
            </button>
          </div>

          <div style={{ display: "flex", gap: 10 }}>
            <button
              onClick={() => {
                if (isBulkLoading) return;
                bulkFetcher.submit(
                  { intent: "bulk_download_zip", orderIds: JSON.stringify(selectedIds) },
                  { method: "post" }
                );
              }}
              disabled={isBulkLoading}
              style={{
                background: "#ffffff",
                border: "none",
                borderRadius: 6,
                padding: "6px 14px",
                fontSize: 13,
                fontWeight: 600,
                color: "#008060",
                cursor: isBulkLoading ? "not-allowed" : "pointer",
                opacity: isBulkLoading ? 0.7 : 1,
                display: "flex",
                alignItems: "center",
                gap: 6
              }}
            >
              {isBulkLoading && bulkFetcher.formData?.get("intent") === "bulk_download_zip" ? (
                <span className="spinner" style={{
                  display: "inline-block",
                  width: 12,
                  height: 12,
                  border: "2px solid #008060",
                  borderTopColor: "transparent",
                  borderRadius: "50%",
                  animation: "spin 0.8s linear infinite"
                }} />
              ) : (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ flexShrink: 0 }}>
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
              {isBulkLoading && bulkFetcher.formData?.get("intent") === "bulk_download_zip" ? "Preparing ZIP..." : "Download ZIP"}
            </button>

            <button
              onClick={() => {
                if (isBulkLoading) return;
                bulkFetcher.submit(
                  { intent: "bulk_export_csv", orderIds: JSON.stringify(selectedIds) },
                  { method: "post" }
                );
              }}
              disabled={isBulkLoading}
              style={{
                background: "#ffffff",
                border: "none",
                borderRadius: 6,
                padding: "6px 14px",
                fontSize: 13,
                fontWeight: 600,
                color: "#008060",
                cursor: isBulkLoading ? "not-allowed" : "pointer",
                opacity: isBulkLoading ? 0.7 : 1,
                display: "flex",
                alignItems: "center",
                gap: 6
              }}
            >
              {isBulkLoading && bulkFetcher.formData?.get("intent") === "bulk_export_csv" ? (
                <span className="spinner" style={{
                  display: "inline-block",
                  width: 12,
                  height: 12,
                  border: "2px solid #008060",
                  borderTopColor: "transparent",
                  borderRadius: "50%",
                  animation: "spin 0.8s linear infinite"
                }} />
              ) : null}
              {isBulkLoading && bulkFetcher.formData?.get("intent") === "bulk_export_csv" ? "Preparing CSV..." : "Export CSV Register"}
            </button>

            <button
              onClick={() => {
                if (isBulkLoading) return;
                bulkFetcher.submit(
                  { intent: "bulk_export_line_items_csv", orderIds: JSON.stringify(selectedIds) },
                  { method: "post" }
                );
              }}
              disabled={isBulkLoading}
              style={{
                background: "#ffffff",
                border: "none",
                borderRadius: 6,
                padding: "6px 14px",
                fontSize: 13,
                fontWeight: 600,
                color: "#008060",
                cursor: isBulkLoading ? "not-allowed" : "pointer",
                opacity: isBulkLoading ? 0.7 : 1,
                display: "flex",
                alignItems: "center",
                gap: 6
              }}
            >
              {isBulkLoading && bulkFetcher.formData?.get("intent") === "bulk_export_line_items_csv" ? (
                <span className="spinner" style={{
                  display: "inline-block",
                  width: 12,
                  height: 12,
                  border: "2px solid #008060",
                  borderTopColor: "transparent",
                  borderRadius: "50%",
                  animation: "spin 0.8s linear infinite"
                }} />
              ) : null}
              {isBulkLoading && bulkFetcher.formData?.get("intent") === "bulk_export_line_items_csv" ? "Preparing CSV..." : "Export Line Items CSV"}
            </button>
          </div>
        </div>
      )}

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
                  {(() => {
                    const allowedOrders = orders.filter((o: any) => !isLimitExceeded || o.download_token);
                    const allowedCount = allowedOrders.length;
                    const isAllSelected = allowedCount > 0 && selectedIds.length === allowedCount;
                    return (
                      <input
                        type="checkbox"
                        checked={isAllSelected}
                        disabled={allowedCount === 0}
                        onChange={handleSelectAll}
                        style={{ cursor: allowedCount === 0 ? "not-allowed" : "pointer" }}
                      />
                    );
                  })()}
                </th>
                <th style={thStyle}>Order Name</th>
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
                const isRowDisabled = exceededOrderIds.includes(String(o._id));

                return (
                  <tr
                    key={o._id}
                    style={{
                      background: isSelected ? "#f9fafb" : "transparent",
                      position: openDropdownId === o._id ? "relative" : "static",
                      zIndex: openDropdownId === o._id ? 50 : "auto",
                      opacity: isRowDisabled ? 0.75 : 1
                    }}
                  >
                    {/* Checkbox cell */}
                    <td style={{ ...tdStyle, textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={isRowDisabled}
                        onChange={() => handleSelectOne(o._id)}
                        style={{ cursor: isRowDisabled ? "not-allowed" : "pointer" }}
                        title={isRowDisabled ? `Monthly limit of ${planLimit} invoices reached` : ""}
                      />
                    </td>

                    {/* Order Name */}
                    <td style={{ ...tdStyle, fontWeight: 600 }}>
                      <a
                        // href={`/app/invoices/${o._id}`}
                        style={{
                          color: "#111827",
                          textDecoration: "none",
                          display: "inline-flex",
                          alignItems: "center"
                        }}
                      >
                        {o.order_name}
                        {/* Document Icon */}
                        {/* <svg width="13" height="13" viewBox="0 0 20 20" fill="currentColor" style={{ color: "#9ca3af", marginLeft: 6 }}>
                          <path fillRule="evenodd" d="M4 4a2 2 0 012-2h4.586A2 2 0 0112 2.586L15.414 6A2 2 0 0116 7.414V16a2 2 0 01-2 2H6a2 2 0 01-2-2V4zm2 6a1 1 0 011-1h6a1 1 0 110 2H7a1 1 0 01-1-1zm1 3a1 1 0 100 2h6a1 1 0 100-2H7z" clipRule="evenodd" />
                        </svg> */}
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
                    <td style={{
                      ...tdStyle,
                      position: openDropdownId === o._id ? "relative" : "static",
                      zIndex: openDropdownId === o._id ? 50 : "auto"
                    }}>
                      <div style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 4,
                        position: "relative"
                      }}>
                        {/* Print PDF Button */}
                        {o.download_token ? (
                          <a
                            href={`/download/invoice/${o.download_token}?print=true`}
                            target="_blank"
                            rel="noreferrer"
                            title="Print Invoice"
                            className="action-btn"
                            style={{ ...actionBtnStyle, color: "#005c53" }}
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
                              if (isRowDisabled) return;
                              setWaitingOrderId(o._id);
                              setWaitingAction('print');
                              generateFetcher.submit(
                                { intent: "generate_invoice", orderId: o._id },
                                { method: "post" }
                              );
                            }}
                            onMouseEnter={() => !isRowDisabled && handleMouseEnter(o)}
                            disabled={isGeneratingThisRow || isRowDisabled}
                            title={isRowDisabled ? `Monthly limit of ${planLimit} invoices reached` : "Print Invoice (Generating...)"}
                            className="action-btn"
                            style={{
                              ...actionBtnStyle,
                              color: isRowDisabled ? "#9ca3af" : ((waitingOrderId === o._id && waitingAction === 'print') ? "#1b50c2" : "#005c53"),
                              cursor: isRowDisabled ? "not-allowed" : "pointer",
                              opacity: isRowDisabled ? 0.5 : 1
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
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!isGeneratingThisRow && !isRowDisabled) {
                              if (openDropdownId === o._id) {
                                setOpenDropdownId(null);
                                setDropdownPosition(null);
                              } else {
                                const rect = e.currentTarget.getBoundingClientRect();
                                setDropdownPosition({
                                  top: rect.top + window.scrollY,
                                  left: rect.left + window.scrollX + rect.width / 2
                                });
                                setOpenDropdownId(o._id);
                              }
                            }
                          }}
                          disabled={isGeneratingThisRow || isRowDisabled}
                          title={isRowDisabled ? `Monthly limit of ${planLimit} invoices reached` : (isGeneratingThisRow ? "Generating PDF..." : "Download PDF Options")}
                          className="action-btn"
                          style={{
                            ...actionBtnStyle,
                            color: isRowDisabled ? "#9ca3af" : (isGeneratingThisRow ? "#1b50c2" : "#374151"),
                            backgroundColor: openDropdownId === o._id ? "#f3f4f6" : "#ffffff",
                            borderColor: openDropdownId === o._id ? "#9ca3af" : "#d1d5db",
                            cursor: isRowDisabled ? "not-allowed" : "pointer",
                            opacity: isRowDisabled ? 0.5 : 1
                          }}
                        >
                          {isGeneratingThisRow ? (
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

                        {/* Email Send Button */}
                        <emailFetcher.Form method="post" style={{ display: "inline" }}>
                          <input type="hidden" name="intent" value="send_email" />
                          <input type="hidden" name="orderId" value={o._id} />
                          <button
                            type="submit"
                            title={isRowDisabled ? `Monthly limit of ${planLimit} invoices reached` : "Send Invoice Email"}
                            disabled={isSendingEmail || isRowDisabled}
                            className="action-btn"
                            style={{
                              ...actionBtnStyle,
                              color: isRowDisabled ? "#9ca3af" : (isSendingEmail ? "#1b50c2" : "#6b7280"),
                              cursor: isRowDisabled ? "not-allowed" : (isSendingEmail ? "default" : "pointer"),
                              opacity: isRowDisabled ? 0.5 : 1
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
                        {isRowDisabled ? (
                          <button
                            type="button"
                            disabled
                            title={`Monthly limit of ${planLimit} invoices reached`}
                            className="action-btn"
                            style={{
                              ...actionBtnStyle,
                              color: "#9ca3af",
                              cursor: "not-allowed",
                              opacity: 0.5
                            }}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                              <path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z" />
                            </svg>
                          </button>
                        ) : (
                          <Link
                            to={`/app/invoices/${o._id}`}
                            title="Edit Invoice Details"
                            className="action-btn"
                            style={{ ...actionBtnStyle, color: "#d1d5db" }}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                              <path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z" />
                            </svg>
                          </Link>
                        )}

                        {/* Dropdown Menu */}
                        {openDropdownId === o._id && dropdownPosition && typeof document !== "undefined" && createPortal(
                          <div
                            className="dropdown-menu"
                            style={{
                              position: "absolute",
                              top: dropdownPosition.top,
                              left: dropdownPosition.left,
                              bottom: "auto",
                              transform: "translate(-50%, -100%)",
                              margin: 0,
                              marginBottom: 8,
                              zIndex: 9999,
                              background: "#ffffff",
                              border: "1px solid #e5e7eb",
                              borderRadius: 12,
                              boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)",
                              minWidth: 200,
                              padding: "6px 0",
                              display: "flex",
                              flexDirection: "column"
                            }}
                          >
                            {o.download_token ? (
                              <>
                                <a
                                  href={`/download/invoice/${o.download_token}?download=true&type=invoice`}
                                  onClick={() => {
                                    setOpenDropdownId(null);
                                    setDropdownPosition(null);
                                  }}
                                  className="dropdown-item"
                                >
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                    <polyline points="7 10 12 15 17 10" />
                                    <line x1="12" y1="15" x2="12" y2="3" />
                                  </svg>
                                  <span>Download invoice</span>
                                </a>
                                <a
                                  href={`/download/invoice/${o.download_token}?download=true&type=packing_slip`}
                                  onClick={() => {
                                    setOpenDropdownId(null);
                                    setDropdownPosition(null);
                                  }}
                                  className="dropdown-item"
                                >
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                    <polyline points="7 10 12 15 17 10" />
                                    <line x1="12" y1="15" x2="12" y2="3" />
                                  </svg>
                                  <span>Download packing slip</span>
                                </a>
                                {(o.financial_status === "refunded" || o.financial_status === "partially_refunded") && (
                                  <a
                                    href={`/download/invoice/${o.download_token}?download=true&type=refund`}
                                    onClick={() => {
                                      setOpenDropdownId(null);
                                      setDropdownPosition(null);
                                    }}
                                    className="dropdown-item"
                                  >
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                      <polyline points="7 10 12 15 17 10" />
                                      <line x1="12" y1="15" x2="12" y2="3" />
                                    </svg>
                                    <span>Download refund</span>
                                  </a>
                                )}
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWaitingOrderId(o._id);
                                    setWaitingAction('invoice');
                                    generateFetcher.submit(
                                      { intent: "generate_invoice", orderId: o._id },
                                      { method: "post" }
                                    );
                                    setOpenDropdownId(null);
                                    setDropdownPosition(null);
                                  }}
                                  className="dropdown-item"
                                >
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                    <polyline points="7 10 12 15 17 10" />
                                    <line x1="12" y1="15" x2="12" y2="3" />
                                  </svg>
                                  <span>Download invoice</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWaitingOrderId(o._id);
                                    setWaitingAction('packing_slip');
                                    generateFetcher.submit(
                                      { intent: "generate_invoice", orderId: o._id },
                                      { method: "post" }
                                    );
                                    setOpenDropdownId(null);
                                    setDropdownPosition(null);
                                  }}
                                  className="dropdown-item"
                                >
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                    <polyline points="7 10 12 15 17 10" />
                                    <line x1="12" y1="15" x2="12" y2="3" />
                                  </svg>
                                  <span>Download packing slip</span>
                                </button>
                                {(o.financial_status === "refunded" || o.financial_status === "partially_refunded") && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setWaitingOrderId(o._id);
                                      setWaitingAction('refund');
                                      generateFetcher.submit(
                                        { intent: "generate_invoice", orderId: o._id },
                                        { method: "post" }
                                      );
                                      setOpenDropdownId(null);
                                      setDropdownPosition(null);
                                    }}
                                    className="dropdown-item"
                                  >
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                      <polyline points="7 10 12 15 17 10" />
                                      <line x1="12" y1="15" x2="12" y2="3" />
                                    </svg>
                                    <span>Download refund</span>
                                  </button>
                                )}
                              </>
                            )}
                          </div>,
                          document.body
                        )}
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
            <Link
              to={`/app/invoices?page=${page - 1}&status=${status}&q=${search}`}
              style={{ color: "#1b50c2", textDecoration: "none", fontWeight: 600 }}
            >
              ← Previous
            </Link>
          )}
          <span style={{ color: "#6b7280", fontWeight: 500 }}>
            Page {page} of {totalPages}
          </span>
          {page < totalPages && (
            <Link
              to={`/app/invoices?page=${page + 1}&status=${status}&q=${search}`}
              style={{ color: "#1b50c2", textDecoration: "none", fontWeight: 600 }}
            >
              Next →
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);