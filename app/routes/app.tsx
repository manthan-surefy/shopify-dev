// @ts-nocheck
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useLoaderData, useRouteError, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Shop } from "../lib/models.server";
import { syncOrdersFromShopify } from "../lib/sync-orders.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session, billing } = await authenticate.admin(request);

  // Save / refresh shop and plan in MongoDB
  try {
    await connectMongo();
    
    // Check active billing subscriptions from Shopify
    const billingCheck = await billing.check({
      plans: ["Pro Plan", "Elite Plan"],
      isTest: true,
    });

    let currentPlan = "free";
    if (billingCheck.hasActivePayment && billingCheck.appSubscriptions?.[0]) {
      const activeSubName = billingCheck.appSubscriptions[0].name;
      currentPlan = activeSubName === "Elite Plan" ? "elite" : activeSubName === "Pro Plan" ? "pro" : "free";
    }

    const existing = await Shop.findOne({ shop_domain: session.shop });

    if (!existing) {
      // First install — fetch shop info from Shopify and save
      const res = await admin.graphql(`#graphql
        query {
          shop {
            name
            email
            currencyCode
            ianaTimezone
            myshopifyDomain
          }
        }
      `);
      const { data } = await res.json();
      const s = data?.shop;

      await Shop.create({
        shop_domain:  session.shop,
        access_token: session.accessToken ?? "",
        currency:     s?.currencyCode,
        timezone:     s?.ianaTimezone,
        plan:         currentPlan,
      });
      console.log(`✅ New shop saved: ${session.shop} with plan ${currentPlan}`);

      // Import previous orders in the background (non-blocking)
      syncOrdersFromShopify(admin, session.shop).catch(console.error);
    } else {
      const updateFields: any = {};
      
      // Update access token if it changed
      if (existing.access_token !== session.accessToken) {
        updateFields.access_token = session.accessToken;
        updateFields.is_active = true;
      }
      
      // Sync subscription plan status if changed
      if (existing.plan !== currentPlan) {
        updateFields.plan = currentPlan;
      }

      if (Object.keys(updateFields).length > 0) {
        await Shop.updateOne(
          { shop_domain: session.shop },
          { $set: updateFields }
        );
        console.log(`🔄 Updated shop ${session.shop} fields:`, JSON.stringify(updateFields));
      }
    }
  } catch (err) {
    console.error("MongoDB shop save / billing sync error:", err);
  }

  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const isLoading = navigation.state === "loading";

  return (
    <AppProvider embedded apiKey={apiKey}>
      {isLoading && (
        <div style={{
          position: "fixed",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: "#f6f6f7", // Matches Shopify Admin light background color
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 999999,
        }}>
          <style>{`
            @keyframes app-spin {
              0% { transform: rotate(0deg); }
              100% { transform: rotate(360deg); }
            }
          `}</style>
          <div style={{
            border: "4px solid rgba(0, 128, 96, 0.1)",
            width: "48px",
            height: "48px",
            borderRadius: "50%",
            borderLeftColor: "#008060",
            animation: "app-spin 1s linear infinite",
          }} />
        </div>
      )}
      <s-app-nav>
        <s-link href="/app">Dashboard</s-link>
        <s-link href="/app/invoices">Invoices</s-link>
        <s-link href="/app/templates">Templates</s-link>
        <s-link href="/app/automation">Automation</s-link>   
        {/* <s-link href="/app/compliance">Compliance</s-link> */}
        {/* <s-link href="/app/b2b">B2B Companies</s-link> */}
        <s-link href="/app/pricing">Pricing</s-link>
        <s-link href="/app/settings">Settings</s-link>
      </s-app-nav>
      <Outlet />
    </AppProvider>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
