import { Order } from "./models.server";

/**
 * Fetches orders from Shopify GraphQL and upserts them into MongoDB.
 * Safe to call repeatedly — existing orders are left untouched
 * ($setOnInsert), so this can be used both for the one-time backfill
 * on install and as an on-demand "Sync now" action.
 */
export async function syncOrdersFromShopify(admin: any, shop: string, { maxOrders = 500 } = {}): Promise<{ totalSeen: number; totalInserted: number }> {
  let cursor: string | null = null;
  let totalSeen = 0;
  let totalInserted = 0;

  do {
    const res: any = await admin.graphql(
      `#graphql
      query GetOrders($cursor: String) {
        orders(first: 50, after: $cursor, sortKey: CREATED_AT, reverse: true) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            name
            orderNumber: number
            displayFinancialStatus
            displayFulfillmentStatus
            currencyCode
            subtotalPriceSet { shopMoney { amount } }
            totalTaxSet { shopMoney { amount } }
            totalDiscountsSet { shopMoney { amount } }
            totalShippingPriceSet { shopMoney { amount } }
            currentTotalPriceSet { shopMoney { amount } }
            email
            createdAt
            processedAt
            customer { firstName lastName email }
            billingAddress {
              name company address1 address2
              city province zip country countryCodeV2 phone
            }
            shippingAddress {
              name company address1 address2
              city province zip country countryCodeV2 phone
            }
            lineItems(first: 50) {
              nodes {
                id title variantTitle sku quantity
                originalUnitPriceSet { shopMoney { amount } }
                discountedTotalSet { shopMoney { amount } }
              }
            }
          }
        }
      }`,
      { variables: { cursor } },
    );

    const { data }: any = await res.json();
    const orders = data?.orders?.nodes ?? [];
    const pageInfo: any = data?.orders?.pageInfo;

    const docs = orders.map((o: any) => ({
      shop_domain:          shop,
      shopify_order_id:     o.id.replace("gid://shopify/Order/", ""),
      order_number:         String(o.orderNumber),
      order_name:           o.name,
      financial_status:     o.displayFinancialStatus?.toLowerCase(),
      fulfillment_status:   o.displayFulfillmentStatus?.toLowerCase() ?? null,
      currency:             o.currencyCode,
      subtotal_price:       o.subtotalPriceSet?.shopMoney?.amount,
      total_tax:            o.totalTaxSet?.shopMoney?.amount,
      total_discounts:      o.totalDiscountsSet?.shopMoney?.amount,
      total_shipping:       o.totalShippingPriceSet?.shopMoney?.amount,
      total_price:          o.currentTotalPriceSet?.shopMoney?.amount,
      customer_name:        o.billingAddress?.name ?? `${o.customer?.firstName ?? ""} ${o.customer?.lastName ?? ""}`.trim(),
      customer_email:       o.email || o.customer?.email,
      billing_address:      o.billingAddress ? {
        name: o.billingAddress.name,
        company: o.billingAddress.company,
        address1: o.billingAddress.address1,
        address2: o.billingAddress.address2,
        city: o.billingAddress.city,
        province: o.billingAddress.province,
        zip: o.billingAddress.zip,
        country: o.billingAddress.country,
        country_code: o.billingAddress.countryCodeV2,
        phone: o.billingAddress.phone,
      } : null,
      shipping_address:     o.shippingAddress ? {
        name: o.shippingAddress.name,
        company: o.shippingAddress.company,
        address1: o.shippingAddress.address1,
        address2: o.shippingAddress.address2,
        city: o.shippingAddress.city,
        province: o.shippingAddress.province,
        zip: o.shippingAddress.zip,
        country: o.shippingAddress.country,
        country_code: o.shippingAddress.countryCodeV2,
        phone: o.shippingAddress.phone,
      } : null,
      line_items:           o.lineItems?.nodes?.map((li: any) => ({
        id: li.id,
        title: li.title,
        variant_title: li.variantTitle,
        sku: li.sku,
        quantity: li.quantity,
        price: li.originalUnitPriceSet?.shopMoney?.amount,
        total: li.discountedTotalSet?.shopMoney?.amount,
      })),
      created_at:           o.createdAt,
      processed_at:         o.processedAt,
      invoice_status:       "pending",
    }));

    for (const doc of docs) {
      const result = await Order.findOneAndUpdate(
        { shop_domain: shop, shopify_order_id: doc.shopify_order_id },
        { $setOnInsert: doc },
        { upsert: true, new: false },
      );
      // findOneAndUpdate returns null (pre-update doc) only when it inserted a new one
      if (!result) totalInserted += 1;
    }

    totalSeen += docs.length;
    cursor = pageInfo?.hasNextPage ? pageInfo.endCursor : null;

    if (totalSeen >= maxOrders) break;
  } while (cursor);

  console.log(`✅ Synced ${totalSeen} orders for ${shop} (${totalInserted} new)`);
  return { totalSeen, totalInserted };
}