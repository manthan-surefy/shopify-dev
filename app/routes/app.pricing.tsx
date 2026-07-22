// @ts-nocheck
import type { MetaFunction, LoaderFunctionArgs, ActionFunctionArgs } from "react-router";
import { Form, useLoaderData, useNavigation, useActionData } from "react-router";
import { useEffect } from "react";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Shop, Invoice } from "../lib/models.server";

const PRO_PLAN = "Pro Plan";
const ELITE_PLAN = "Elite Plan";

export const meta: MetaFunction = () => {
  return [{ title: "Pricing & Plans · Invoice Builder" }];
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, billing } = await authenticate.admin(request);
  
  await connectMongo();
  const shopData = await Shop.findOne({ shop_domain: session.shop });

  // Check active billing subscriptions from Shopify
  const billingCheck = await billing.check({
    plans: [PRO_PLAN, ELITE_PLAN],
    isTest: true,
  });

  console.log(`[Pricing Loader] MongoDB plan: ${shopData?.plan}, billingCheck:`, JSON.stringify(billingCheck, null, 2));

  let shopPlan = shopData?.plan || "free";
  if (billingCheck.hasActivePayment && billingCheck.appSubscriptions?.[0]) {
    const activeSub = billingCheck.appSubscriptions[0].name;
    const mappedPlan = activeSub === ELITE_PLAN ? "elite" : activeSub === PRO_PLAN ? "pro" : "free";
    if (shopPlan !== mappedPlan) {
      await Shop.updateOne({ shop_domain: session.shop }, { $set: { plan: mappedPlan } });
      shopPlan = mappedPlan;
      console.log(`[Pricing Loader Sync] Updated MongoDB plan for ${session.shop} from "${shopData?.plan}" to "${mappedPlan}"`);
    }
  } else if (!billingCheck.hasActivePayment && shopPlan !== "free") {
    await Shop.updateOne({ shop_domain: session.shop }, { $set: { plan: "free" } });
    shopPlan = "free";
    console.log(`[Pricing Loader Sync] Reset MongoDB plan for ${session.shop} to "free"`);
  }

  // Calculate current month's invoice usage
  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);

  const usageCount = await Invoice.countDocuments({
    shop_domain: session.shop,
    is_credit_note: false,
    invoice_date: { $gte: startOfMonth },
  });

  return {
    shopPlan,
    hasActiveSub: billingCheck.hasActivePayment,
    activeSubName: billingCheck.appSubscriptions?.[0]?.name || null,
    activeSubId: billingCheck.appSubscriptions?.[0]?.id || null,
    usageCount,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { billing, session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent");
  const planName = formData.get("planName") as string;

  console.log(`[Pricing Action] Intent: ${intent}, Plan: ${planName}, Shop: ${session.shop}`);

  if (intent === "upgrade") {
    // Redirects user to Shopify subscription approval page
    try {
      console.log(`[Pricing Action] Triggering billing.request for plan: ${planName}`);
      const url = new URL(request.url);
      const host = url.searchParams.get("host") || "";
      // Shopify requires returnUrl to be HTTPS, which process.env.SHOPIFY_APP_URL is.
      const appUrl = process.env.SHOPIFY_APP_URL?.replace(/\/$/, "") || url.origin;
      const returnUrl = `${appUrl}/app/pricing?shop=${session.shop}&host=${encodeURIComponent(host)}`;
      console.log(`[Pricing Action] Constructed returnUrl: ${returnUrl}`);
      
      return await billing.request({
        plan: planName,
        isTest: true,
        returnUrl,
      });
    } catch (error) {
      console.error("[Pricing Action Error]: Failed to request billing:", error);
      // In Remix, if it is a Response (such as a redirect response), we inspect it for reauthorize URL
      if (error instanceof Response) {
        const reauthorizeUrl = error.headers.get("X-Shopify-API-Request-Failure-Reauthorize-Url");
        if (reauthorizeUrl) {
          console.log("[Pricing Action Error] Found reauthorizeUrl in headers:", reauthorizeUrl);
          return Response.json({ reauthorizeUrl });
        }
        console.log("[Pricing Action Error] Error is a Response without reauthorizeUrl. Status:", error.status);
        return error;
      }
      // Return error message in JSON format so the UI doesn't crash to "Handling response"
      return Response.json({ 
        error: error instanceof Error ? error.message : String(error)
      }, { status: 400 });
    }
  }

  if (intent === "cancel") {
    const billingCheck = await billing.check({
      plans: [PRO_PLAN, ELITE_PLAN],
      isTest: true,
    });

    console.log(`[Pricing Action: Cancel] billingCheck:`, JSON.stringify(billingCheck, null, 2));

    if (billingCheck.hasActivePayment) {
      const activeSubscriptionId = billingCheck.appSubscriptions[0].id;
      console.log(`[Pricing Action: Cancel] Cancelling subscription ID: ${activeSubscriptionId}`);
      // Cancel active subscription on Shopify
      const cancelRes = await billing.cancel({
        subscriptionId: activeSubscriptionId,
        isTest: true,
      });
      console.log(`[Pricing Action: Cancel] billing.cancel result:`, cancelRes);

      // Update local database status
      await connectMongo();
      const dbUpdate = await Shop.updateOne(
        { shop_domain: session.shop },
        { $set: { plan: "free" } }
      );
      console.log(`[Pricing Action: Cancel] MongoDB plan set to free. DB result:`, dbUpdate);
    } else {
      console.log(`[Pricing Action: Cancel] No active subscription found to cancel.`);
    }
  }

  return { ok: true };
};

export default function PricingPage() {
  const { shopPlan, hasActiveSub, activeSubName, usageCount } = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state !== "idle";
  const actionData = useActionData<typeof action>();

  useEffect(() => {
    if (actionData?.reauthorizeUrl) {
      console.log("[Pricing Page] Redirecting parent window to reauthorizeUrl:", actionData.reauthorizeUrl);
      window.top.location.href = actionData.reauthorizeUrl;
    }
  }, [actionData]);

  const getLimit = (plan: string) => {
    if (plan === "elite") return 500;
    if (plan === "pro") return 100;
    return 20;
  };

  const limit = getLimit(shopPlan);
  const percentage = Math.min(100, Math.round((usageCount / limit) * 100));

  return (
    <s-page heading="Plans & Billing">
      <style dangerouslySetInnerHTML={{ __html: styles }} />

      <div className="pricing-wrapper">
        {/* Monthly Usage Panel */}
        <div className="usage-card">
          <div className="usage-header">
            <div>
              <span className="usage-title">Monthly Document Usage</span>
              <p className="usage-subtitle">Resetting on the 1st of every month</p>
            </div>
            <div className="usage-badge" style={{ background: shopPlan !== "free" ? "#e3fcef" : "#f1f2f4", color: shopPlan !== "free" ? "#008060" : "#6d7175" }}>
              <span className="dot" style={{ backgroundColor: shopPlan !== "free" ? "#008060" : "#6d7175" }}></span>
              <span style={{ textTransform: "capitalize", fontWeight: "600" }}>{shopPlan} Plan</span>
            </div>
          </div>
          
          <div className="usage-progress-container">
            <div className="usage-metrics">
              <span><strong>{usageCount}</strong> of <strong>{limit}</strong> invoices generated</span>
              <span>{percentage}% Used</span>
            </div>
            <div className="progress-bar-bg">
              <div 
                className="progress-bar-fill" 
                style={{ 
                  width: `${percentage}%`,
                  background: percentage >= 90 ? "linear-gradient(90deg, #f87171, #ef4444)" : "linear-gradient(90deg, #34d399, #10b981)" 
                }}
              />
            </div>
          </div>
        </div>

        {/* Pricing Cards Grid */}
        <div className="pricing-grid">
          
          {/* Card 1: Free Plan */}
          <div className={`pricing-card ${shopPlan === "free" ? "active-plan-card" : ""}`}>
            <div className="card-header">
              <h3 className="plan-name">Free Plan</h3>
              <p className="plan-desc">For starters testing out their invoices</p>
              <div className="price-container">
                <span className="price-amount">$0</span>
                <span className="price-period">/ month</span>
              </div>
            </div>
            
            <div className="card-body">
              <ul className="features-list">
                <li>
                  <svg className="check-icon" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                  <span>Up to <strong>20</strong> invoices / month</span>
                </li>
                <li>
                  <svg className="check-icon" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                  <span>Standard PDF template</span>
                </li>
                <li>
                  <svg className="check-icon" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                  <span>Manual & bulk print up to <strong>20</strong> orders</span>
                </li>
              </ul>
            </div>

            <div className="card-footer">
              {shopPlan === "free" ? (
                <button className="plan-btn current-plan-btn" disabled>Active Plan</button>
              ) : (
                <span className="inactive-notice">Already Subscribed to a Premium Plan</span>
              )}
            </div>
          </div>

          {/* Card 2: Pro Plan */}
          <div className={`pricing-card featured-card ${activeSubName === PRO_PLAN ? "active-plan-card" : ""}`}>
            <div className="ribbon">POPULAR</div>
            <div className="card-header">
              <h3 className="plan-name">Pro Plan</h3>
              <p className="plan-desc">For growing brands seeking workflow speed</p>
              <div className="price-container">
                <span className="price-amount">$9</span>
                <span className="price-period">/ month</span>
              </div>
            </div>
            
            <div className="card-body">
              <ul className="features-list">
                <li>
                  <svg className="check-icon" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                  <span>Up to <strong>100</strong> invoices / month</span>
                </li>
                <li>
                  <svg className="check-icon" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                  <span>Premium invoice templates</span>
                </li>
                <li>
                  <svg className="check-icon" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                  <span>Automated email delivery</span>
                </li>
                <li>
                  <svg className="check-icon" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                  <span>Bulk print up to <strong>100</strong> orders at once</span>
                </li>
                <li>
                  <svg className="check-icon" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                  <span>Priority 24/7 Support</span>
                </li>
              </ul>
            </div>

            <div className="card-footer">
              <Form method="post">
                <input type="hidden" name="planName" value={PRO_PLAN} />
                {activeSubName === PRO_PLAN ? (
                  <>
                    <input type="hidden" name="intent" value="cancel" />
                    <button type="submit" className="plan-btn cancel-plan-btn" disabled={isSubmitting}>
                      {isSubmitting ? "Processing..." : "Cancel Subscription"}
                    </button>
                  </>
                ) : (
                  <>
                    <input type="hidden" name="intent" value="upgrade" />
                    <button type="submit" className="plan-btn upgrade-plan-btn" disabled={isSubmitting || activeSubName === PRO_PLAN}>
                      Upgrade to Pro
                    </button>
                  </>
                )}
              </Form>
            </div>
          </div>

          {/* Card 3: Elite Plan */}
          <div className={`pricing-card ${activeSubName === ELITE_PLAN ? "active-plan-card" : ""}`}>
            <div className="card-header">
              <h3 className="plan-name">Elite Plan</h3>
              <p className="plan-desc">For high volume merchants requiring scale</p>
              <div className="price-container">
                <span className="price-amount">$29</span>
                <span className="price-period">/ month</span>
              </div>
            </div>
            
            <div className="card-body">
              <ul className="features-list">
                <li>
                  <svg className="check-icon" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                  <span>Up to <strong>500</strong> invoices / month</span>
                </li>
                <li>
                  <svg className="check-icon" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                  <span>Bulk print up to <strong>500</strong> orders at once</span>
                </li>
                <li>
                  <svg className="check-icon" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                  <span>Full Automation & Webhook rules</span>
                </li>
                <li>
                  <svg className="check-icon" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                  <span>Dedicated support line</span>
                </li>
              </ul>
            </div>

            <div className="card-footer">
              <Form method="post">
                <input type="hidden" name="planName" value={ELITE_PLAN} />
                {activeSubName === ELITE_PLAN ? (
                  <>
                    <input type="hidden" name="intent" value="cancel" />
                    <button type="submit" className="plan-btn cancel-plan-btn" disabled={isSubmitting}>
                      {isSubmitting ? "Processing..." : "Cancel Subscription"}
                    </button>
                  </>
                ) : (
                  <>
                    <input type="hidden" name="intent" value="upgrade" />
                    <button type="submit" className="plan-btn upgrade-plan-btn" disabled={isSubmitting || activeSubName === ELITE_PLAN}>
                      Upgrade to Elite
                    </button>
                  </>
                )}
              </Form>
            </div>
          </div>

        </div>
      </div>
    </s-page>
  );
}

const styles = `
  .pricing-wrapper {
    max-width: 1000px;
    margin: 0 auto;
    padding: 16px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }

  /* Usage panel */
  .usage-card {
    background: #ffffff;
    border: 1px solid #e1e3e5;
    border-radius: 8px;
    padding: 24px;
    margin-bottom: 32px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  }

  .usage-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-bottom: 20px;
  }

  .usage-title {
    font-size: 16px;
    font-weight: 600;
    color: #1f2937;
  }

  .usage-subtitle {
    font-size: 13px;
    color: #6b7280;
    margin: 4px 0 0 0;
  }

  .usage-badge {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: 100px;
    font-size: 12px;
  }

  .usage-badge .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
  }

  .usage-progress-container {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .usage-metrics {
    display: flex;
    justify-content: space-between;
    font-size: 13px;
    color: #4b5563;
  }

  .progress-bar-bg {
    background-color: #f3f4f6;
    height: 10px;
    border-radius: 100px;
    overflow: hidden;
  }

  .progress-bar-fill {
    height: 100%;
    border-radius: 100px;
    transition: width 0.4s cubic-bezier(0.4, 0, 0.2, 1);
  }

  /* Plan cards grid */
  .pricing-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
    gap: 24px;
    align-items: stretch;
  }

  .pricing-card {
    background: #ffffff;
    border: 1px solid #e1e3e5;
    border-radius: 12px;
    padding: 32px 24px;
    display: flex;
    flex-direction: column;
    position: relative;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.02);
    transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease;
  }

  .pricing-card:hover {
    transform: translateY(-4px);
    box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.05), 0 4px 6px -2px rgba(0, 0, 0, 0.03);
    border-color: #cbd5e1;
  }

  .featured-card {
    border-color: #008060;
  }

  .featured-card:hover {
    border-color: #006e52;
  }

  .active-plan-card {
    border: 2.5px solid #008060 !important;
    background: linear-gradient(180deg, #f4faf7 0%, #ffffff 100%);
  }

  .ribbon {
    position: absolute;
    top: 16px;
    right: 16px;
    background-color: #008060;
    color: #ffffff;
    font-size: 11px;
    font-weight: 700;
    padding: 3px 8px;
    border-radius: 4px;
    letter-spacing: 0.5px;
  }

  .card-header {
    margin-bottom: 24px;
  }

  .plan-name {
    font-size: 20px;
    font-weight: 700;
    color: #111827;
    margin: 0;
  }

  .plan-desc {
    font-size: 13px;
    color: #6b7280;
    margin: 8px 0 20px 0;
    min-height: 36px;
  }

  .price-container {
    display: flex;
    align-items: baseline;
  }

  .price-amount {
    font-size: 36px;
    font-weight: 800;
    color: #111827;
  }

  .price-period {
    font-size: 14px;
    color: #6b7280;
    margin-left: 4px;
  }

  .card-body {
    flex-grow: 1;
    margin-bottom: 32px;
  }

  .features-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .features-list li {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    font-size: 13px;
    color: #4b5563;
  }

  .check-icon {
    width: 18px;
    height: 18px;
    color: #10b981;
    flex-shrink: 0;
    margin-top: 1px;
  }

  .card-footer {
    margin-top: auto;
  }

  /* Action buttons */
  .plan-btn {
    width: 100%;
    padding: 10px 16px;
    border-radius: 6px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 0.2s ease, border-color 0.2s ease, transform 0.1s ease;
    text-align: center;
    border: 1px solid transparent;
  }

  .plan-btn:active {
    transform: scale(0.98);
  }

  .current-plan-btn {
    background-color: #f1f2f4;
    color: #8c9196;
    border-color: #e1e3e5;
    cursor: not-allowed;
  }

  .upgrade-plan-btn {
    background-color: #008060;
    color: #ffffff;
  }

  .upgrade-plan-btn:hover {
    background-color: #006e52;
  }

  .upgrade-plan-btn:disabled {
    background-color: #f1f2f4;
    color: #8c9196;
    border-color: #e1e3e5;
    cursor: not-allowed;
  }

  .cancel-plan-btn {
    background-color: #ffffff;
    color: #ef4444;
    border: 1px solid #fecaca;
  }

  .cancel-plan-btn:hover {
    background-color: #fef2f2;
    border-color: #fca5a5;
  }

  .inactive-notice {
    display: block;
    text-align: center;
    font-size: 12px;
    color: #8c9196;
    background-color: #f6f6f7;
    padding: 10px;
    border-radius: 6px;
    border: 1px dashed #e1e3e5;
  }
`;
