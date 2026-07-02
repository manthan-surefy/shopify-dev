// @ts-nocheck
import { useState, useEffect } from "react";
import type { MetaFunction, LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useFetcher } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { CompanyBilling } from "../lib/models.server";

export const meta: MetaFunction = () => {
  return [{ title: "B2B Billing Center · Invoice Builder" }];
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  // Load billing profiles or seed default ones
  let profiles = await CompanyBilling.find({ shop_domain: session.shop }).lean<any[]>();
  if (profiles.length === 0) {
    const defaultProfiles = [
      {
        shop_domain: session.shop,
        company_id: "gid://shopify/Company/1",
        company_name: "Acme Corporation",
        company_email: "billing@acmecorp.com",
        vat_id: "US123456789",
        tax_id: "12-3456789",
        country: "United States",
        payment_terms: "Net 30",
        po_number: "PO-7782",
        currency: "USD",
        credit_limit: 10000,
        open_balance: 2350,
      },
      {
        shop_domain: session.shop,
        company_id: "gid://shopify/Company/2",
        company_name: "Stark Industries B2B",
        company_email: "accounts@stark.com",
        vat_id: "US987654321",
        tax_id: "98-7654321",
        country: "United States",
        payment_terms: "Due on Receipt",
        po_number: "PO-9981",
        currency: "USD",
        credit_limit: 50000,
        open_balance: 0,
      },
      {
        shop_domain: session.shop,
        company_id: "gid://shopify/Company/3",
        company_name: "Apex Logistics Ltd.",
        company_email: "finance@apexlogistics.com",
        vat_id: "GB445566778",
        tax_id: "44-5566778",
        country: "United Kingdom",
        payment_terms: "Net 15",
        po_number: "PO-5512",
        currency: "GBP",
        credit_limit: 25000,
        open_balance: 4750,
      }
    ];

    await CompanyBilling.insertMany(defaultProfiles);
    profiles = await CompanyBilling.find({ shop_domain: session.shop }).lean<any[]>();
  }

  return {
    profiles: JSON.parse(JSON.stringify(profiles)),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "save_company_billing") {
    try {
      const id = form.get("profile_id");
      const name = form.get("company_name");
      const email = form.get("company_email");
      const vatId = form.get("vat_id");
      const taxId = form.get("tax_id");
      const country = form.get("country");
      const paymentTerms = form.get("payment_terms");
      const poNumber = form.get("po_number");
      const currency = form.get("currency");
      const creditLimit = Number(form.get("credit_limit")) || 0;
      const openBalance = Number(form.get("open_balance")) || 0;

      const updated = await CompanyBilling.findOneAndUpdate(
        { _id: id, shop_domain: session.shop },
        {
          $set: {
            company_name: name,
            company_email: email,
            vat_id: vatId,
            tax_id: taxId,
            country: country,
            payment_terms: paymentTerms,
            po_number: poNumber,
            currency: currency,
            credit_limit: creditLimit,
            open_balance: openBalance,
          }
        },
        { new: true }
      );

      return { ok: true, message: "Billing details saved!", profile: JSON.parse(JSON.stringify(updated)) };
    } catch (err: any) {
      console.error("Save company billing error:", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  return { ok: false };
};

export default function B2b() {
  const { profiles } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();

  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(profiles[0]?._id || null);
  const [activeTab, setActiveTab] = useState<string>("Overview");
  const [isEditing, setIsEditing] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const activeProfile = profiles.find((p) => p._id === selectedProfileId);

  // Form states for editing
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [vatId, setVatId] = useState("");
  const [taxId, setTaxId] = useState("");
  const [country, setCountry] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("");
  const [poNumber, setPoNumber] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [creditLimit, setCreditLimit] = useState(0);
  const [openBalance, setOpenBalance] = useState(0);

  // Sync edit form fields with active profile
  useEffect(() => {
    if (activeProfile) {
      setName(activeProfile.company_name);
      setEmail(activeProfile.company_email);
      setVatId(activeProfile.vat_id || "");
      setTaxId(activeProfile.tax_id || "");
      setCountry(activeProfile.country || "");
      setPaymentTerms(activeProfile.payment_terms || "");
      setPoNumber(activeProfile.po_number || "");
      setCurrency(activeProfile.currency || "USD");
      setCreditLimit(activeProfile.credit_limit || 0);
      setOpenBalance(activeProfile.open_balance || 0);
    }
  }, [selectedProfileId, activeProfile, isEditing]);

  // Handle fetcher success
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) {
      if (fetcher.data.ok) {
        setToastMsg(fetcher.data.message || "Saved successfully!");
        const timer = setTimeout(() => setToastMsg(null), 3000);
        setIsEditing(false);
        return () => clearTimeout(timer);
      }
    }
  }, [fetcher.state, fetcher.data]);

  // Mock list of combined invoices to display under Overview matching mockup
  const mockInvoices = [
    { month: "May 2026", number: "INV-2026-ACME-05", date: "May 31, 2026", total: 6250.0, status: "Sent" },
    { month: "Apr 2026", number: "INV-2026-ACME-04", date: "Apr 30, 2026", total: 5900.0, status: "Paid" },
    { month: "Mar 2026", number: "INV-2026-ACME-03", date: "Mar 31, 2026", total: 4750.0, status: "Paid" },
  ];

  return (
    <s-page heading="8. B2B Company Billing">
      <style>{css}</style>

      {toastMsg && (
        <div className="custom-toast">
          <span>✓ {toastMsg}</span>
        </div>
      )}

      {/* Directory list of B2B companies if no company details selected */}
      {!selectedProfileId ? (
        <div className="directory-panel card-container">
          <h2>Select a B2B Company Account</h2>
          <table className="directory-table">
            <thead>
              <tr>
                <th>Company Name</th>
                <th>Contact Email</th>
                <th>Currency</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {profiles.map((p) => (
                <tr key={p._id}>
                  <td><strong>{p.company_name}</strong></td>
                  <td>{p.company_email}</td>
                  <td>{p.currency}</td>
                  <td>
                    <button className="btn-select-profile" onClick={() => setSelectedProfileId(p._id)}>
                      Open Billing Profile
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        /* Detailed Selected Company Billing View */
        <div className="profile-details-view animate-fade">
          
          {/* Header Link & Controls */}
          <div className="profile-header-navigation">
            <button className="back-link-btn" onClick={() => setSelectedProfileId(null)}>
              ← Back to companies
            </button>
            <div className="profile-title-bar">
              <div className="title-left">
                <h1>{activeProfile.company_name}</h1>
                <span className="badge-active-state">Active</span>
              </div>
              <button className="btn-edit-toggle" onClick={() => setIsEditing(!isEditing)}>
                ✏️ {isEditing ? "Cancel" : "Edit"}
              </button>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="tabs-bar">
            {["Overview", "Invoices", "Settings", "Users", "Activity"].map((t) => (
              <button
                key={t}
                className={`tab-btn ${activeTab === t ? "tab-active" : ""}`}
                onClick={() => {
                  setActiveTab(t);
                  setIsEditing(false);
                }}
              >
                {t}
              </button>
            ))}
          </div>

          {/* Tab Contents */}
          {activeTab === "Overview" && (
            <div className="overview-tab-container">
              
              <div className="overview-top-section">
                
                {/* Left Column: Attributes Details or Edit Form */}
                <div className="attributes-column card-container">
                  {!isEditing ? (
                    <table className="attributes-table">
                      <tbody>
                        <tr>
                          <td className="attr-label">Company Name</td>
                          <td className="attr-val">{activeProfile.company_name}</td>
                        </tr>
                        <tr>
                          <td className="attr-label">Company Email</td>
                          <td className="attr-val text-blue">{activeProfile.company_email}</td>
                        </tr>
                        <tr>
                          <td className="attr-label">VAT ID</td>
                          <td className="attr-val text-blue">{activeProfile.vat_id || "N/A"}</td>
                        </tr>
                        <tr>
                          <td className="attr-label">Tax ID</td>
                          <td className="attr-val">{activeProfile.tax_id || "N/A"}</td>
                        </tr>
                        <tr>
                          <td className="attr-label">Country</td>
                          <td className="attr-val text-blue">{activeProfile.country || "N/A"}</td>
                        </tr>
                        <tr>
                          <td className="attr-label">Payment Terms</td>
                          <td className="attr-val">{activeProfile.payment_terms || "N/A"}</td>
                        </tr>
                        <tr>
                          <td className="attr-label">PO Number</td>
                          <td className="attr-val">{activeProfile.po_number || "N/A"}</td>
                        </tr>
                        <tr>
                          <td className="attr-label">Currency</td>
                          <td className="attr-val">{activeProfile.currency || "USD"}</td>
                        </tr>
                      </tbody>
                    </table>
                  ) : (
                    /* Dynamic Edit Form inside layout */
                    <fetcher.Form method="post" className="edit-profile-form">
                      <input type="hidden" name="intent" value="save_company_billing" />
                      <input type="hidden" name="profile_id" value={selectedProfileId} />
                      
                      <div className="edit-form-grid">
                        <div className="form-group">
                          <label>Company Name</label>
                          <input type="text" name="company_name" value={name} onChange={(e) => setName(e.target.value)} required />
                        </div>
                        <div className="form-group">
                          <label>Company Email</label>
                          <input type="email" name="company_email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                        </div>
                        <div className="form-group">
                          <label>VAT ID</label>
                          <input type="text" name="vat_id" value={vatId} onChange={(e) => setVatId(e.target.value)} />
                        </div>
                        <div className="form-group">
                          <label>Tax ID</label>
                          <input type="text" name="tax_id" value={taxId} onChange={(e) => setTaxId(e.target.value)} />
                        </div>
                        <div className="form-group">
                          <label>Country</label>
                          <input type="text" name="country" value={country} onChange={(e) => setCountry(e.target.value)} />
                        </div>
                        <div className="form-group">
                          <label>Payment Terms</label>
                          <select name="payment_terms" value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} className="select-input">
                            <option value="Net 30">Net 30</option>
                            <option value="Net 15">Net 15</option>
                            <option value="Due on Receipt">Due on Receipt</option>
                          </select>
                        </div>
                        <div className="form-group">
                          <label>PO Number</label>
                          <input type="text" name="po_number" value={poNumber} onChange={(e) => setPoNumber(e.target.value)} />
                        </div>
                        <div className="form-group">
                          <label>Currency</label>
                          <input type="text" name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)} />
                        </div>
                        <div className="form-group">
                          <label>Credit Limit</label>
                          <input type="number" name="credit_limit" value={creditLimit} onChange={(e) => setCreditLimit(Number(e.target.value))} />
                        </div>
                        <div className="form-group">
                          <label>Open Balance</label>
                          <input type="number" name="open_balance" value={openBalance} onChange={(e) => setOpenBalance(Number(e.target.value))} />
                        </div>
                      </div>

                      <div className="form-actions">
                        <button type="submit" className="btn-save-billing" disabled={fetcher.state !== "idle"}>
                          {fetcher.state !== "idle" ? "Saving..." : "Save Billing Settings"}
                        </button>
                      </div>
                    </fetcher.Form>
                  )}
                </div>

                {/* Right Column: Billing Summary Metrics card */}
                <div className="billing-summary-column card-container">
                  <h3>Billing Summary</h3>
                  <div className="summary-list">
                    
                    <div className="summary-item">
                      <span className="summary-lbl">Invoices (This Month)</span>
                      <strong className="summary-val">5</strong>
                    </div>

                    <div className="summary-item">
                      <span className="summary-lbl">Total Amount</span>
                      <strong className="summary-val">
                        {new Intl.NumberFormat('en-US', { style: 'currency', currency: activeProfile.currency || "USD" }).format(activeProfile.credit_limit - activeProfile.open_balance)}
                      </strong>
                    </div>

                    <div className="summary-item">
                      <span className="summary-lbl">Open Balance</span>
                      <strong className="summary-val">
                        {new Intl.NumberFormat('en-US', { style: 'currency', currency: activeProfile.currency || "USD" }).format(activeProfile.open_balance)}
                      </strong>
                    </div>

                    <div className="summary-item">
                      <span className="summary-lbl">Credit Limit</span>
                      <strong className="summary-val">
                        {new Intl.NumberFormat('en-US', { style: 'currency', currency: activeProfile.currency || "USD" }).format(activeProfile.credit_limit)}
                      </strong>
                    </div>

                    <div className="summary-item">
                      <span className="summary-lbl">Next Invoice Date</span>
                      <strong className="summary-val">Jun 30, 2026</strong>
                    </div>

                  </div>
                </div>

              </div>

              {/* Lower combined invoices table list */}
              <div className="combined-invoices-section card-container">
                <h3>Combined Monthly Invoices</h3>
                <table className="invoices-table">
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th>Invoice #</th>
                      <th>Invoice Date</th>
                      <th>Total</th>
                      <th>Status</th>
                      <th style={{ textAlign: "right" }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mockInvoices.map((inv, index) => {
                      const totalFormatted = new Intl.NumberFormat('en-US', { style: 'currency', currency: activeProfile.currency || "USD" }).format(inv.total);
                      return (
                        <tr key={index}>
                          <td>{inv.month}</td>
                          <td><a href="#" className="invoice-link">{inv.number}</a></td>
                          <td>{inv.date}</td>
                          <td style={{ fontWeight: 600 }}>{totalFormatted}</td>
                          <td>
                            <span className={`status-pill ${inv.status === "Sent" ? "status-sent" : "status-paid"}`}>
                              {inv.status}
                            </span>
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <div className="action-buttons-group">
                              <button className="btn-action-dl" title="Download PDF">📥</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

            </div>
          )}

          {activeTab !== "Overview" && (
            <div className="empty-tab-state card-container">
              <h3>{activeTab} Management Panel</h3>
              <p>Dynamic dashboard parameters for {activeProfile.company_name} will load here.</p>
            </div>
          )}

        </div>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);

const css = `
  .directory-panel {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 12px;
    padding: 24px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  }

  .directory-panel h2 {
    font-size: 16px;
    font-weight: 700;
    color: #111827;
    margin: 0 0 16px;
  }

  .directory-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
    text-align: left;
  }

  .directory-table th {
    padding: 10px 14px;
    color: #4b5563;
    border-bottom: 1px solid #e5e7eb;
    background: #f9fafb;
    font-weight: 600;
  }

  .directory-table td {
    padding: 12px 14px;
    border-bottom: 1px solid #f3f4f6;
  }

  .btn-select-profile {
    background: #008060;
    color: #ffffff;
    border: none;
    border-radius: 4px;
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.2s;
  }

  .btn-select-profile:hover {
    background: #006e52;
  }

  /* Profile detailed view styles */
  .profile-details-view {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .profile-header-navigation {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .back-link-btn {
    border: none;
    background: transparent;
    color: #4b5563;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    align-self: flex-start;
    padding: 0;
  }

  .back-link-btn:hover {
    text-decoration: underline;
    color: #111827;
  }

  .profile-title-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .title-left {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .profile-title-bar h1 {
    font-size: 20px;
    font-weight: 700;
    color: #111827;
    margin: 0;
  }

  .badge-active-state {
    background: #def7ec;
    color: #03543f;
    font-size: 11px;
    font-weight: 700;
    padding: 2px 10px;
    border-radius: 999px;
  }

  .btn-edit-toggle {
    background: #ffffff;
    border: 1px solid #d1d5db;
    border-radius: 6px;
    color: #374151;
    font-size: 13px;
    font-weight: 600;
    padding: 6px 14px;
    cursor: pointer;
    transition: all 0.2s;
  }

  .btn-edit-toggle:hover {
    background: #f9fafb;
    border-color: #9ca3af;
  }

  /* Tabs selection bar */
  .tabs-bar {
    display: flex;
    gap: 24px;
    border-bottom: 1px solid #e5e7eb;
  }

  .tab-btn {
    background: transparent;
    border: none;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    color: #6b7280;
    padding: 10px 0;
    position: relative;
  }

  .tab-btn:hover { color: #111827; }
  .tab-active {
    color: #008060 !important;
  }
  .tab-active::after {
    content: "";
    position: absolute;
    bottom: -1px;
    left: 0;
    right: 0;
    height: 2px;
    background: #008060;
  }

  /* Overview layouts */
  .overview-tab-container {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .overview-top-section {
    display: grid;
    grid-template-columns: 1.2fr 1fr;
    gap: 20px;
  }

  @media (max-width: 992px) {
    .overview-top-section {
      grid-template-columns: 1fr;
    }
  }

  .card-container {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 12px;
    padding: 24px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  }

  .card-container h3 {
    font-size: 14px;
    font-weight: 700;
    color: #111827;
    margin: 0 0 16px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }

  /* Attribute table values */
  .attributes-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  .attributes-table td {
    padding: 10px 0;
    border-bottom: 1px solid #f3f4f6;
  }

  .attributes-table tr:last-child td {
    border-bottom: none;
  }

  .attr-label {
    color: #6b7280;
    font-weight: 500;
    width: 150px;
  }

  .attr-val {
    color: #1f2937;
    font-weight: 600;
  }

  .text-blue { color: #1e3a8a; }

  /* Billing Summary pane details */
  .summary-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .summary-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px 0;
    border-bottom: 1px solid #f3f4f6;
    font-size: 13px;
  }

  .summary-item:last-child {
    border-bottom: none;
  }

  .summary-lbl {
    color: #4b5563;
    font-weight: 500;
  }

  .summary-val {
    color: #111827;
    font-weight: 700;
  }

  /* Invoices table details */
  .combined-invoices-section {
    width: 100%;
  }

  .invoices-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  .invoices-table th {
    padding: 10px 14px;
    text-align: left;
    color: #4b5563;
    font-weight: 600;
    border-bottom: 1px solid #e5e7eb;
    background: #f9fafb;
  }

  .invoices-table td {
    padding: 12px 14px;
    border-bottom: 1px solid #f3f4f6;
  }

  .invoice-link {
    color: #2563eb;
    font-weight: 600;
    text-decoration: none;
  }
  .invoice-link:hover {
    text-decoration: underline;
  }

  .status-pill {
    font-size: 11px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 4px;
  }

  .status-sent {
    background: #feecdc;
    color: #92400e;
  }

  .status-paid {
    background: #def7ec;
    color: #03543f;
  }

  .btn-action-dl {
    background: #f3f4f6;
    border: none;
    border-radius: 4px;
    padding: 4px 8px;
    cursor: pointer;
    font-size: 14px;
  }

  .btn-action-dl:hover {
    background: #e5e7eb;
  }

  /* Inline Editing Form components */
  .edit-profile-form {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .edit-form-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
  }

  @media (max-width: 576px) {
    .edit-form-grid {
      grid-template-columns: 1fr;
    }
  }

  .form-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .form-group label {
    font-size: 12px;
    font-weight: 600;
    color: #4b5563;
  }

  .form-group input,
  .form-group select {
    padding: 8px 12px;
    border: 1px solid #d1d5db;
    border-radius: 6px;
    font-size: 13px;
    outline: none;
  }

  .form-group input:focus {
    border-color: #008060;
  }

  .btn-save-billing {
    background: #008060;
    color: #ffffff;
    border: none;
    border-radius: 6px;
    padding: 10px 20px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.2s;
  }

  .btn-save-billing:hover {
    background: #006e52;
  }

  /* Custom Toast */
  .custom-toast {
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 1000;
    padding: 12px 24px;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 500;
    color: #ffffff;
    background: #10b981;
    box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
    animation: fade-in 0.3s ease;
  }

  .animate-fade {
    animation: fade-in-anim 0.25s ease-out;
  }

  @keyframes fade-in-anim {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  @keyframes fade-in {
    from {
      opacity: 0;
      bottom: 12px;
    }
    to {
      opacity: 1;
      bottom: 24px;
    }
  }
`;
