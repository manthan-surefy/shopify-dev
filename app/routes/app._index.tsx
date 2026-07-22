import type {
  LoaderFunctionArgs,
  ActionFunctionArgs,
  HeadersFunction,
} from "react-router";
import { useState, useEffect } from "react";
import { useLoaderData, useFetcher, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Order, Shop, ShopSettings, Invoice } from "../lib/models.server";
import { syncOrdersFromShopify } from "../lib/sync-orders.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  let shop = await Shop.findOne({ shop_domain: session.shop }).lean<any>();
  const settings = await ShopSettings.findOne({
    shop_domain: session.shop,
  }).lean<any>();

  if (!shop?.onboarding_completed) {
    let needsUpdate = false;
    const updates: any = {};

    // Auto-detect step 3: Configure store details (when legal_name and address1 exist)
    if (!shop?.onboarding_step_3 && shop?.legal_name && shop?.address1) {
      updates.onboarding_step_3 = true;
      needsUpdate = true;
    }

    // Auto-detect step 2: Customizations (when template_customizations has values)
    if (!shop?.onboarding_step_2 && settings?.template_customizations && settings.template_customizations.size > 0) {
      updates.onboarding_step_2 = true;
      needsUpdate = true;
    }

    // Auto-detect step 4: Pricing upgraded (when plan is not free)
    if (!shop?.onboarding_step_4 && shop?.plan && shop.plan !== "free") {
      updates.onboarding_step_4 = true;
      needsUpdate = true;
    }

    if (needsUpdate) {
      await Shop.updateOne({ shop_domain: session.shop }, { $set: updates });
      shop = await Shop.findOne({ shop_domain: session.shop }).lean<any>();
    }

    // Auto-complete onboarding if all 4 steps are complete
    if (shop?.onboarding_step_1 && shop?.onboarding_step_2 && shop?.onboarding_step_3 && shop?.onboarding_step_4) {
      await Shop.updateOne({ shop_domain: session.shop }, { $set: { onboarding_completed: true } });
      shop.onboarding_completed = true;
    }
  }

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
  // const validationWarnings = await Order.countDocuments({
  //   shop_domain: session.shop,
  //   $or: [
  //     { customer_email: "" },
  //     { customer_email: null },
  //     { "billing_address.address1": "" },
  //     { "billing_address.address1": null },
  //   ],
  // });

  // 6. Draft Invoices
  // const draftInvoices = await Order.countDocuments({
  //   shop_domain: session.shop,
  //   invoice_status: "pending",
  // });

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
    const docName = inv.is_credit_note ? "Refund Credit Note" : "Invoice PDF";
    
    // 1. Generation Activity
    activities.push({
      id: `gen-${inv._id}`,
      message: `${inv.invoice_number} (${docName}) generated successfully`,
      type: "generated",
      date: new Date(inv.pdf_generated_at || inv.createdAt || time),
    });

    // 2. Email Sending Activity
    if (inv.email_status === "failed") {
      activities.push({
        id: `email-failed-${inv._id}`,
        message: `${inv.invoice_number} email sending failed to ${inv.customer_email || "customer"}`,
        type: "failed",
        date: new Date(time),
      });
    } else if (inv.status === "sent" || inv.email_status === "sent") {
      activities.push({
        id: `email-sent-${inv._id}`,
        message: `${inv.invoice_number} email sent to ${inv.customer_email || "customer"}`,
        type: "sent",
        date: new Date(inv.email_sent_at || time),
      });
    } else if (inv.email_status === "pending") {
      activities.push({
        id: `email-pending-${inv._id}`,
        message: `${inv.invoice_number} email pending for ${inv.customer_email || "customer"}`,
        type: "pending",
        date: new Date(time),
      });
    }

    // 3. Download Activity
    if (inv.download_count > 0) {
      activities.push({
        id: `download-${inv._id}-${inv.download_count}`,
        message: `${inv.invoice_number} (${inv.is_credit_note ? "Refund" : "Invoice"}) downloaded by customer (${inv.download_count}x)`,
        type: "downloaded",
        date: new Date(time),
      });
    }
  });

  // 4. Process Orders (New order received, or imported Shopify orders)
  recentOrders.forEach((o) => {
    activities.push({
      id: `order-received-${o._id}`,
      message: `Order ${o.order_name} received from Shopify (Total: ${o.total_price} ${o.currency || "USD"})`,
      type: o.invoice_status === "pending" ? "pending" : "order",
      date: new Date(o.createdAt),
    });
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
          onboarding_completed: true,
          onboarding_step_1: true,
          onboarding_step_2: true,
          onboarding_step_3: true,
          onboarding_step_4: true,
        },
      },
    );
    return { ok: true, intent };
  }

  if (intent === "complete-onboarding-step") {
    const stepNum = form.get("step");
    if (stepNum) {
      await Shop.findOneAndUpdate(
        { shop_domain: session.shop },
        {
          $set: {
            [`onboarding_step_${stepNum}`]: true,
          },
        },
      );
    }
    return { ok: true, intent };
  }

  return { ok: false };
};

// ─────────────────────────────────────────────────────────────────────────
// Onboarding wizard
// ─────────────────────────────────────────────────────────────────────────

function OnboardingWizard({ shop, settings }: { shop: any; settings: any }) {
  const fetcher = useFetcher<typeof action>();
  const navigate = useNavigate();

  const steps = [
    {
      num: 1,
      title: "Select the template that fits your invoice style",
      description: "Templates allow you to craft invoices that fit your business needs. Present a professional image that impresses your customers.",
      buttonText: "Select template",
      link: "/app/templates",
      completed: shop.onboarding_step_1 === true,
    },
    {
      num: 2,
      title: "Edit your selected invoice template",
      description: "Customize the fonts, colors, and layout of your selected template to match your brand style.",
      buttonText: "Edit template",
      link: "/app/templates",
      completed: shop.onboarding_step_2 === true,
    },
    {
      num: 3,
      title: "Configure your store's information and language",
      description: "Set up your business name, address, tax details, and select your preferred language.",
      buttonText: "Configure store",
      link: "/app/settings",
      completed: shop.onboarding_step_3 === true,
    },
    {
      num: 4,
      title: "Select your pricing plan",
      description: "Choose the plan that fits your business volume. Start free or upgrade for professional automation features.",
      buttonText: "View pricing plans",
      link: "/app/pricing",
      completed: shop.onboarding_step_4 === true,
    },
  ];

  const completedCount = steps.filter(s => s.completed).length;
  const progressPercent = Math.round((completedCount / 4) * 100);
  const activeStep = steps.find(s => !s.completed)?.num || 5;

  const handleSkipAll = () => {
    const fd = new FormData();
    fd.set("intent", "complete-onboarding");
    fetcher.submit(fd, { method: "post" });
  };

  const handleStepClick = (stepNum: number, link: string) => {
    if (stepNum === 1) {
      const fd = new FormData();
      fd.set("intent", "complete-onboarding-step");
      fd.set("step", "1");
      fetcher.submit(fd, { method: "post" });
    }
    if (stepNum === 4) {
      const fd = new FormData();
      fd.set("intent", "complete-onboarding-step");
      fd.set("step", "4");
      fetcher.submit(fd, { method: "post" });
    }
    navigate(link);
  };

  return (
    <div style={{ padding: "40px 24px", fontFamily: "Inter, -apple-system, sans-serif", background: "#f6f6f7", minHeight: "100vh" }}>
      <h1 style={{ fontSize: "28px", fontWeight: 700, color: "#1a1a1a", textAlign: "center", marginBottom: "32px" }}>
        Welcome to Invoice-builder
      </h1>

      <div style={{
        background: "#fff",
        borderRadius: "12px",
        border: "1px solid #e3e8ec",
        boxShadow: "0 4px 12px rgba(0, 0, 0, 0.03)",
        maxWidth: "760px",
        margin: "0 auto",
        padding: "32px",
        position: "relative"
      }}>
        {/* Step Guide Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "20px" }}>
          <div>
            <h2 style={{ fontSize: "16px", fontWeight: 700, color: "#1a1a1a", margin: 0, marginBottom: "4px" }}>Step guide</h2>
            <p style={{ fontSize: "14px", color: "#637381", margin: 0 }}>Follow this streamlined guide to quickly and easily set up your invoices.</p>
          </div>
        </div>

        {/* Progress Bar and Skip buttons */}
        <div style={{ 
          display: "flex", 
          alignItems: "center", 
          flexWrap: "wrap",
          gap: "12px",
          paddingBottom: "24px", 
          borderBottom: "1px solid #f0f2f4",
          marginBottom: "16px" 
        }}>
          <span style={{ fontSize: "13px", fontWeight: 600, color: "#212b36" }}>
            Step {completedCount} of 4 tasks complete
          </span>
          <div style={{ 
            height: "8px", 
            width: "240px", 
            background: "#e3e8ec", 
            borderRadius: "4px", 
            overflow: "hidden", 
            margin: "0 8px" 
          }}>
            <div style={{ 
              height: "100%", 
              width: `${progressPercent}%`, 
              background: "#16a34a", 
              borderRadius: "4px",
              transition: "width 0.3s ease" 
            }} />
          </div>
          <button
            onClick={handleSkipAll}
            disabled={fetcher.state !== "idle"}
            style={{
              padding: "6px 14px",
              border: "1px solid #babfc3",
              borderRadius: "6px",
              background: "#fff",
              color: "#212b36",
              fontSize: "12px",
              fontWeight: 600,
              cursor: "pointer",
              marginLeft: "auto",
              boxShadow: "0 1px 0 rgba(0,0,0,0.05)"
            }}
          >
            Skip all
          </button>
        </div>

        {/* Task Items list */}
        <div style={{ display: "flex", flexDirection: "column" }}>
          {steps.map((s) => {
            const isStepActive = s.num === activeStep;
            return (
              <div key={s.num} style={{ 
                display: "flex", 
                gap: "16px", 
                padding: "20px 0", 
                borderBottom: s.num === 4 ? "none" : "1px solid #f0f2f4"
              }}>
                {/* Left Part: Status Icon */}
                <div style={{ flexShrink: 0, marginTop: "2px" }}>
                  {s.completed ? (
                    <div style={{ 
                      width: "22px", 
                      height: "22px", 
                      borderRadius: "50%", 
                      background: "#16a34a", 
                      color: "#fff", 
                      display: "flex", 
                      alignItems: "center", 
                      justifyContent: "center", 
                      fontSize: "12px",
                      fontWeight: "bold" 
                    }}>
                      ✓
                    </div>
                  ) : (
                    <div style={{ 
                      width: "22px", 
                      height: "22px", 
                      borderRadius: "50%", 
                      border: "2px dashed #919eab", 
                      boxSizing: "border-box" 
                    }} />
                  )}
                </div>

                {/* Right Part: Content */}
                <div style={{ flexGrow: 1 }}>
                  <h3 style={{ 
                    fontSize: "15px", 
                    fontWeight: 600, 
                    color: s.completed ? "#637381" : "#212b36", 
                    margin: 0,
                    textDecoration: s.completed ? "line-through" : "none"
                  }}>
                    {s.num}. {s.title}
                  </h3>

                  {isStepActive && (
                    <div style={{ 
                      marginTop: "8px"
                    }}>
                      <p style={{ fontSize: "13px", color: "#637381", margin: 0, lineHeight: "1.5" }}>
                        {s.description}
                      </p>
                      <button
                        onClick={() => handleStepClick(s.num, s.link)}
                        style={{
                          marginTop: "12px",
                          padding: "8px 16px",
                          background: "#212b36",
                          color: "#fff",
                          border: "none",
                          borderRadius: "6px",
                          fontWeight: 600,
                          fontSize: "13px",
                          cursor: "pointer",
                          boxShadow: "0 1px 0 rgba(0,0,0,0.08)"
                        }}
                      >
                        {s.buttonText}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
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
  
  const width = 710;
  const height = 310;
  const chartHeight = height - 15 - 25; // 15px top spacing, 25px bottom spacing for X-axis labels

  const getX = (index: number) => (index / 4) * width;
  const getY = (val: number) => height - 25 - (val / maxVal) * chartHeight;

  const getCurvePath = (key: 'generated' | 'sent' | 'failed') => {
    if (chartData.length === 0) return "";
    let path = `M ${getX(0)} ${getY(chartData[0][key])}`;
    for (let i = 0; i < chartData.length - 1; i++) {
      const x0 = getX(i);
      const y0 = getY(chartData[i][key]);
      const x1 = getX(i + 1);
      const y1 = getY(chartData[i + 1][key]);
      const dx = (x1 - x0) / 3;
      path += ` C ${x0 + dx} ${y0}, ${x1 - dx} ${y1}, ${x1} ${y1}`;
    }
    return path;
  };

  const getAreaPath = (key: 'generated' | 'sent' | 'failed') => {
    const curve = getCurvePath(key);
    if (!curve) return "";
    const lastIdx = chartData.length - 1;
    const bottomLimit = height - 25;
    return `${curve} L ${getX(lastIdx)} ${bottomLimit} L ${getX(0)} ${bottomLimit} Z`;
  };

  const gridRatios = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div style={{ width: "100%", overflowX: "auto" }}>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} style={{ display: "block", overflow: "visible" }}>
        <defs>
          <linearGradient id="grad-generated" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#14b8a6" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#14b8a6" stopOpacity="0.00" />
          </linearGradient>
          <linearGradient id="grad-sent" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22c55e" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#22c55e" stopOpacity="0.00" />
          </linearGradient>
          <linearGradient id="grad-failed" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ef4444" stopOpacity="0.15" />
            <stop offset="100%" stopColor="#ef4444" stopOpacity="0.00" />
          </linearGradient>
          <filter id="shadow" x="-5%" y="-5%" width="110%" height="110%">
            <feDropShadow dx="0" dy="2" stdDeviation="1.5" floodOpacity="0.08" />
          </filter>
        </defs>

        {/* Grid lines & Y labels */}
        {gridRatios.map((ratio, i) => {
          const y = height - 25 - ratio * chartHeight;
          const val = Math.round(ratio * maxVal);
          return (
            <g key={i}>
              <line 
                x1={0} 
                y1={y} 
                x2={width} 
                y2={y} 
                stroke="#f1f5f9" 
                strokeWidth="1" 
                strokeDasharray={ratio === 0 ? "none" : "3 3"} 
              />
              <text 
                x={12} 
                y={y - 6} 
                textAnchor="start" 
                fontSize="9" 
                fill="#94a3b8" 
                opacity="0.8"
                fontWeight="600"
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* Area gradients under the curves */}
        <path d={getAreaPath('generated')} fill="url(#grad-generated)" />
        <path d={getAreaPath('sent')} fill="url(#grad-sent)" />
        <path d={getAreaPath('failed')} fill="url(#grad-failed)" />

        {/* Generated (Teal) curve line & dots */}
        <path 
          d={getCurvePath('generated')} 
          fill="none" 
          stroke="#14b8a6" 
          strokeWidth="3" 
          strokeLinecap="round" 
          strokeLinejoin="round" 
          filter="url(#shadow)"
        />
        {chartData.map((d, i) => (
          <circle 
            key={`gen-${i}`} 
            cx={getX(i)} 
            cy={getY(d.generated)} 
            r="4.5" 
            fill="#14b8a6" 
            stroke="#fff" 
            strokeWidth="2" 
            filter="url(#shadow)"
          />
        ))}

        {/* Sent (Green) curve line & dots */}
        <path 
          d={getCurvePath('sent')} 
          fill="none" 
          stroke="#22c55e" 
          strokeWidth="3" 
          strokeLinecap="round" 
          strokeLinejoin="round" 
          filter="url(#shadow)"
        />
        {chartData.map((d, i) => (
          <circle 
            key={`sent-${i}`} 
            cx={getX(i)} 
            cy={getY(d.sent)} 
            r="4.5" 
            fill="#22c55e" 
            stroke="#fff" 
            strokeWidth="2" 
            filter="url(#shadow)"
          />
        ))}

        {/* Failed (Red) curve line & dots */}
        <path 
          d={getCurvePath('failed')} 
          fill="none" 
          stroke="#ef4444" 
          strokeWidth="3" 
          strokeLinecap="round" 
          strokeLinejoin="round" 
          filter="url(#shadow)"
        />
        {chartData.map((d, i) => (
          <circle 
            key={`fail-${i}`} 
            cx={getX(i)} 
            cy={getY(d.failed)} 
            r="4.5" 
            fill="#ef4444" 
            stroke="#fff" 
            strokeWidth="2" 
            filter="url(#shadow)"
          />
        ))}

        {/* X labels */}
        {chartData.map((d, i) => (
          <text 
            key={`lbl-${i}`} 
            x={i === 0 ? getX(i) + 12 : i === 4 ? getX(i) - 12 : getX(i)} 
            y={height - 8} 
            textAnchor={i === 0 ? "start" : i === 4 ? "end" : "middle"} 
            fontSize="9.5" 
            fill="#94a3b8" 
            fontWeight="600"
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
      case "order":
        return {
          bg: "#f5f3ff",
          color: "#7c3aed",
          svg: (
            <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M10 2a4 4 0 00-4 4v1h8V6a4 4 0 00-4-4zm3 5V6a3 3 0 00-6 0v1H3v11a2 2 0 002 2h10a2 2 0 002-2V7h-4z" clipRule="evenodd" />
            </svg>
          )
        };
      case "pending":
        return {
          bg: "#fff7ed",
          color: "#ea580c",
          svg: (
            <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.8 2.8a1 1 0 101.414-1.414L11 9.586V6z" clipRule="evenodd" />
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
      title: "Email Failed Invoices",
      value: formatValue(stats.failedInvoices.current),
      footer: <TrendIndicator current={stats.failedInvoices.current} previous={stats.failedInvoices.previous} inverse />
    },
    {
      title: "Downloaded",
      value: formatValue(stats.downloaded.current),
      footer: <TrendIndicator current={stats.downloaded.current} previous={stats.downloaded.previous} />
    },
    // {
    //   title: "Validation Warnings",
    //   value: formatValue(stats.validationWarnings),
    //   footer: <a href="/app/invoices?status=failed" style={{ color: "#1b50c2", fontSize: 13, fontWeight: 600, textDecoration: "none" }}>View details</a>
    // },
    // {
    //   title: "Draft Invoices",
    //   value: formatValue(stats.draftInvoices),
    //   footer: <a href="/app/invoices?status=pending" style={{ color: "#1b50c2", fontSize: 13, fontWeight: 600, textDecoration: "none" }}>View drafts</a>
    // },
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
        .chart-card-hover:hover {
          transform: translateY(-0px);
          box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.04), 0 4px 6px -2px rgba(0, 0, 0, 0.02), 0 0 0 1px rgba(0,0,0,0.01) !important;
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
          {(syncFetcher.data as any).totalSeen === 0
            ? "Sync ran successfully but found 0 new orders in Shopify."
            : `Successfully synced ${(syncFetcher.data as any).totalSeen} orders (${(syncFetcher.data as any).totalInserted} new).`}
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

      {/* Bottom Section: Chart */}
      <div style={{ marginTop: 24 }}>
        {/* Chart Card */}
        <div style={{
          background: "#ffffff",
          border: "1px solid #e5e7eb",
          borderRadius: 16,
          padding: "24px 28px",
          boxShadow: "0 4px 6px -1px rgba(0,0,0,0.02), 0 2px 4px -1px rgba(0,0,0,0.02), 0 0 0 1px rgba(0,0,0,0.01)",
          transition: "transform 0.2s ease, box-shadow 0.2s ease",
        }} className="chart-card-hover">
          <div style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            marginBottom: 24,
            flexWrap: "wrap",
            gap: 12
          }}>
            <div>
              <h3 style={{
                fontSize: 16,
                fontWeight: 600,
                color: "#111827",
                margin: "0 0 4px 0"
              }}>
                Invoices Over Time
              </h3>
              <p style={{
                fontSize: 12,
                color: "#6b7280",
                margin: 0
              }}>
                Daily volume of generated, sent, and failed documents.
              </p>
            </div>

            {/* Legend Pills */}
            <div style={{
              display: "flex",
              gap: 8,
              alignItems: "center"
            }}>
              <div style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11,
                fontWeight: 600,
                color: "#0f766e",
                background: "#f0fdfa",
                padding: "4px 10px",
                borderRadius: 9999,
                border: "1px solid #ccfbf1"
              }}>
                <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#14b8a6", display: "inline-block" }} />
                Generated
              </div>
              <div style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11,
                fontWeight: 600,
                color: "#15803d",
                background: "#f0fdf4",
                padding: "4px 10px",
                borderRadius: 9999,
                border: "1px solid #dcfce7"
              }}>
                <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#22c55e", display: "inline-block" }} />
                Sent
              </div>
              <div style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11,
                fontWeight: 600,
                color: "#b91c1c",
                background: "#fef2f2",
                padding: "4px 10px",
                borderRadius: 9999,
                border: "1px solid #fee2e2"
              }}>
                <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#ef4444", display: "inline-block" }} />
                Failed
              </div>
            </div>
          </div>

          <div style={{
            margin: "0 -28px -24px -28px",
            overflow: "hidden",
            borderBottomLeftRadius: 16,
            borderBottomRightRadius: 16,
          }}>
            <InvoicesChart chartData={chartData} />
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
