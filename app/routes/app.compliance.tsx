// @ts-nocheck
import { useState, useEffect } from "react";
import type { MetaFunction, LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useFetcher } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { ComplianceRegion } from "../lib/models.server";

export const meta: MetaFunction = () => {
  return [{ title: "Compliance Center · Invoice Builder" }];
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  let regions = await ComplianceRegion.find({ shop_domain: session.shop }).sort({ createdAt: 1 }).lean<any[]>();
  if (regions.length === 0) {
    const defaultRegions = [
      {
        shop_domain: session.shop,
        region_code: "EU",
        name: "EU - VAT",
        enabled: true,
        warnings_count: 12,
        errors_count: 3,
        readiness_rate: 92,
        last_validated: new Date("2026-05-31T09:45:00Z"),
        checklist: [
          { requirement: "Valid VAT ID", status: "warning", count: 12 },
          { requirement: "Customer Country", status: "valid", count: 1230 },
          { requirement: "Invoice Numbering", status: "valid", count: 1248 },
          { requirement: "Invoice Date", status: "valid", count: 1248 },
          { requirement: "Tax Calculation", status: "warning", count: 7 },
          { requirement: "Required Fields", status: "valid", count: 1248 },
        ],
        common_issues: [
          { issue: "Missing VAT ID", count: 8 },
          { issue: "Invalid VAT ID format", count: 4 },
          { issue: "Tax rate mismatch", count: 3 },
          { issue: "Missing customer address", count: 2 },
        ]
      },
      {
        shop_domain: session.shop,
        region_code: "IN",
        name: "India - GST",
        enabled: true,
        warnings_count: 5,
        errors_count: 1,
        readiness_rate: 98,
        last_validated: new Date("2026-05-31T09:15:00Z"),
        checklist: [
          { requirement: "Valid GSTIN", status: "warning", count: 5 },
          { requirement: "HSN / SAC Codes", status: "valid", count: 890 },
          { requirement: "State Code Prefix", status: "valid", count: 895 },
          { requirement: "CGST/SGST/IGST splits", status: "valid", count: 895 },
          { requirement: "Invoice Signature", status: "valid", count: 895 },
        ],
        common_issues: [
          { issue: "Missing GSTIN", count: 4 },
          { issue: "Missing HSN code", count: 1 },
        ]
      },
      {
        shop_domain: session.shop,
        region_code: "CA",
        name: "Canada - GST/HST",
        enabled: true,
        warnings_count: 2,
        errors_count: 0,
        readiness_rate: 100,
        last_validated: new Date("2026-05-31T08:30:00Z"),
        checklist: [
          { requirement: "Business Registry Number", status: "valid", count: 420 },
          { requirement: "Provincial Sales Tax (PST)", status: "warning", count: 2 },
          { requirement: "GST/HST Rate Verification", status: "valid", count: 422 },
        ],
        common_issues: [
          { issue: "Out-of-province PST miscalculation", count: 2 },
        ]
      },
      {
        shop_domain: session.shop,
        region_code: "AU",
        name: "Australia - GST",
        enabled: true,
        warnings_count: 0,
        errors_count: 0,
        readiness_rate: 100,
        last_validated: new Date("2026-05-31T07:45:00Z"),
        checklist: [
          { requirement: "ABN (Australian Business Number)", status: "valid", count: 310 },
          { requirement: "Invoice Heading (Tax Invoice)", status: "valid", count: 310 },
          { requirement: "GST Amount Breakdown", status: "valid", count: 310 },
        ],
        common_issues: []
      }
    ];

    await ComplianceRegion.insertMany(defaultRegions);
    regions = await ComplianceRegion.find({ shop_domain: session.shop }).sort({ createdAt: 1 }).lean<any[]>();
  }

  return {
    regions: JSON.parse(JSON.stringify(regions)),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "toggle_region") {
    try {
      const regionId = form.get("region_id");
      const enabled = form.get("enabled") === "true";

      const updated = await ComplianceRegion.findOneAndUpdate(
        { _id: regionId, shop_domain: session.shop },
        { $set: { enabled } },
        { new: true }
      );

      return { ok: true, message: `Region status updated!`, region: JSON.parse(JSON.stringify(updated)) };
    } catch (err: any) {
      console.error("Toggle region error:", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  if (intent === "validate_region") {
    try {
      const regionId = form.get("region_id");
      
      // Perform mock validation by slightly randomizing error counts and setting timestamp to now
      const mockWarnings = Math.floor(Math.random() * 5);
      const mockErrors = Math.floor(Math.random() * 2);
      const mockReadiness = 100 - (mockWarnings * 2 + mockErrors * 5);

      const updated = await ComplianceRegion.findOneAndUpdate(
        { _id: regionId, shop_domain: session.shop },
        {
          $set: {
            warnings_count: mockWarnings,
            errors_count: mockErrors,
            readiness_rate: Math.max(70, Math.min(100, mockReadiness)),
            last_validated: new Date(),
          }
        },
        { new: true }
      );

      return { ok: true, message: "Validation triggered successfully!", region: JSON.parse(JSON.stringify(updated)) };
    } catch (err: any) {
      console.error("Validate region error:", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  if (intent === "add_region") {
    try {
      const name = form.get("name") || "New Region";
      const code = form.get("code") || "GLOBAL";

      const created = await ComplianceRegion.create({
        shop_domain: session.shop,
        region_code: code,
        name: name,
        enabled: true,
        warnings_count: 0,
        errors_count: 0,
        readiness_rate: 100,
        last_validated: new Date(),
        checklist: [
          { requirement: "Tax Identification Number", status: "valid", count: 0 },
          { requirement: "Invoice Heading", status: "valid", count: 0 },
        ],
        common_issues: []
      });

      return { ok: true, message: "Region added!", region: JSON.parse(JSON.stringify(created)) };
    } catch (err: any) {
      console.error("Add region error:", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  return { ok: false };
};

export default function Compliance() {
  const { regions } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();

  const [activeRegionId, setActiveRegionId] = useState<string>(regions[0]?._id || "");
  const [activeTab, setActiveTab] = useState<string>("Overview");
  
  const activeRegion = regions.find((r) => r._id === activeRegionId) || regions[0];

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [newRegionName, setNewRegionName] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) {
      if (fetcher.data.ok) {
        setToastMsg(fetcher.data.message || "Updated successfully!");
        const timer = setTimeout(() => setToastMsg(null), 3000);
        setShowAddForm(false);
        setNewRegionName("");
        return () => clearTimeout(timer);
      }
    }
  }, [fetcher.state, fetcher.data]);

  const handleToggleRegion = (id: string, currentEnabled: boolean) => {
    fetcher.submit(
      { intent: "toggle_region", region_id: id, enabled: String(!currentEnabled) },
      { method: "post" }
    );
  };

  const handleValidateNow = () => {
    fetcher.submit(
      { intent: "validate_region", region_id: activeRegionId },
      { method: "post" }
    );
  };

  const handleAddRegionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRegionName) return;
    const code = newRegionName.substring(0, 2).toUpperCase();
    fetcher.submit(
      { intent: "add_region", name: newRegionName, code },
      { method: "post" }
    );
  };

  // Helper function to build CSV download URL dynamically
  const getCSVDataUrl = () => {
    if (!activeRegion) return "";
    let csvContent = "data:text/csv;charset=utf-8,";
    csvContent += "Requirement,Status,Count\n";
    activeRegion.checklist?.forEach((item) => {
      csvContent += `"${item.requirement}","${item.status}",${item.count}\n`;
    });
    return encodeURI(csvContent);
  };

  return (
    <s-page heading="7. Compliance Center">
      <style>{css}</style>

      {toastMsg && (
        <div className="custom-toast">
          <span>✓ {toastMsg}</span>
        </div>
      )}

      <div className="compliance-dashboard-grid">
        
        {/* Left Sidebar: Region Profiles */}
        <div className="region-sidebar">
          <div className="sidebar-section-title">Region Profiles</div>
          <div className="region-list">
            {regions.map((r) => {
              const isActive = r._id === activeRegionId;
              return (
                <button
                  key={r._id}
                  className={`region-item-btn ${isActive ? "region-active" : ""}`}
                  onClick={() => setActiveRegionId(r._id)}
                >
                  <div className="region-icon-wrapper">🛡️</div>
                  <div className="region-meta">
                    <span className="region-title">{r.name}</span>
                    <span className={`region-status-text ${r.enabled ? "enabled-color" : "disabled-color"}`}>
                      {r.enabled ? "Enabled" : "Disabled"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="sidebar-action-footer">
            {!showAddForm ? (
              <button className="btn-add-region" onClick={() => setShowAddForm(true)}>
                + Add Region
              </button>
            ) : (
              <form onSubmit={handleAddRegionSubmit} className="add-region-form animate-slide">
                <input
                  type="text"
                  value={newRegionName}
                  onChange={(e) => setNewRegionName(e.target.value)}
                  placeholder="e.g. UK - VAT"
                  className="add-region-input"
                  required
                />
                <div className="add-region-buttons">
                  <button type="submit" className="btn-add-submit">Add</button>
                  <button type="button" className="btn-add-cancel" onClick={() => setShowAddForm(false)}>✕</button>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Main Content Area */}
        <div className="compliance-main-content">
          
          {/* Header */}
          <div className="main-header">
            <div className="header-info">
              <h1>{activeRegion.name}</h1>
            </div>
            <button
              className={`btn-manage-toggle ${activeRegion.enabled ? "btn-active-state" : "btn-inactive-state"}`}
              onClick={() => handleToggleRegion(activeRegion._id, activeRegion.enabled)}
            >
              {activeRegion.enabled ? "Disable Region" : "Enable Region"}
            </button>
          </div>

          {/* Tab Selector */}
          <div className="tabs-bar">
            {["Overview", "Validation Rules", "E-Invoicing", "Settings"].map((t) => (
              <button
                key={t}
                className={`tab-btn ${activeTab === t ? "tab-active" : ""}`}
                onClick={() => setActiveTab(t)}
              >
                {t}
              </button>
            ))}
          </div>

          {/* Overview Tab Content */}
          {activeTab === "Overview" && (
            <div className="overview-tab-content">
              
              {/* Three Grid Cards */}
              <div className="status-grid">
                
                {/* Validation Status Card */}
                <div className="status-card border-card">
                  <span className="card-label">Validation Status</span>
                  <div className="status-metrics">
                    <div className="metric-box">
                      <span className="metric-num text-orange">{activeRegion.warnings_count}</span>
                      <span className="metric-label">Warnings</span>
                    </div>
                    <div className="metric-divider" />
                    <div className="metric-box">
                      <span className="metric-num text-red">{activeRegion.errors_count}</span>
                      <span className="metric-label">Errors</span>
                    </div>
                  </div>
                </div>

                {/* E-Invoice Export Readiness */}
                <div className="status-card border-card">
                  <span className="card-label">E-Invoice Export Readiness</span>
                  <div className="readiness-radial">
                    <svg viewBox="0 0 36 36" className="circular-chart green">
                      <path className="circle-bg"
                        d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                      />
                      <path className="circle"
                        strokeDasharray={`${activeRegion.readiness_rate}, 100`}
                        d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                      />
                    </svg>
                    <div className="radial-meta">
                      <span className="percentage">{activeRegion.readiness_rate}%</span>
                      <span className="ready-badge">Ready</span>
                    </div>
                  </div>
                  <span className="radial-footer">Last checked: 1h ago</span>
                </div>

                {/* Last Validation Card */}
                <div className="status-card border-card">
                  <span className="card-label">Last Validation</span>
                  <div className="validation-time-info">
                    <strong className="timestamp-time">
                      {new Date(activeRegion.last_validated).toLocaleString([], { hour: '2-digit', minute: '2-digit', hour12: true, month: 'short', day: 'numeric', year: 'numeric' })}
                    </strong>
                    <div className="next-time">
                      <span className="next-time-lbl">Next scheduled:</span>
                      <span className="next-time-val">Jun 1, 2026 08:00 AM</span>
                    </div>
                  </div>
                  <button className="btn-validate-action" onClick={handleValidateNow}>
                    Validate Now
                  </button>
                </div>

              </div>

              {/* Lower split columns: Checklist & Common Issues */}
              <div className="split-columns">
                
                {/* Checklist column */}
                <div className="checklist-column card-container">
                  <h3>Compliance Checklist</h3>
                  <table className="checklist-table">
                    <thead>
                      <tr>
                        <th>Requirement</th>
                        <th>Status</th>
                        <th style={{ textAlign: "right" }}>Count</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeRegion.checklist?.map((item, index) => (
                        <tr key={index}>
                          <td>{item.requirement}</td>
                          <td>
                            <span className={`tbl-badge ${item.status === "valid" ? "tbl-badge-valid" : "tbl-badge-warn"}`}>
                              {item.status === "valid" ? "Valid" : "Warning"}
                            </span>
                          </td>
                          <td style={{ textAlign: "right", fontWeight: 600 }}>{item.count.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Common Issues Column */}
                <div className="issues-column card-container">
                  <h3>Common Issues</h3>
                  <div className="issues-list">
                    {activeRegion.common_issues && activeRegion.common_issues.length > 0 ? (
                      activeRegion.common_issues.map((issue, index) => (
                        <div className="issue-row-item" key={index}>
                          <span className="issue-name">{issue.issue}</span>
                          <span className="issue-count">{issue.count}</span>
                        </div>
                      ))
                    ) : (
                      <div className="empty-issues">No issues detected for this region. 🎉</div>
                    )}
                  </div>
                </div>

              </div>

              {/* Footer CSV button */}
              <div className="report-footer">
                <a
                  href={getCSVDataUrl()}
                  download={`compliance_report_${activeRegion.region_code}.csv`}
                  className="btn-download-report"
                >
                  Download Validation Report (CSV)
                </a>
              </div>

            </div>
          )}

          {activeTab !== "Overview" && (
            <div className="empty-tab-state card-container">
              <h3>{activeTab} Settings Panel</h3>
              <p>Dynamic configuration settings for the {activeRegion.name} tax validation rules will populate here.</p>
            </div>
          )}

        </div>

      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);

const css = `
  .compliance-dashboard-grid {
    display: grid;
    grid-template-columns: 240px 1fr;
    gap: 20px;
    background: #f6f6f7;
    min-height: calc(100vh - 120px);
    align-items: start;
  }

  @media (max-width: 768px) {
    .compliance-dashboard-grid {
      grid-template-columns: 1fr;
    }
  }

  /* Region Sidebar Styles */
  .region-sidebar {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 12px;
    padding: 14px 0;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  }

  .sidebar-section-title {
    padding: 8px 18px;
    font-size: 13px;
    font-weight: 700;
    color: #4b5563;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    border-bottom: 1px solid #f3f4f6;
    margin-bottom: 8px;
  }

  .region-list {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 0 8px;
  }

  .region-item-btn {
    border: none;
    background: transparent;
    padding: 10px 12px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    gap: 12px;
    cursor: pointer;
    text-align: left;
    transition: background 0.2s;
  }

  .region-item-btn:hover {
    background: #f3f4f6;
  }

  .region-active {
    background: #eef1f4 !important;
  }

  .region-icon-wrapper {
    font-size: 18px;
    opacity: 0.8;
  }

  .region-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .region-title {
    font-size: 13px;
    font-weight: 600;
    color: #1f2937;
  }

  .region-status-text {
    font-size: 11px;
    font-weight: 500;
  }

  .enabled-color { color: #10b981; }
  .disabled-color { color: #9ca3af; }

  .sidebar-action-footer {
    padding: 14px 18px 0;
    border-top: 1px solid #f3f4f6;
    margin-top: 12px;
  }

  .btn-add-region {
    background: transparent;
    border: 1px dashed #d1d5db;
    border-radius: 6px;
    color: #4b5563;
    font-size: 12px;
    font-weight: 600;
    padding: 8px;
    width: 100%;
    cursor: pointer;
    text-align: center;
    transition: all 0.2s;
  }

  .btn-add-region:hover {
    background: #f9fafb;
    border-color: #9ca3af;
    color: #111827;
  }

  .add-region-form {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .add-region-input {
    padding: 6px 10px;
    border: 1px solid #d1d5db;
    border-radius: 6px;
    font-size: 12px;
    outline: none;
    width: 100%;
  }

  .add-region-buttons {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }

  .btn-add-submit {
    background: #008060;
    color: #fff;
    border: none;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 600;
    padding: 4px 8px;
    cursor: pointer;
  }

  .btn-add-cancel {
    background: #f3f4f6;
    color: #4b5563;
    border: none;
    border-radius: 4px;
    font-size: 11px;
    padding: 4px 8px;
    cursor: pointer;
  }

  /* Main Content Area */
  .compliance-main-content {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 12px;
    padding: 28px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  }

  .main-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 20px;
  }

  .main-header h1 {
    font-size: 20px;
    font-weight: 700;
    color: #111827;
    margin: 0;
  }

  .btn-manage-toggle {
    border: 1px solid #d1d5db;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    padding: 6px 14px;
    cursor: pointer;
    background: #ffffff;
    transition: all 0.2s;
  }

  .btn-active-state {
    color: #b91c1c;
    border-color: #fca5a5;
  }
  .btn-active-state:hover {
    background: #fef2f2;
  }

  .btn-inactive-state {
    color: #03543f;
    border-color: #a7f3d0;
  }
  .btn-inactive-state:hover {
    background: #ecfdf5;
  }

  /* Tabs menu bar */
  .tabs-bar {
    display: flex;
    gap: 20px;
    border-bottom: 1px solid #f3f4f6;
    margin-bottom: 24px;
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

  /* Grid card metrics */
  .status-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 16px;
    margin-bottom: 24px;
  }

  @media (max-width: 992px) {
    .status-grid {
      grid-template-columns: 1fr;
    }
  }

  .border-card {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 10px;
    padding: 18px;
    display: flex;
    flex-direction: column;
  }

  .card-label {
    font-size: 12px;
    font-weight: 600;
    color: #6b7280;
    margin-bottom: 12px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }

  .status-metrics {
    display: flex;
    align-items: center;
    justify-content: space-around;
    flex-grow: 1;
  }

  .metric-box {
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .metric-num {
    font-size: 28px;
    font-weight: 700;
    line-height: 1.1;
  }

  .text-orange { color: #f59e0b; }
  .text-red { color: #ef4444; }

  .metric-label {
    font-size: 11px;
    color: #6b7280;
    font-weight: 500;
    margin-top: 4px;
  }

  .metric-divider {
    width: 1px;
    height: 40px;
    background: #f3f4f6;
  }

  /* Circular radial readiness */
  .readiness-radial {
    display: flex;
    align-items: center;
    gap: 16px;
    flex-grow: 1;
  }

  .circular-chart {
    width: 52px;
    height: 52px;
  }

  .circle-bg {
    fill: none;
    stroke: #eee;
    stroke-width: 3.8;
  }

  .circle {
    fill: none;
    stroke-width: 3.8;
    stroke-linecap: round;
    stroke: #10b981;
    animation: progress 1s ease-out forwards;
  }

  .radial-meta {
    display: flex;
    flex-direction: column;
  }

  .radial-meta .percentage {
    font-size: 18px;
    font-weight: 700;
    color: #111827;
  }

  .ready-badge {
    background: #def7ec;
    color: #03543f;
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 4px;
    margin-top: 2px;
    align-self: flex-start;
  }

  .radial-footer {
    font-size: 10px;
    color: #9ca3af;
    margin-top: 8px;
  }

  /* Validation Card info */
  .validation-time-info {
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-grow: 1;
  }

  .timestamp-time {
    font-size: 13px;
    color: #1f2937;
    font-weight: 600;
  }

  .next-time {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .next-time-lbl {
    font-size: 10px;
    color: #9ca3af;
  }

  .next-time-val {
    font-size: 11px;
    color: #4b5563;
    font-weight: 500;
  }

  .btn-validate-action {
    margin-top: 12px;
    background: #f9fafb;
    border: 1px solid #d1d5db;
    border-radius: 6px;
    color: #374151;
    padding: 6px 0;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    text-align: center;
    transition: all 0.2s;
  }

  .btn-validate-action:hover {
    background: #f3f4f6;
    border-color: #9ca3af;
  }

  /* Columns split section */
  .split-columns {
    display: grid;
    grid-template-columns: 1.8fr 1fr;
    gap: 20px;
    margin-bottom: 24px;
  }

  @media (max-width: 992px) {
    .split-columns {
      grid-template-columns: 1fr;
    }
  }

  .card-container {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 12px;
    padding: 20px;
  }

  .card-container h3 {
    font-size: 14px;
    font-weight: 700;
    color: #111827;
    margin: 0 0 16px;
  }

  /* Table styling */
  .checklist-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  .checklist-table th {
    padding: 10px 14px;
    text-align: left;
    color: #4b5563;
    font-weight: 600;
    border-bottom: 1px solid #e5e7eb;
    background: #f9fafb;
  }

  .checklist-table td {
    padding: 12px 14px;
    border-bottom: 1px solid #f3f4f6;
    color: #1f2937;
  }

  .tbl-badge {
    font-size: 10px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 4px;
  }

  .tbl-badge-valid {
    background: #def7ec;
    color: #03543f;
  }

  .tbl-badge-warn {
    background: #feecdc;
    color: #92400e;
  }

  /* Issues list */
  .issues-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .issue-row-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px 14px;
    background: #f9fafb;
    border: 1px solid #f3f4f6;
    border-radius: 8px;
  }

  .issue-name {
    font-size: 12px;
    font-weight: 500;
    color: #374151;
  }

  .issue-count {
    background: #f3f4f6;
    color: #1f2937;
    font-size: 11px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 4px;
  }

  .empty-issues {
    padding: 20px;
    text-align: center;
    color: #10b981;
    font-weight: 600;
    font-size: 13px;
  }

  /* Report download footer */
  .report-footer {
    display: flex;
    justify-content: center;
    border-top: 1px solid #f3f4f6;
    padding-top: 20px;
  }

  .btn-download-report {
    background: #ffffff;
    border: 1px solid #d1d5db;
    border-radius: 6px;
    color: #374151;
    padding: 10px 20px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    text-decoration: none;
    transition: all 0.2s;
  }

  .btn-download-report:hover {
    background: #f9fafb;
    border-color: #9ca3af;
  }

  .empty-tab-state {
    text-align: center;
    padding: 40px;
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

  .animate-slide {
    animation: slide 0.2s ease-out;
  }

  @keyframes slide {
    from {
      opacity: 0;
      transform: translateY(-5px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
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
