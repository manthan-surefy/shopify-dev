import type {
  LoaderFunctionArgs,
  ActionFunctionArgs,
  HeadersFunction,
} from "react-router";
import { useState, useEffect } from "react";
import { useLoaderData, useFetcher } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Order, Shop, ShopSettings, Invoice } from "../lib/models.server";
import { syncOrdersFromShopify } from "../lib/sync-orders.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  const shop = await Shop.findOne({ shop_domain: session.shop }).lean<any>();
  const settings = await ShopSettings.findOne({
    shop_domain: session.shop,
  }).lean<any>();

  if (!shop?.onboarding_completed) {
    return {
      onboarding: true as const,
      shop: JSON.parse(JSON.stringify(shop ?? {})),
      settings: JSON.parse(JSON.stringify(settings ?? {})),
    };
  }

  const now = new Date();
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(now.getDate() - 30);
  const sixtyDaysAgo = new Date();
  sixtyDaysAgo.setDate(now.getDate() - 60);

  // Helper query criteria
  const queryCurrent = { shop_domain: session.shop, createdAt: { $gte: thirtyDaysAgo, $lte: now } };
  const queryPrevious = { shop_domain: session.shop, createdAt: { $gte: sixtyDaysAgo, $lt: thirtyDaysAgo } };

  // 1. Invoices Generated (excl. credit notes)
  const [currentGen, previousGen] = await Promise.all([
    Invoice.countDocuments({ ...queryCurrent, is_credit_note: false }),
    Invoice.countDocuments({ ...queryPrevious, is_credit_note: false }),
  ]);

  // 2. Invoices Sent
  const [currentSent, previousSent] = await Promise.all([
    Invoice.countDocuments({ ...queryCurrent, is_credit_note: false, status: "sent" }),
    Invoice.countDocuments({ ...queryPrevious, is_credit_note: false, status: "sent" }),
  ]);

  // 3. Failed Invoices
  const [currentFailed, previousFailed] = await Promise.all([
    Invoice.countDocuments({ ...queryCurrent, is_credit_note: false, email_status: "failed" }),
    Invoice.countDocuments({ ...queryPrevious, is_credit_note: false, email_status: "failed" }),
  ]);

  // 4. Downloaded Invoices
  const [currentDownload, previousDownload] = await Promise.all([
    Invoice.countDocuments({ ...queryCurrent, is_credit_note: false, download_count: { $gt: 0 } }),
    Invoice.countDocuments({ ...queryPrevious, is_credit_note: false, download_count: { $gt: 0 } }),
  ]);

  // 5. Validation Warnings
  const validationWarnings = await Order.countDocuments({
    shop_domain: session.shop,
    $or: [
      { customer_email: "" },
      { customer_email: null },
      { "billing_address.address1": "" },
      { "billing_address.address1": null },
    ],
  });

  // 6. Draft Invoices
  const draftInvoices = await Order.countDocuments({
    shop_domain: session.shop,
    invoice_status: "pending",
  });

  // 7. Total Revenue
  const [currentInvoices, previousInvoices] = await Promise.all([
    Invoice.find({ ...queryCurrent, is_credit_note: false, status: { $ne: "cancelled" } }).select("total").lean<any[]>(),
    Invoice.find({ ...queryPrevious, is_credit_note: false, status: { $ne: "cancelled" } }).select("total").lean<any[]>(),
  ]);

  const sumTotals = (invoices: any[]) => {
    return invoices.reduce((sum, inv) => {
      const val = parseFloat(inv.total || "0");
      return sum + (isNaN(val) ? 0 : val);
    }, 0);
  };

  const currentRevenue = sumTotals(currentInvoices);
  const previousRevenue = sumTotals(previousInvoices);

  // 8. Avg Invoice Value
  const currentAvg = currentGen > 0 ? currentRevenue / currentGen : 0;
  const previousAvg = previousGen > 0 ? previousRevenue / previousGen : 0;

  // Chart data (5 points, last 30 days)
  const chartPoints = [];
  const bucketSizeDays = 6;
  for (let i = 0; i < 5; i++) {
    const bucketStart = new Date();
    bucketStart.setDate(now.getDate() - (30 - i * bucketSizeDays));
    const bucketEnd = new Date();
    bucketEnd.setDate(now.getDate() - (30 - (i + 1) * bucketSizeDays));
    const label = bucketEnd.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    chartPoints.push({ start: bucketStart, end: bucketEnd, label });
  }

  const chartData = await Promise.all(
    chartPoints.map(async (pt) => {
      const [gen, sent, failed] = await Promise.all([
        Invoice.countDocuments({
          shop_domain: session.shop,
          is_credit_note: false,
          createdAt: { $gte: pt.start, $lt: pt.end },
        }),
        Invoice.countDocuments({
          shop_domain: session.shop,
          is_credit_note: false,
          status: "sent",
          createdAt: { $gte: pt.start, $lt: pt.end },
        }),
        Invoice.countDocuments({
          shop_domain: session.shop,
          is_credit_note: false,
          email_status: "failed",
          createdAt: { $gte: pt.start, $lt: pt.end },
        }),
      ]);
      return { label: pt.label, generated: gen, sent, failed };
    })
  );

  // Recent activity list
  const recentInvoices = await Invoice.find({ shop_domain: session.shop })
    .sort({ updatedAt: -1 })
    .limit(10)
    .lean<any[]>();

  const recentOrders = await Order.find({ shop_domain: session.shop })
    .sort({ createdAt: -1 })
    .limit(10)
    .lean<any[]>();

  const activities: any[] = [];

  recentInvoices.forEach((inv) => {
    const time = inv.updatedAt || inv.createdAt;
    if (inv.email_status === "failed") {
      activities.push({
        id: `failed-${inv._id}`,
        message: `${inv.invoice_number} failed validation / email sending`,
        type: "failed",
        date: new Date(time),
      });
    } else if (inv.status === "sent") {
      activities.push({
        id: `sent-${inv._id}`,
        message: `${inv.invoice_number} sent to ${inv.customer_name || "customer"}`,
        type: "sent",
        date: new Date(inv.email_sent_at || time),
      });
    }

    if (inv.download_count > 0) {
      activities.push({
        id: `download-${inv._id}`,
        message: `${inv.invoice_number} downloaded by customer`,
        type: "downloaded",
        date: new Date(time),
      });
    }

    if (inv.status === "generated" && inv.email_status !== "failed" && inv.status !== "sent") {
      activities.push({
        id: `gen-${inv._id}`,
        message: `${inv.invoice_number} generated successfully`,
        type: "generated",
        date: new Date(inv.pdf_generated_at || time),
      });
    }
  });

  recentOrders.forEach((o) => {
    if (o.invoice_status === "pending") {
      activities.push({
        id: `pending-${o._id}`,
        message: `Order ${o.order_name} imported from Shopify (Pending)`,
        type: "pending",
        date: new Date(o.createdAt),
      });
    }
  });

  const sortedActivities = activities
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .slice(0, 5)
    .map((act) => ({
      id: act.id,
      message: act.message,
      type: act.type,
      time: act.date.toISOString(),
    }));

  return {
    onboarding: false as const,
    currency: shop?.currency || "USD",
    smtpConfigured: Boolean(process.env.SMTP_HOST),
    stats: {
      invoicesGenerated: { current: currentGen, previous: previousGen },
      invoicesSent: { current: currentSent, previous: previousSent },
      failedInvoices: { current: currentFailed, previous: previousFailed },
      downloaded: { current: currentDownload, previous: previousDownload },
      validationWarnings,
      draftInvoices,
      totalRevenue: { current: currentRevenue, previous: previousRevenue },
      avgInvoiceValue: { current: currentAvg, previous: previousAvg },
    },
    chartData,
    recentActivity: sortedActivities,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  await connectMongo();

  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "sync") {
    try {
      const result = await syncOrdersFromShopify(admin, session.shop);
      return { ok: true, intent, ...result };
    } catch (err: any) {
      console.error("Order sync error:", err);
      return { ok: false, intent, error: err?.message || String(err) };
    }
  }

  if (intent === "complete-onboarding") {
    await Shop.findOneAndUpdate(
      { shop_domain: session.shop },
      {
        $set: {
          legal_name: form.get("legal_name"),
          address1: form.get("address1"),
          city: form.get("city"),
          province: form.get("province"),
          zip: form.get("zip"),
          country: form.get("country"),
          tax_id: form.get("tax_id"),
          logo_url: form.get("logo_url"),
          invoice_prefix: form.get("invoice_prefix") || "INV",
          onboarding_completed: true,
        },
      },
      { upsert: true },
    );

    await ShopSettings.findOneAndUpdate(
      { shop_domain: session.shop },
      {
        $set: {
          send_trigger: form.get("send_trigger") || "orders/paid",
          auto_generate: form.get("auto_generate") === "true",
          auto_send: form.get("auto_send") === "true",
          allow_customer_download:
            form.get("allow_customer_download") === "true",
          download_access_method:
            form.get("download_access_method") || "secure_link",
          allow_pdf_download: form.get("allow_pdf_download") === "true",
          allow_csv_download: form.get("allow_csv_download") === "true",
          allow_credit_note_download:
            form.get("allow_credit_note_download") === "true",
          download_retention_days:
            Number(form.get("download_retention_days")) || 30,
        },
      },
      { upsert: true },
    );

    return { ok: true, intent };
  }

  return { ok: false };
};

// ─────────────────────────────────────────────────────────────────────────
// Onboarding wizard
// ─────────────────────────────────────────────────────────────────────────

const STEPS = [
  {
    key: "legal",
    title: "Store Legal Details",
    subtitle: "Business name, address, contact",
  },
  { key: "tax", title: "Tax IDs", subtitle: "VAT, GST, ABN, etc." },
  { key: "logo", title: "Upload Logo", subtitle: "Your business logo" },
  {
    key: "numbering",
    title: "Invoice Numbering",
    subtitle: "Prefix, sequence, reset",
  },
  { key: "send", title: "Send Rules", subtitle: "When and how to send" },
  {
    key: "downloads",
    title: "Customer Downloads",
    subtitle: "Portal access & permissions",
  },
  {
    key: "preview",
    title: "Preview Invoice",
    subtitle: "Review before activating",
  },
];

const card: React.CSSProperties = {
  background: "#fff",
  borderRadius: 12,
  border: "1px solid #e3e3e3",
  overflow: "hidden",
  maxWidth: 880,
  margin: "0 auto",
};
const sidebarItem = (active: boolean): React.CSSProperties => ({
  display: "flex",
  gap: 12,
  alignItems: "flex-start",
  padding: "12px 16px",
  borderRadius: 8,
  background: active ? "#f1f1f1" : "transparent",
  cursor: "pointer",
});
const circle = (done: boolean, active: boolean): React.CSSProperties => ({
  width: 22,
  height: 22,
  borderRadius: "50%",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: 12,
  fontWeight: 600,
  color: "#fff",
  background: done ? "#16a34a" : active ? "#111" : "#c9c9c9",
});
const input: React.CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  border: "1px solid #d3d3d3",
  borderRadius: 6,
  fontSize: 14,
  boxSizing: "border-box",
};
const label: React.CSSProperties = {
  fontSize: 13,
  fontWeight: 500,
  marginBottom: 4,
  display: "block",
};
const field: React.CSSProperties = { marginBottom: 14 };

function OnboardingWizard({ shop, settings }: { shop: any; settings: any }) {
  const fetcher = useFetcher<typeof action>();
  const [step, setStep] = useState(0);
  const [data, setData] = useState({
    legal_name: shop.legal_name || "",
    address1: shop.address1 || "",
    city: shop.city || "",
    province: shop.province || "",
    zip: shop.zip || "",
    country: shop.country || "",
    tax_id: shop.tax_id || "",
    logo_url: shop.logo_url || "",
    invoice_prefix: shop.invoice_prefix || "INV",
    send_trigger: settings.send_trigger || "orders/paid",
    auto_generate: settings.auto_generate !== false,
    auto_send: settings.auto_send === true,
    allow_customer_download: settings.allow_customer_download !== false,
    download_access_method: settings.download_access_method || "secure_link",
    allow_pdf_download: settings.allow_pdf_download !== false,
    allow_csv_download: settings.allow_csv_download !== false,
    allow_credit_note_download: settings.allow_credit_note_download !== false,
    download_retention_days: settings.download_retention_days || 30,
  });

  const set = (k: string, v: any) => setData((d) => ({ ...d, [k]: v }));
  const progress = Math.round((step / (STEPS.length - 1)) * 100);
  const isLast = step === STEPS.length - 1;
  const submitting = fetcher.state !== "idle";

  const activate = () => {
    const fd = new FormData();
    fd.set("intent", "complete-onboarding");
    Object.entries(data).forEach(([k, v]) => fd.set(k, String(v)));
    fetcher.submit(fd, { method: "post" });
  };

  return (
    <div style={{ padding: 24 }}>
      <div style={card}>
        {/* Header */}
        <div style={{ padding: "16px 20px", borderBottom: "1px solid #eee" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <strong style={{ fontSize: 15 }}>InvoiceOps Setup</strong>
            <span style={{ fontSize: 13, color: "#666" }}>{progress}%</span>
          </div>
          <div
            style={{
              height: 6,
              background: "#eee",
              borderRadius: 4,
              marginTop: 8,
            }}
          >
            <div
              style={{
                height: 6,
                width: `${progress}%`,
                background: "#16a34a",
                borderRadius: 4,
              }}
            />
          </div>
        </div>

        <div style={{ display: "flex" }}>
          {/* Sidebar */}
          <div
            style={{ width: 230, padding: 12, borderRight: "1px solid #eee" }}
          >
            {STEPS.map((s, i) => (
              <div
                key={s.key}
                style={sidebarItem(i === step)}
                onClick={() => i < step && setStep(i)}
              >
                <div style={circle(i < step, i === step)}>
                  {i < step ? "✓" : i + 1}
                </div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{s.title}</div>
                  <div style={{ fontSize: 12, color: "#888" }}>
                    {s.subtitle}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Content */}
          <div style={{ flex: 1, padding: 24, minHeight: 380 }}>
            <h3 style={{ marginTop: 0 }}>{STEPS[step].title}</h3>
            <p style={{ color: "#666", fontSize: 13, marginTop: -8 }}>
              {STEPS[step].subtitle}
            </p>

            {step === 0 && (
              <div>
                <div style={field}>
                  <label style={label}>Store legal name</label>
                  <input
                    style={input}
                    value={data.legal_name}
                    onChange={(e) => set("legal_name", e.target.value)}
                  />
                </div>
                <div style={field}>
                  <label style={label}>Billing address</label>
                  <input
                    style={input}
                    value={data.address1}
                    onChange={(e) => set("address1", e.target.value)}
                  />
                </div>
                <div style={{ display: "flex", gap: 10 }}>
                  <div style={{ ...field, flex: 1 }}>
                    <label style={label}>City</label>
                    <input
                      style={input}
                      value={data.city}
                      onChange={(e) => set("city", e.target.value)}
                    />
                  </div>
                  <div style={{ ...field, flex: 1 }}>
                    <label style={label}>State / Province</label>
                    <input
                      style={input}
                      value={data.province}
                      onChange={(e) => set("province", e.target.value)}
                    />
                  </div>
                  <div style={{ ...field, flex: 1 }}>
                    <label style={label}>ZIP / Postal code</label>
                    <input
                      style={input}
                      value={data.zip}
                      onChange={(e) => set("zip", e.target.value)}
                    />
                  </div>
                </div>
                <div style={field}>
                  <label style={label}>Country</label>
                  <input
                    style={input}
                    value={data.country}
                    onChange={(e) => set("country", e.target.value)}
                  />
                </div>
              </div>
            )}

            {step === 1 && (
              <div style={field}>
                <label style={label}>Tax / VAT / GST / ABN ID</label>
                <input
                  style={input}
                  value={data.tax_id}
                  onChange={(e) => set("tax_id", e.target.value)}
                  placeholder="Leave blank if not applicable"
                />
              </div>
            )}

            {step === 2 && (
              <div style={field}>
                <label style={label}>Logo URL</label>
                <input
                  style={input}
                  value={data.logo_url}
                  onChange={(e) => set("logo_url", e.target.value)}
                  placeholder="https://..."
                />
                <p style={{ fontSize: 12, color: "#888", marginTop: 6 }}>
                  Paste a hosted image URL — direct file upload is coming in a
                  later update.
                </p>
              </div>
            )}

            {step === 3 && (
              <div>
                <div style={field}>
                  <label style={label}>Invoice number prefix</label>
                  <input
                    style={input}
                    value={data.invoice_prefix}
                    onChange={(e) => set("invoice_prefix", e.target.value)}
                  />
                </div>
                <p style={{ fontSize: 12, color: "#888" }}>
                  Example: {data.invoice_prefix || "INV"}-
                  {shop.invoice_counter || 1000}, {data.invoice_prefix || "INV"}
                  -{(shop.invoice_counter || 1000) + 1}, …
                </p>
              </div>
            )}

            {step === 4 && (
              <div>
                <div style={field}>
                  <label style={label}>Generate invoice when</label>
                  <select
                    style={input}
                    value={data.send_trigger}
                    onChange={(e) => set("send_trigger", e.target.value)}
                  >
                    <option value="orders/create">Order is created</option>
                    <option value="orders/paid">Order is paid</option>
                    <option value="orders/fulfilled">Order is fulfilled</option>
                  </select>
                </div>
                <label
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "center",
                    marginBottom: 10,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={data.auto_generate}
                    onChange={(e) => set("auto_generate", e.target.checked)}
                  />
                  Automatically generate invoices
                </label>
                <label
                  style={{ display: "flex", gap: 8, alignItems: "center" }}
                >
                  <input
                    type="checkbox"
                    checked={data.auto_send}
                    onChange={(e) => set("auto_send", e.target.checked)}
                  />
                  Automatically email the invoice to the customer
                </label>
              </div>
            )}

            {step === 5 && (
              <div>
                <label
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "center",
                    marginBottom: 14,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={data.allow_customer_download}
                    onChange={(e) =>
                      set("allow_customer_download", e.target.checked)
                    }
                  />
                  Enable customer portal access
                </label>

                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  Access method
                </div>
                <label
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "flex-start",
                    marginBottom: 8,
                  }}
                >
                  <input
                    type="radio"
                    name="access_method"
                    checked={data.download_access_method === "secure_link"}
                    onChange={() =>
                      set("download_access_method", "secure_link")
                    }
                  />
                  <span>
                    <div>Secure link via email</div>
                    <div style={{ fontSize: 12, color: "#888" }}>
                      Send a secure link to access invoices without account.
                    </div>
                  </span>
                </label>
                <label
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "flex-start",
                    marginBottom: 14,
                  }}
                >
                  <input
                    type="radio"
                    name="access_method"
                    checked={data.download_access_method === "customer_account"}
                    onChange={() =>
                      set("download_access_method", "customer_account")
                    }
                  />
                  <span>
                    <div>Customer account (coming soon)</div>
                    <div style={{ fontSize: 12, color: "#888" }}>
                      Customers log in to their account to view invoices.
                    </div>
                  </span>
                </label>

                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  Download permissions
                </div>
                <label
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "center",
                    marginBottom: 6,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={data.allow_pdf_download}
                    onChange={(e) =>
                      set("allow_pdf_download", e.target.checked)
                    }
                  />
                  Allow PDF download
                </label>
                <label
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "center",
                    marginBottom: 6,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={data.allow_csv_download}
                    onChange={(e) =>
                      set("allow_csv_download", e.target.checked)
                    }
                  />
                  Allow CSV (line items) download
                </label>
                <label
                  style={{
                    display: "flex",
                    gap: 8,
                    alignItems: "center",
                    marginBottom: 14,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={data.allow_credit_note_download}
                    onChange={(e) =>
                      set("allow_credit_note_download", e.target.checked)
                    }
                  />
                  Allow credit note download
                </label>

                <div style={field}>
                  <label style={label}>Download link retention period</label>
                  <select
                    style={input}
                    value={data.download_retention_days}
                    onChange={(e) =>
                      set("download_retention_days", Number(e.target.value))
                    }
                  >
                    <option value={30}>30 days</option>
                    <option value={90}>90 days</option>
                    <option value={365}>1 year</option>
                    <option value={2555}>7 years</option>
                  </select>
                </div>
              </div>
            )}

            {step === 6 && (
              <div>
                <div
                  style={{
                    border: "1px solid #e3e3e3",
                    borderRadius: 8,
                    padding: 16,
                    marginBottom: 16,
                  }}
                >
                  <strong>{data.legal_name || "Your store"}</strong>
                  <div style={{ fontSize: 13, color: "#666" }}>
                    {[
                      data.address1,
                      data.city,
                      data.province,
                      data.zip,
                      data.country,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </div>
                  {data.tax_id && (
                    <div style={{ fontSize: 13, color: "#666" }}>
                      Tax ID: {data.tax_id}
                    </div>
                  )}
                  <div style={{ marginTop: 10, fontSize: 13 }}>
                    Numbers like{" "}
                    <strong>
                      {data.invoice_prefix || "INV"}-
                      {shop.invoice_counter || 1000}
                    </strong>{" "}
                    will be generated{" "}
                    {data.send_trigger === "orders/paid"
                      ? "when an order is paid"
                      : data.send_trigger === "orders/create"
                        ? "when an order is placed"
                        : "when an order is fulfilled"}
                    ,
                    {data.auto_send
                      ? " and emailed to the customer automatically."
                      : " and held for manual sending."}
                  </div>
                </div>
                <p style={{ fontSize: 13, color: "#666" }}>
                  This is everything we'll use to generate your invoices. You
                  can change all of this later in Settings.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 10,
            padding: 16,
            borderTop: "1px solid #eee",
          }}
        >
          {step > 0 && (
            <button
              onClick={() => setStep((s) => s - 1)}
              style={{
                padding: "8px 16px",
                border: "1px solid #d3d3d3",
                borderRadius: 6,
                background: "#fff",
                cursor: "pointer",
              }}
            >
              Back
            </button>
          )}
          <button
            onClick={() => (isLast ? activate() : setStep((s) => s + 1))}
            disabled={submitting}
            style={{
              padding: "8px 18px",
              border: "none",
              borderRadius: 6,
              background: "#16653f",
              color: "#fff",
              cursor: "pointer",
              opacity: submitting ? 0.7 : 1,
            }}
          >
            {isLast ? (submitting ? "Activating…" : "Activate") : "Continue"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Dashboard (shown once onboarding is complete)
// ─────────────────────────────────────────────────────────────────────────

function TrendIndicator({ current, previous, inverse = false }: { current: number; previous: number; inverse?: boolean }) {
  const diff = current - previous;
  const pct = previous > 0 ? (diff / previous) * 100 : (current > 0 ? 100 : 0);
  const isUp = pct >= 0;
  
  // For normal stats: up is good (green), down is bad (red). For inverse (failed invoices): up is bad (red), down is good (green).
  const isGood = inverse ? !isUp : isUp;
  const color = isGood ? "#16a34a" : "#c0312b";
  const arrow = isUp ? "↑" : "↓";
  const label = `${arrow} ${Math.abs(pct).toFixed(1)}%`;

  if (current === 0 && previous === 0) {
    return (
      <span style={{ color: "#6b7280", fontSize: 13, fontWeight: 500 }}>0% change vs. last 30d</span>
    );
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 13 }}>
      <span style={{ color, fontWeight: 600 }}>{label}</span>
      <span style={{ color: "#6b7280", fontWeight: 500 }}>vs. last 30d</span>
    </div>
  );
}

function InvoicesChart({ chartData }: { chartData: any[] }) {
  const maxVal = Math.max(...chartData.flatMap(d => [d.generated, d.sent, d.failed]), 5);
  
  const width = 450;
  const height = 180;
  const paddingX = 35;
  const paddingY = 20;
  const chartHeight = height - paddingY * 2;
  const chartWidth = width - paddingX * 2;

  const getX = (index: number) => paddingX + (index / 4) * chartWidth;
  const getY = (val: number) => height - paddingY - (val / maxVal) * chartHeight;

  const getLinePath = (key: 'generated' | 'sent' | 'failed') => {
    return chartData.map((d, i) => `${i === 0 ? 'M' : 'L'} ${getX(i)} ${getY(d[key])}`).join(' ');
  };

  const gridRatios = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div style={{ width: "100%", overflowX: "auto" }}>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} style={{ overflow: "visible" }}>
        {/* Grid lines & Y labels */}
        {gridRatios.map((ratio, i) => {
          const y = height - paddingY - ratio * chartHeight;
          const val = Math.round(ratio * maxVal);
          return (
            <g key={i}>
              <line 
                x1={paddingX} 
                y1={y} 
                x2={width - 15} 
                y2={y} 
                stroke="#f3f4f6" 
                strokeWidth="1" 
                strokeDasharray={ratio === 0 ? "none" : "3 3"} 
              />
              <text 
                x={paddingX - 8} 
                y={y + 3} 
                textAnchor="end" 
                fontSize="10" 
                fill="#9ca3af" 
                fontWeight="500"
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* Generated (Teal) line & dots */}
        <path 
          d={getLinePath('generated')} 
          fill="none" 
          stroke="#14b8a6" 
          strokeWidth="2.5" 
          strokeLinecap="round" 
          strokeLinejoin="round" 
        />
        {chartData.map((d, i) => (
          <circle 
            key={`gen-${i}`} 
            cx={getX(i)} 
            cy={getY(d.generated)} 
            r="4" 
            fill="#14b8a6" 
            stroke="#fff" 
            strokeWidth="2" 
          />
        ))}

        {/* Sent (Green) line & dots */}
        <path 
          d={getLinePath('sent')} 
          fill="none" 
          stroke="#22c55e" 
          strokeWidth="2.5" 
          strokeLinecap="round" 
          strokeLinejoin="round" 
        />
        {chartData.map((d, i) => (
          <circle 
            key={`sent-${i}`} 
            cx={getX(i)} 
            cy={getY(d.sent)} 
            r="4" 
            fill="#22c55e" 
            stroke="#fff" 
            strokeWidth="2" 
          />
        ))}

        {/* Failed (Red) line & dots */}
        <path 
          d={getLinePath('failed')} 
          fill="none" 
          stroke="#ef4444" 
          strokeWidth="2.5" 
          strokeLinecap="round" 
          strokeLinejoin="round" 
        />
        {chartData.map((d, i) => (
          <circle 
            key={`fail-${i}`} 
            cx={getX(i)} 
            cy={getY(d.failed)} 
            r="4" 
            fill="#ef4444" 
            stroke="#fff" 
            strokeWidth="2" 
          />
        ))}

        {/* X labels */}
        {chartData.map((d, i) => (
          <text 
            key={`lbl-${i}`} 
            x={getX(i)} 
            y={height - 4} 
            textAnchor="middle" 
            fontSize="10" 
            fill="#9ca3af" 
            fontWeight="500"
          >
            {d.label}
          </text>
        ))}
      </svg>
    </div>
  );
}

function ActivityItem({ item }: { item: any }) {
  const [timeStr, setTimeStr] = useState("");

  useEffect(() => {
    const formatTime = () => {
      const date = new Date(item.time);
      const diffMs = Date.now() - date.getTime();
      const diffSec = Math.floor(diffMs / 1000);
      const diffMin = Math.floor(diffSec / 60);
      const diffHr = Math.floor(diffMin / 60);
      const diffDay = Math.floor(diffHr / 24);

      if (diffSec < 60) setTimeStr("just now");
      else if (diffMin < 60) setTimeStr(`${diffMin}m ago`);
      else if (diffHr < 24) setTimeStr(`${diffHr}h ago`);
      else setTimeStr(`${diffDay}d ago`);
    };

    formatTime();
    const interval = setInterval(formatTime, 60000);
    return () => clearInterval(interval);
  }, [item.time]);

  const getIcon = () => {
    switch (item.type) {
      case "sent":
        return {
          bg: "#f0fdf4",
          color: "#16a34a",
          svg: (
            <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
            </svg>
          )
        };
      case "downloaded":
        return {
          bg: "#f0fdfa",
          color: "#0d9488",
          svg: (
            <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          )
        };
      case "failed":
        return {
          bg: "#fef2f2",
          color: "#dc2626",
          svg: (
            <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
            </svg>
          )
        };
      case "generated":
        return {
          bg: "#eff6ff",
          color: "#2563eb",
          svg: (
            <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M4 4a2 2 0 012-2h4.586A2 2 0 0112 2.586L15.414 6A2 2 0 0116 7.414V16a2 2 0 01-2 2H6a2 2 0 01-2-2V4zm2 6a1 1 0 011-1h6a1 1 0 110 2H7a1 1 0 01-1-1zm1 3a1 1 0 100 2h6a1 1 0 100-2H7z" clipRule="evenodd" />
            </svg>
          )
        };
      default:
        return {
          bg: "#f3f4f6",
          color: "#4b5563",
          svg: (
            <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.8 2.8a1 1 0 101.414-1.414L11 9.586V6z" clipRule="evenodd" />
            </svg>
          )
        };
    }
  };

  const iconInfo = getIcon();

  return (
    <div style={{ display: "flex", gap: 16, alignItems: "flex-start", padding: "14px 0", position: "relative", zIndex: 1 }}>
      <div style={{
        width: 32,
        height: 32,
        borderRadius: "50%",
        background: iconInfo.bg,
        color: iconInfo.color,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0
      }}>
        {iconInfo.svg}
      </div>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 13, color: "#1f2937", fontWeight: 500, lineHeight: "1.4" }}>
          {item.message}
        </div>
      </div>
      <div style={{ fontSize: 12, color: "#9ca3af", flexShrink: 0, fontWeight: 500 }}>
        {timeStr}
      </div>
    </div>
  );
}

function Dashboard({ stats, chartData, recentActivity, currency, smtpConfigured }: any) {
  const syncFetcher = useFetcher<typeof action>();
  const isSyncing = syncFetcher.state !== "idle";

  const systemFont = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const dateRangeLabel = `${startOfMonth.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${endOfMonth.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;

  const formatValue = (val: number, isRevenue = false) => {
    if (isRevenue) {
      return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: currency || "USD",
      }).format(val);
    }
    return new Intl.NumberFormat("en-US").format(val);
  };

  const cards = [
    {
      title: "Invoices Generated",
      value: formatValue(stats.invoicesGenerated.current),
      footer: <TrendIndicator current={stats.invoicesGenerated.current} previous={stats.invoicesGenerated.previous} />
    },
    {
      title: "Invoices Sent",
      value: formatValue(stats.invoicesSent.current),
      footer: <TrendIndicator current={stats.invoicesSent.current} previous={stats.invoicesSent.previous} />
    },
    {
      title: "Failed Invoices",
      value: formatValue(stats.failedInvoices.current),
      footer: <TrendIndicator current={stats.failedInvoices.current} previous={stats.failedInvoices.previous} inverse />
    },
    {
      title: "Downloaded",
      value: formatValue(stats.downloaded.current),
      footer: <TrendIndicator current={stats.downloaded.current} previous={stats.downloaded.previous} />
    },
    {
      title: "Validation Warnings",
      value: formatValue(stats.validationWarnings),
      footer: <a href="/app/invoices?status=failed" style={{ color: "#1b50c2", fontSize: 13, fontWeight: 600, textDecoration: "none" }}>View details</a>
    },
    {
      title: "Draft Invoices",
      value: formatValue(stats.draftInvoices),
      footer: <a href="/app/invoices?status=pending" style={{ color: "#1b50c2", fontSize: 13, fontWeight: 600, textDecoration: "none" }}>View drafts</a>
    },
    {
      title: "Total Revenue (Invoiced)",
      value: formatValue(stats.totalRevenue.current, true),
      footer: <TrendIndicator current={stats.totalRevenue.current} previous={stats.totalRevenue.previous} />
    },
    {
      title: "Avg. Invoice Value",
      value: formatValue(stats.avgInvoiceValue.current, true),
      footer: <TrendIndicator current={stats.avgInvoiceValue.current} previous={stats.avgInvoiceValue.previous} />
    }
  ];

  return (
    <div style={{
      padding: "24px 32px",
      background: "#f9fafb",
      minHeight: "100vh",
      fontFamily: systemFont,
      boxSizing: "border-box"
    }}>
      <style>{`
        *, input, select, button, a, h1 {
          font-family: ${systemFont} !important;
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>

      {/* Sync Status Banner for SMTP */}
      {!smtpConfigured && (
        <div style={{
          background: "#fffbeb",
          border: "1px solid #fef3c7",
          borderRadius: 8,
          padding: "12px 16px",
          marginBottom: 20,
          color: "#92400e",
          fontSize: 13,
          fontWeight: 500,
          display: "flex",
          alignItems: "center",
          gap: 8
        }}>
          <svg width="16" height="16" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
          </svg>
          SMTP is not configured. Email sending is currently disabled. Please configure SMTP_* env variables.
        </div>
      )}

      {/* Sync feedback */}
      {syncFetcher.data?.ok && syncFetcher.data.intent === "sync" && (
        <div style={{
          background: "#f0fdf4",
          border: "1px solid #bbf7d0",
          borderRadius: 8,
          padding: "12px 16px",
          marginBottom: 20,
          color: "#166534",
          fontSize: 13,
          fontWeight: 500
        }}>
          {syncFetcher.data.totalSeen === 0
            ? "Sync ran successfully but found 0 new orders in Shopify."
            : `Successfully synced ${syncFetcher.data.totalSeen} orders (${syncFetcher.data.totalInserted} new).`}
        </div>
      )}

      {/* Header */}
      <div style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: 24,
        flexWrap: "wrap",
        gap: 16
      }}>
        <h1 style={{
          fontSize: 22,
          fontWeight: 700,
          color: "#111827",
          margin: 0
        }}>
          Overview
        </h1>

        <div style={{
          display: "flex",
          gap: 10,
          alignItems: "center"
        }}>
          {/* Sync Button */}
          <syncFetcher.Form method="post">
            <input type="hidden" name="intent" value="sync" />
            <button
              type="submit"
              disabled={isSyncing}
              style={{
                background: "#fff",
                border: "1px solid #e5e7eb",
                borderRadius: 8,
                padding: "8px 14px",
                fontSize: 13,
                fontWeight: 600,
                color: "#374151",
                display: "flex",
                alignItems: "center",
                gap: 8,
                boxShadow: "0 1px 2px 0 rgba(0, 0, 0, 0.05)",
                cursor: isSyncing ? "default" : "pointer",
                transition: "all 0.15s ease"
              }}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{
                  color: "#4b5563",
                  animation: isSyncing ? "spin 1s linear infinite" : "none"
                }}
              >
                <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
              </svg>
              {isSyncing ? "Syncing..." : "Sync orders"}
            </button>
          </syncFetcher.Form>

          {/* Date range picker */}
          <button style={{
            background: "#fff",
            border: "1px solid #e5e7eb",
            borderRadius: 8,
            padding: "8px 14px",
            fontSize: 13,
            fontWeight: 600,
            color: "#374151",
            display: "flex",
            alignItems: "center",
            gap: 8,
            boxShadow: "0 1px 2px 0 rgba(0, 0, 0, 0.05)",
            cursor: "default"
          }}>
            {dateRangeLabel}
            <svg width="12" height="12" viewBox="0 0 20 20" fill="currentColor" style={{ color: "#9ca3af" }}>
              <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>

          {/* Filters Button */}
          <button style={{
            background: "#fff",
            border: "1px solid #e5e7eb",
            borderRadius: 8,
            padding: "8px 14px",
            fontSize: 13,
            fontWeight: 600,
            color: "#374151",
            display: "flex",
            alignItems: "center",
            gap: 8,
            boxShadow: "0 1px 2px 0 rgba(0, 0, 0, 0.05)",
            cursor: "default"
          }}>
            <svg width="12" height="12" viewBox="0 0 20 20" fill="currentColor" style={{ color: "#4b5563" }}>
              <path fillRule="evenodd" d="M3 3a1 1 0 011-1h12a1 1 0 011 1v3a1 1 0 01-.293.707L12 11.414V15a1 1 0 01-.293.707l-2 2A1 1 0 018 17v-5.586L3.293 6.707A1 1 0 013 6V3z" clipRule="evenodd" />
            </svg>
            Filters
          </button>
        </div>
      </div>

      {/* Grid containing the 8 cards */}
      <div style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
        gap: 20,
        marginBottom: 28
      }}>
        {cards.map((c, i) => (
          <div key={i} style={{
            background: "#fff",
            border: "1px solid #e5e7eb",
            borderRadius: 12,
            padding: 20,
            boxShadow: "0 1px 3px 0 rgba(0,0,0,0.05)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            minHeight: 120
          }}>
            <div>
              <div style={{
                fontSize: 13,
                fontWeight: 500,
                color: "#6b7280",
                marginBottom: 6
              }}>
                {c.title}
              </div>
              <div style={{
                fontSize: 24,
                fontWeight: 700,
                color: "#111827",
                marginBottom: 8
              }}>
                {c.value}
              </div>
            </div>
            <div>
              {c.footer}
            </div>
          </div>
        ))}
      </div>

      {/* Bottom Section: Chart and Recent Activity */}
      <div style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(350px, 1fr))",
        gap: 24
      }}>
        {/* Chart Card */}
        <div style={{
          background: "#fff",
          border: "1px solid #e5e7eb",
          borderRadius: 12,
          padding: 24,
          boxShadow: "0 1px 3px 0 rgba(0,0,0,0.05)"
        }}>
          <div style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 20
          }}>
            <h3 style={{
              fontSize: 15,
              fontWeight: 600,
              color: "#111827",
              margin: 0
            }}>
              Invoices Over Time
            </h3>

            {/* Legend */}
            <div style={{
              display: "flex",
              gap: 12,
              alignItems: "center"
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 600, color: "#4b5563" }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#14b8a6", display: "inline-block" }} />
                Generated
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 600, color: "#4b5563" }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#22c55e", display: "inline-block" }} />
                Sent
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 600, color: "#4b5563" }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#ef4444", display: "inline-block" }} />
                Failed
              </div>
            </div>
          </div>

          <InvoicesChart chartData={chartData} />
        </div>

        {/* Recent Activity Card */}
        <div style={{
          background: "#fff",
          border: "1px solid #e5e7eb",
          borderRadius: 12,
          padding: 24,
          boxShadow: "0 1px 3px 0 rgba(0,0,0,0.05)",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between"
        }}>
          <div>
            <h3 style={{
              fontSize: 15,
              fontWeight: 600,
              color: "#111827",
              margin: 0,
              marginBottom: 16
            }}>
              Recent Activity
            </h3>

            {recentActivity.length === 0 ? (
              <div style={{
                padding: "36px 0",
                textAlign: "center",
                color: "#9ca3af",
                fontSize: 13,
                fontWeight: 500
              }}>
                No recent activity. Synchronize orders to populate.
              </div>
            ) : (
              <div style={{ position: "relative" }}>
                {/* Connecting timeline line */}
                <div style={{
                  position: "absolute",
                  left: 16,
                  top: 20,
                  bottom: 20,
                  width: 2,
                  background: "#f3f4f6",
                  zIndex: 0
                }} />

                {recentActivity.map((act: any) => (
                  <ActivityItem key={act.id} item={act} />
                ))}
              </div>
            )}
          </div>

          <div style={{
            borderTop: "1px solid #f3f4f6",
            paddingTop: 16,
            marginTop: 12
          }}>
            <a href="/app/invoices" style={{
              fontSize: 13,
              fontWeight: 600,
              color: "#1b50c2",
              textDecoration: "none",
              display: "inline-block"
            }}>
              View all activity
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Index() {
  const loaderData = useLoaderData<typeof loader>();

  if (loaderData.onboarding) {
    return (
      <OnboardingWizard shop={loaderData.shop} settings={loaderData.settings} />
    );
  }

  return (
    <Dashboard
      stats={loaderData.stats}
      chartData={loaderData.chartData}
      recentActivity={loaderData.recentActivity}
      currency={loaderData.currency}
      smtpConfigured={loaderData.smtpConfigured}
    />
  );
}

export const headers: HeadersFunction = (headersArgs) =>
  boundary.headers(headersArgs);
