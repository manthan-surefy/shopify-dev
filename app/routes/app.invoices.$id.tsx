// @ts-nocheck
import type { LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useFetcher } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Order, Invoice, Shop } from "../lib/models.server";
import { generateInvoiceForOrder, sendInvoiceEmailForInvoice } from "../lib/generate-invoice.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  const order = await Order.findOne({ _id: params.id, shop_domain: session.shop }).lean<any>();
  if (!order) throw new Response("Order not found", { status: 404 });

  const [invoices, shop] = await Promise.all([
    Invoice.find({
      shop_domain: session.shop,
      shopify_order_id: order.shopify_order_id,
    })
      .sort({ createdAt: -1 })
      .lean<any[]>(),
    Shop.findOne({ shop_domain: session.shop }).select("plan").lean<any>(),
  ]);

  // Find all orders in the same calendar month as this order, sorted by created_at ascending
  const orderDate = new Date(order.created_at);
  const startOfMonth = new Date(orderDate.getFullYear(), orderDate.getMonth(), 1);
  const endOfMonth = new Date(orderDate.getFullYear(), orderDate.getMonth() + 1, 0, 23, 59, 59, 999);

  const monthlyOrders = await Order.find({
    shop_domain: session.shop,
    created_at: { $gte: startOfMonth, $lte: endOfMonth }
  })
    .sort({ created_at: 1 })
    .select("_id")
    .lean();

  const index = monthlyOrders.findIndex(o => String(o._id) === String(order._id));

  const plan = shop?.plan || "free";
  const PLAN_LIMITS: Record<string, number> = {
    free: 20,
    pro: 100,
    elite: 500,
  };
  const planLimit = PLAN_LIMITS[plan] ?? 20;
  const isLimitExceeded = index !== -1 && index >= planLimit;
  const usageCount = monthlyOrders.length;

  return {
    order: JSON.parse(JSON.stringify(order)),
    invoices: JSON.parse(JSON.stringify(invoices)),
    appUrl: (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, ""),
    plan,
    planLimit,
    usageCount,
    isLimitExceeded,
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  const order = await Order.findOne({ _id: params.id, shop_domain: session.shop });
  if (!order) throw new Response("Order not found", { status: 404 });

  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "generate" || intent === "regenerate") {
    await generateInvoiceForOrder({
      shopDomain: session.shop,
      orderId: order.shopify_order_id,
      force: intent === "regenerate",
      bypassLimit: false,
    });
  }

  if (intent === "send") {
    const invoice = await Invoice.findOne({
      shop_domain: session.shop,
      shopify_order_id: order.shopify_order_id,
      is_credit_note: false,
    }).sort({ createdAt: -1 });
    const shop = await Shop.findOne({ shop_domain: session.shop });
    if (invoice && shop) await sendInvoiceEmailForInvoice(invoice, shop);
  }

  return { ok: true };
};

export default function InvoiceDetail() {
  const { order, invoices, appUrl, plan, planLimit, usageCount, isLimitExceeded } = useLoaderData<typeof loader>();
  const fetcher = useFetcher();

  const invoice = invoices.find((i: any) => !i.is_credit_note);
  const creditNotes = invoices.filter((i: any) => i.is_credit_note);

  const statusTone = (s: string) =>
    ({ sent: "success", generated: "info", failed: "critical" }) as Record<string, any>;

  return (
    <s-page heading={`Order ${order.order_name}`} backAction={{ content: "Invoices", url: "/app/invoices" }}>
      <s-section heading="Order">
        <s-paragraph>{order.customer_name} — {order.customer_email}</s-paragraph>
        <s-paragraph>
          {order.total_price} {order.currency} · Payment: {order.financial_status} · Fulfillment: {order.fulfillment_status || "n/a"}
        </s-paragraph>
      </s-section>

      <s-section heading="Invoice">
        {isLimitExceeded ? (
          <s-stack direction="block" gap="base">
            <s-text tone="critical"><strong>Plan limit reached:</strong> This order exceeds your active plan limit of {planLimit} invoices under the {plan} plan. Please upgrade your subscription to download or print this document.</s-text>
            <s-button disabled>Download / Print Disabled</s-button>
          </s-stack>
        ) : !invoice ? (
          <fetcher.Form method="post">
            <input type="hidden" name="intent" value="generate" />
            <s-button submit>Generate invoice</s-button>
          </fetcher.Form>
        ) : (
          <s-stack direction="block" gap="base">
            <s-paragraph>Number: {invoice.invoice_number}</s-paragraph>
            <s-stack direction="inline" gap="tight">
              <s-badge tone={statusTone(invoice.status)[invoice.status] || "default"}>{invoice.status}</s-badge>
              {invoice.regenerated_count > 0 && (
                <s-text tone="subdued">regenerated {invoice.regenerated_count}×</s-text>
              )}
            </s-stack>
            <s-link href={`${appUrl}/download/invoice/${invoice.download_token}?download=true`} target="_blank">
              Download PDF
            </s-link>
            <s-stack direction="inline" gap="base">
              <fetcher.Form method="post">
                <input type="hidden" name="intent" value="send" />
                <s-button submit>{invoice.status === "sent" ? "Resend email" : "Send email"}</s-button>
              </fetcher.Form>
              <fetcher.Form method="post">
                <input type="hidden" name="intent" value="regenerate" />
                <s-button submit variant="secondary">Regenerate PDF</s-button>
              </fetcher.Form>
            </s-stack>
          </s-stack>
        )}
      </s-section>

      {creditNotes.length > 0 && (
        <s-section heading="Credit notes">
          <s-stack direction="block" gap="tight">
            {creditNotes.map((cn: any) => (
              <s-stack direction="inline" gap="base" key={cn._id}>
                <s-text>{cn.invoice_number}</s-text>
                <s-badge tone={statusTone(cn.status)[cn.status] || "default"}>{cn.status}</s-badge>
                <s-link href={`${appUrl}/download/invoice/${cn.download_token}?download=true`} target="_blank">
                  Download
                </s-link>
              </s-stack>
            ))}
          </s-stack>
        </s-section>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
