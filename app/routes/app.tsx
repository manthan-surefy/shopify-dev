import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Shop } from "../lib/models.server";
import { syncOrdersFromShopify } from "../lib/sync-orders.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);

  // Save / refresh shop in MongoDB on every install or re-auth
  try {
    await connectMongo();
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
      });
      console.log(`✅ New shop saved: ${session.shop}`);

      // Import previous orders in the background (non-blocking)
      syncOrdersFromShopify(admin, session.shop).catch(console.error);
    } else {
      // Update access token if it changed
      if (existing.access_token !== session.accessToken) {
        await Shop.updateOne(
          { shop_domain: session.shop },
          { $set: { access_token: session.accessToken, is_active: true } }
        );
      }
    }
  } catch (err) {
    console.error("MongoDB shop save error:", err);
  }

  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();
  return (
    <AppProvider embedded apiKey={apiKey}>
      <s-app-nav>
        <s-link href="/app">Dashboard</s-link>
        <s-link href="/app/invoices">Invoices</s-link>
        <s-link href="/app/templates">Templates</s-link>
        <s-link href="/app/automation">Automation</s-link>
        <s-link href="/app/compliance">Compliance</s-link>
        <s-link href="/app/b2b">B2B Companies</s-link>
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
