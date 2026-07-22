// @ts-nocheck
import { useState, useEffect } from "react";
import type { MetaFunction, LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useFetcher } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { AutomationRule } from "../lib/models.server";

export const meta: MetaFunction = () => {
  return [{ title: "Automation Rules · Invoice Builder" }];
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  // Load rules or seed defaults
  let rules = await AutomationRule.find({ shop_domain: session.shop }).sort({ createdAt: 1 }).lean<any[]>();
  if (rules.length === 0) {
    const defaultRules = [
      {
        shop_domain: session.shop,
        name: "Paid Orders - Send Invoice",
        status: "active",
        trigger: "orders/paid",
        filters: [
          { field: "Market", operator: "is any of", value: "United States, Canada" },
          { field: "Customer Tag", operator: "contains", value: "B2B" },
          { field: "B2B Company", operator: "is", value: "Yes" },
        ],
        action: "send_invoice",
        action_timing: "immediately",
        retry_count: 3,
        retry_interval: 15,
      },
      {
        shop_domain: session.shop,
        name: "Refunds - Credit Note",
        status: "active",
        trigger: "refunds/create",
        filters: [
          { field: "Refund Amount", operator: "is greater than", value: "0" }
        ],
        action: "send_credit_note",
        action_timing: "immediately",
        retry_count: 3,
        retry_interval: 15,
      },
      {
        shop_domain: session.shop,
        name: "Draft Order Quote",
        status: "active",
        trigger: "draft_orders/create",
        filters: [],
        action: "send_invoice",
        action_timing: "immediately",
        retry_count: 1,
        retry_interval: 60,
      },
      {
        shop_domain: session.shop,
        name: "Overdue Reminder (7 days)",
        status: "paused",
        trigger: "invoice/overdue",
        filters: [
          { field: "Days Overdue", operator: "is", value: "7" }
        ],
        action: "send_reminder",
        action_timing: "immediately",
        retry_count: 2,
        retry_interval: 30,
      },
      {
        shop_domain: session.shop,
        name: "Retry Failed Jobs",
        status: "active",
        trigger: "jobs/failed",
        filters: [],
        action: "retry_job",
        action_timing: "immediately",
        retry_count: 5,
        retry_interval: 10,
      }
    ];

    await AutomationRule.insertMany(defaultRules);
    rules = await AutomationRule.find({ shop_domain: session.shop }).sort({ createdAt: 1 }).lean<any[]>();
  }

  return {
    rules: JSON.parse(JSON.stringify(rules)),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "save_rule") {
    try {
      const id = form.get("rule_id");
      const name = form.get("name");
      const trigger = form.get("trigger");
      const status = form.get("status") || "active";
      const actionValue = form.get("action");
      const actionTiming = form.get("action_timing");
      const retryCount = Number(form.get("retry_count")) || 0;
      const retryInterval = Number(form.get("retry_interval")) || 0;
      const filtersStr = form.get("filters_json") || "[]";
      const filters = JSON.parse(String(filtersStr));

      const updated = await AutomationRule.findOneAndUpdate(
        { _id: id, shop_domain: session.shop },
        {
          $set: {
            name,
            trigger,
            status,
            filters,
            action: actionValue,
            action_timing: actionTiming,
            retry_count: retryCount,
            retry_interval: retryInterval,
          },
        },
        { new: true }
      );

      return { ok: true, message: "Rule saved!", rule: JSON.parse(JSON.stringify(updated)) };
    } catch (err: any) {
      console.error("Save rule error:", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  if (intent === "create_rule") {
    try {
      const newRule = await AutomationRule.create({
        shop_domain: session.shop,
        name: "New Custom Automation Rule",
        status: "active",
        trigger: "orders/paid",
        filters: [],
        action: "send_invoice",
        action_timing: "immediately",
        retry_count: 3,
        retry_interval: 15,
      });

      return { ok: true, message: "Rule created!", ruleId: String(newRule._id) };
    } catch (err: any) {
      console.error("Create rule error:", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  if (intent === "delete_rule") {
    try {
      const id = form.get("rule_id");
      await AutomationRule.deleteOne({ _id: id, shop_domain: session.shop });

      // Find the next active rule to select it
      const nextRule = await AutomationRule.findOne({ shop_domain: session.shop }).sort({ createdAt: 1 });

      return {
        ok: true,
        message: "Rule deleted successfully!",
        nextRuleId: nextRule ? String(nextRule._id) : "",
      };
    } catch (err: any) {
      console.error("Delete rule error:", err);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  return { ok: false };
};

export default function Automation() {
  const { rules } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();

  const [activeRuleId, setActiveRuleId] = useState<string>(rules[0]?._id || "");
  const activeRule = rules.find((r) => r._id === activeRuleId) || rules[0];

  // Stateful copy of rule settings for editing
  const [ruleName, setRuleName] = useState("");
  const [trigger, setTrigger] = useState("");
  const [status, setStatus] = useState("active");
  const [actionName, setActionName] = useState("");
  const [actionTiming, setActionTiming] = useState("");
  const [retryCount, setRetryCount] = useState(3);
  const [retryInterval, setRetryInterval] = useState(15);
  const [filters, setFilters] = useState<any[]>([]);

  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Sync state with active selected rule
  useEffect(() => {
    if (activeRule) {
      setRuleName(activeRule.name);
      setTrigger(activeRule.trigger);
      setStatus(activeRule.status);
      setActionName(activeRule.action);
      setActionTiming(activeRule.action_timing);
      setRetryCount(activeRule.retry_count);
      setRetryInterval(activeRule.retry_interval);
      setFilters(activeRule.filters || []);
    }
  }, [activeRuleId, activeRule]);

  // Handle toast notifications
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) {
      if (fetcher.data.ok) {
        setToastMsg(fetcher.data.message || "Updated successfully!");
        const timer = setTimeout(() => setToastMsg(null), 3000);
        
        if (fetcher.data.ruleId) {
          setActiveRuleId(fetcher.data.ruleId);
        } else if (fetcher.data.nextRuleId !== undefined) {
          setActiveRuleId(fetcher.data.nextRuleId);
        }
        return () => clearTimeout(timer);
      }
    }
  }, [fetcher.state, fetcher.data]);

  const handleAddCondition = () => {
    setFilters([...filters, { field: "Market", operator: "is", value: "" }]);
  };

  const handleUpdateFilter = (index: number, key: string, value: string) => {
    const updated = [...filters];
    updated[index] = { ...updated[index], [key]: value };
    setFilters(updated);
  };

  const handleDeleteFilter = (index: number) => {
    setFilters(filters.filter((_, i) => i !== index));
  };

  const handleToggleStatus = () => {
    const newStatus = status === "active" ? "paused" : "active";
    setStatus(newStatus);
    // Submit status change immediately
    const fd = new FormData();
    fd.set("intent", "save_rule");
    fd.set("rule_id", activeRuleId);
    fd.set("name", ruleName);
    fd.set("trigger", trigger);
    fd.set("status", newStatus);
    fd.set("action", actionName);
    fd.set("action_timing", actionTiming);
    fd.set("retry_count", String(retryCount));
    fd.set("retry_interval", String(retryInterval));
    fd.set("filters_json", JSON.stringify(filters));
    fetcher.submit(fd, { method: "post" });
  };

  const handleCreateRule = () => {
    fetcher.submit({ intent: "create_rule" }, { method: "post" });
  };

  const handleDeleteRule = () => {
    if (!activeRuleId) return;
    if (confirm("Are you sure you want to delete this automation rule?")) {
      fetcher.submit(
        { intent: "delete_rule", rule_id: activeRuleId },
        { method: "post" }
      );
    }
  };

  return (
    <s-page heading="6. Automation Rules">
      <style>{css}</style>

      {toastMsg && (
        <div className="custom-toast">
          <span>✓ {toastMsg}</span>
        </div>
      )}

      <div className="automation-dashboard">
        
        {/* Sidebar Rule Selection List */}
        <div className="rules-sidebar">
          <div className="sidebar-header">
            <strong>Rule Profiles</strong>
          </div>
          <div className="sidebar-list">
            {rules.map((r) => {
              const isActive = r._id === activeRuleId;
              return (
                <button
                  key={r._id}
                  className={`rule-item-btn ${isActive ? "item-active" : ""}`}
                  onClick={() => setActiveRuleId(r._id)}
                >
                  <div className="rule-item-content">
                    <span className="rule-item-name">{r.name}</span>
                    <span className={`status-dot-badge ${r.status === "active" ? "badge-active" : "badge-paused"}`}>
                      {r.status === "active" ? "Active" : "Paused"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Main Automation Rule Editor */}
        <div className="editor-main">
          
          <div className="editor-header">
            <h2>Automations</h2>
            <div className="header-actions">
              <label className="enable-toggle-container">
                <span className="toggle-label-text">Enable</span>
                <div className="switch">
                  <input
                    type="checkbox"
                    checked={status === "active"}
                    onChange={handleToggleStatus}
                  />
                  <span className="slider round"></span>
                </div>
              </label>
              <button className="btn-primary" onClick={handleCreateRule}>
                Create Rule
              </button>
            </div>
          </div>

          <fetcher.Form method="post" className="rule-builder-form">
            <input type="hidden" name="intent" value="save_rule" />
            <input type="hidden" name="rule_id" value={activeRuleId} />
            <input type="hidden" name="status" value={status} />
            <input type="hidden" name="filters_json" value={JSON.stringify(filters)} />

            <div className="form-section">
              <label className="section-label">Rule Name</label>
              <input
                type="text"
                name="name"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                className="input-text"
                placeholder="e.g. Paid Orders - Send Invoice"
                required
              />
            </div>

            {/* Trigger Configuration */}
            <div className="form-section">
              <label className="section-label">Trigger</label>
              <div className="trigger-group">
                <span className="trigger-text-pre">When</span>
                <div className="select-wrapper select-trigger">
                  <select
                    name="trigger"
                    value={trigger}
                    onChange={(e) => setTrigger(e.target.value)}
                    className="custom-select"
                  >
                    <option value="orders/paid">🟢 Order Paid</option>
                    <option value="orders/create">🛒 Order Created</option>
                    <option value="orders/fulfilled">📦 Order Fulfilled</option>
                    <option value="refunds/create">⚠️ Refunds Created</option>
                    <option value="draft_orders/create">📄 Draft Order Created</option>
                    <option value="invoice/overdue">⏱️ Invoice Overdue</option>
                    <option value="jobs/failed">🚫 Jobs Failed</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Filters / Conditions */}
            <div className="form-section">
              <label className="section-label">Filters (All conditions must match)</label>
              <div className="filters-container">
                {filters.map((filter, index) => (
                  <div className="filter-row animate-slide" key={index}>
                    
                    <select
                      value={filter.field}
                      onChange={(e) => handleUpdateFilter(index, "field", e.target.value)}
                      className="filter-select select-field"
                    >
                      <option value="Market">Market</option>
                      <option value="Customer Tag">Customer Tag</option>
                      <option value="B2B Company">B2B Company</option>
                      <option value="Refund Amount">Refund Amount</option>
                      <option value="Days Overdue">Days Overdue</option>
                    </select>

                    <select
                      value={filter.operator}
                      onChange={(e) => handleUpdateFilter(index, "operator", e.target.value)}
                      className="filter-select select-operator"
                    >
                      <option value="is">is</option>
                      <option value="is any of">is any of</option>
                      <option value="contains">contains</option>
                      <option value="is greater than">is greater than</option>
                      <option value="is not">is not</option>
                    </select>

                    <input
                      type="text"
                      value={filter.value}
                      onChange={(e) => handleUpdateFilter(index, "value", e.target.value)}
                      placeholder="e.g. B2B, United States"
                      className="filter-value-input"
                    />

                    <button
                      type="button"
                      onClick={() => handleDeleteFilter(index)}
                      className="btn-delete"
                      title="Delete Condition"
                    >
                      ✕
                    </button>
                  </div>
                ))}
                
                <button
                  type="button"
                  onClick={handleAddCondition}
                  className="btn-add-link"
                >
                  + Add condition
                </button>
              </div>
            </div>

            {/* Action Block */}
            <div className="form-section">
              <label className="section-label">Action</label>
              <div className="action-row">
                <select
                  name="action"
                  value={actionName}
                  onChange={(e) => setActionName(e.target.value)}
                  className="filter-select select-action"
                >
                  <option value="send_invoice">Send Invoice</option>
                  <option value="send_credit_note">Send Credit Note</option>
                  <option value="send_reminder">Send Reminder</option>
                  <option value="retry_job">Retry Job</option>
                </select>

                <span className="action-connector">Send</span>

                <select
                  name="action_timing"
                  value={actionTiming}
                  onChange={(e) => setActionTiming(e.target.value)}
                  className="filter-select select-timing"
                >
                  <option value="immediately">Immediately</option>
                  <option value="after_1_hr">After 1 hour</option>
                  <option value="after_1_day">After 1 day</option>
                </select>
              </div>
              <button type="button" className="btn-add-link">+ Add action</button>
            </div>

            {/* Failure Handling */}
            <div className="form-section section-failure">
              <div className="failure-header">
                <span className="failure-title">If actions fail</span>
                <span className="failure-badge">+</span>
              </div>
              <div className="failure-details-row">
                <span>Retry</span>
                <select
                  name="retry_count"
                  value={retryCount}
                  onChange={(e) => setRetryCount(Number(e.target.value))}
                  className="retry-select"
                >
                  <option value="1">1 time</option>
                  <option value="2">2 times</option>
                  <option value="3">3 times</option>
                  <option value="5">5 times</option>
                </select>
                <span>every</span>
                <select
                  name="retry_interval"
                  value={retryInterval}
                  onChange={(e) => setRetryInterval(Number(e.target.value))}
                  className="retry-select"
                >
                  <option value="5">5 minutes</option>
                  <option value="10">10 minutes</option>
                  <option value="15">15 minutes</option>
                  <option value="30">30 minutes</option>
                  <option value="60">60 minutes</option>
                </select>
              </div>
            </div>

            <div className="form-submit-panel">
              {activeRuleId && (
                <button
                  type="button"
                  onClick={handleDeleteRule}
                  disabled={fetcher.state !== "idle"}
                  className="btn-delete-rule"
                >
                  Delete Rule
                </button>
              )}
              <button
                type="submit"
                disabled={fetcher.state !== "idle"}
                className="btn-save-rule"
              >
                {fetcher.state !== "idle" ? "Saving..." : "Save Rule Settings"}
              </button>
            </div>

          </fetcher.Form>
        </div>

        {/* Rule Summary Sidebar (Right Column) */}
        <div className="rules-summary-pane">
          <div className="summary-card">
            <h3>Rule Summary</h3>
            <div className="summary-details">
              
              <div className="summary-block">
                <span className="summary-label">Orders with status</span>
                <strong className="summary-val">
                  {trigger === "orders/paid" && "Paid"}
                  {trigger === "orders/create" && "Created"}
                  {trigger === "orders/fulfilled" && "Fulfilled"}
                  {trigger === "refunds/create" && "Refunded"}
                  {trigger === "draft_orders/create" && "Draft"}
                  {trigger === "invoice/overdue" && "Overdue"}
                  {trigger === "jobs/failed" && "Failed"}
                </strong>
              </div>

              {filters.map((f, i) => (
                <div className="summary-block" key={i}>
                  <span className="summary-label">{f.field}:</span>
                  <strong className="summary-val">{f.operator} {f.value || "Any"}</strong>
                </div>
              ))}

              <div className="summary-divider" />

              <div className="summary-block">
                <span className="summary-label">Actions</span>
                <strong className="summary-val">
                  {actionName === "send_invoice" && "Send Invoice"}
                  {actionName === "send_credit_note" && "Send Credit Note"}
                  {actionName === "send_reminder" && "Send Reminder"}
                  {actionName === "retry_job" && "Retry Job"} ({actionTiming})
                </strong>
              </div>

              <div className="summary-block">
                <span className="summary-label">On failure</span>
                <strong className="summary-val">Retry {retryCount} times every {retryInterval} minutes</strong>
              </div>

            </div>
          </div>
        </div>

      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);

const css = `
  .automation-dashboard {
    display: grid;
    grid-template-columns: 240px 1fr 280px;
    gap: 20px;
    background: #f6f6f7;
    min-height: calc(100vh - 120px);
    align-items: start;
  }

  @media (max-width: 1200px) {
    .automation-dashboard {
      grid-template-columns: 200px 1fr;
    }
    .rules-summary-pane {
      display: none;
    }
  }

  @media (max-width: 768px) {
    .automation-dashboard {
      grid-template-columns: 1fr;
    }
  }

  /* Sidebar styling */
  .rules-sidebar {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 10px;
    padding: 10px 0;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  }

  .sidebar-header {
    padding: 10px 18px;
    border-bottom: 1px solid #f3f4f6;
    font-size: 13px;
    color: #4b5563;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }

  .sidebar-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: 8px;
    padding: 0 8px;
  }

  .rule-item-btn {
    border: none;
    background: transparent;
    padding: 12px 14px;
    border-radius: 8px;
    text-align: left;
    cursor: pointer;
    transition: background 0.2s;
    width: 100%;
  }

  .rule-item-btn:hover {
    background: #f3f4f6;
  }

  .item-active {
    background: #eef1f4 !important;
  }

  .rule-item-content {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .rule-item-name {
    font-size: 13px;
    font-weight: 600;
    color: #1f2937;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .status-dot-badge {
    font-size: 10px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    display: inline-block;
    align-self: flex-start;
  }

  .badge-active {
    background: #def7ec;
    color: #03543f;
  }

  .badge-paused {
    background: #f3f4f6;
    color: #6b7280;
  }

  /* Main Editor Panel styling */
  .editor-main {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 12px;
    padding: 28px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  }

  .editor-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid #f3f4f6;
    padding-bottom: 16px;
    margin-bottom: 24px;
  }

  .editor-header h2 {
    font-size: 18px;
    font-weight: 600;
    color: #111827;
    margin: 0;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 16px;
  }

  .enable-toggle-container {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
  }

  .toggle-label-text {
    font-size: 13px;
    font-weight: 500;
    color: #4b5563;
  }

  .btn-primary {
    background: #008060;
    color: #ffffff;
    border: none;
    border-radius: 6px;
    padding: 8px 16px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.2s;
  }

  .btn-primary:hover {
    background: #006e52;
  }

  .rule-builder-form {
    display: flex;
    flex-direction: column;
    gap: 24px;
  }

  .form-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .section-label {
    font-size: 13px;
    font-weight: 600;
    color: #374151;
  }

  .input-text {
    width: 100%;
    padding: 10px 14px;
    border: 1px solid #d1d5db;
    border-radius: 8px;
    font-size: 13px;
    color: #1f2937;
    outline: none;
    transition: border-color 0.2s;
  }

  .input-text:focus {
    border-color: #008060;
  }

  /* Trigger styles */
  .trigger-group {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .trigger-text-pre {
    font-size: 13px;
    font-weight: 600;
    color: #6b7280;
  }

  .select-wrapper {
    position: relative;
  }

  .select-trigger {
    width: 220px;
  }

  .custom-select {
    width: 100%;
    padding: 10px 14px;
    border: 1px solid #d1d5db;
    border-radius: 8px;
    font-size: 13px;
    color: #1f2937;
    background: #ffffff;
    cursor: pointer;
    outline: none;
    appearance: none;
    background-image: url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 20 20'%3E%3Cpath stroke='%20%236B7280' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5' d='m6 8 4 4 4-4'/%3E%3C/svg%3E");
    background-position: right 10px center;
    background-repeat: no-repeat;
    background-size: 18px;
    padding-right: 32px;
  }

  /* Filters list styles */
  .filters-container {
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: #fafafb;
    border: 1px dashed #e5e7eb;
    border-radius: 10px;
    padding: 16px;
  }

  .filter-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .filter-select {
    padding: 8px 12px;
    border: 1px solid #d1d5db;
    border-radius: 6px;
    font-size: 13px;
    color: #1f2937;
    background: #ffffff;
    cursor: pointer;
    outline: none;
  }

  .select-field { width: 140px; }
  .select-operator { width: 120px; }
  .filter-value-input {
    flex-grow: 1;
    padding: 8px 12px;
    border: 1px solid #d1d5db;
    border-radius: 6px;
    font-size: 13px;
    color: #1f2937;
    outline: none;
  }

  .filter-value-input:focus {
    border-color: #008060;
  }

  .btn-delete {
    border: none;
    background: transparent;
    cursor: pointer;
    font-size: 13px;
    color: #9ca3af;
    padding: 8px;
    line-height: 1;
    border-radius: 4px;
  }

  .btn-delete:hover {
    color: #ef4444;
    background: #fee2e2;
  }

  .btn-add-link {
    border: none;
    background: transparent;
    color: #008060;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    align-self: flex-start;
    padding: 4px 0;
  }

  .btn-add-link:hover {
    text-decoration: underline;
  }

  /* Action Section styles */
  .action-row {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 6px;
  }

  .select-action { width: 160px; }
  .select-timing { width: 140px; }
  .action-connector {
    font-size: 13px;
    color: #6b7280;
    font-weight: 500;
  }

  /* Failure Block styles */
  .section-failure {
    background: #fdf2f2;
    border: 1px solid #fde8e8;
    border-radius: 10px;
    padding: 16px;
  }

  .failure-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 12px;
  }

  .failure-title {
    font-size: 13px;
    font-weight: 600;
    color: #9b1c1c;
  }

  .failure-badge {
    background: #fbd5d5;
    color: #9b1c1c;
    width: 20px;
    height: 20px;
    border-radius: 4px;
    display: grid;
    place-items: center;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }

  .failure-details-row {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13px;
    color: #9b1c1c;
  }

  .retry-select {
    padding: 6px 10px;
    border: 1px solid #fbd5d5;
    border-radius: 6px;
    font-size: 12px;
    color: #9b1c1c;
    background: #ffffff;
    outline: none;
    cursor: pointer;
  }

  .form-submit-panel {
    display: flex;
    justify-content: flex-end;
    border-top: 1px solid #f3f4f6;
    padding-top: 18px;
  }

  .btn-save-rule {
    background: #008060;
    color: #ffffff;
    border: none;
    border-radius: 8px;
    padding: 12px 24px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.2s;
  }

  .btn-save-rule:hover {
    background: #006e52;
  }

  .btn-save-rule:disabled {
    background: #d1d5db;
    color: #9ca3af;
    cursor: not-allowed;
  }

  .btn-delete-rule {
    background: #ef4444;
    color: #ffffff;
    border: none;
    border-radius: 8px;
    padding: 12px 24px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.2s;
    margin-right: 12px;
  }

  .btn-delete-rule:hover {
    background: #dc2626;
  }

  .btn-delete-rule:disabled {
    background: #fca5a5;
    color: #ffffff;
    cursor: not-allowed;
  }

  /* Right Sidebar Summary Pane */
  .rules-summary-pane {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 12px;
    padding: 20px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  }

  .summary-card h3 {
    font-size: 14px;
    font-weight: 700;
    color: #1f2937;
    margin: 0 0 16px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }

  .summary-details {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .summary-block {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .summary-label {
    font-size: 11px;
    color: #6b7280;
    font-weight: 500;
  }

  .summary-val {
    font-size: 13px;
    color: #1f2937;
    font-weight: 600;
  }

  .summary-divider {
    height: 1px;
    background: #f3f4f6;
    margin: 8px 0;
  }

  /* Global toggle switch styles */
  .switch {
    position: relative;
    display: inline-block;
    width: 42px;
    height: 22px;
    flex-shrink: 0;
  }

  .switch input {
    opacity: 0;
    width: 0;
    height: 0;
  }

  .slider {
    position: absolute;
    cursor: pointer;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background-color: #d1d5db;
    transition: .3s;
  }

  .slider:before {
    position: absolute;
    content: "";
    height: 16px;
    width: 16px;
    left: 3px;
    bottom: 3px;
    background-color: white;
    transition: .3s;
  }

  input:checked + .slider {
    background-color: #10b981;
  }

  input:checked + .slider:before {
    transform: translateX(20px);
  }

  .slider.round {
    border-radius: 34px;
  }

  .slider.round:before {
    border-radius: 50%;
  }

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
