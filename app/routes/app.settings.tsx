/* eslint-disable */
// @ts-nocheck
import type { LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useFetcher } from "react-router";
import { useState, useEffect } from "react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { connectMongo } from "../lib/mongodb.server";
import { Shop, ShopSettings, Invoice, AuditLog } from "../lib/models.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  await connectMongo();

  const [shop, settings, auditLogs] = await Promise.all([
    Shop.findOne({ shop_domain: session.shop }).lean<any>(),
    ShopSettings.findOne({ shop_domain: session.shop }).lean<any>(),
    AuditLog.find({ shop_domain: session.shop }).sort({ timestamp: -1 }).lean<any>(),
  ]);

  const missingRequired = !shop?.legal_name || !shop?.address1 || !shop?.country;

  return {
    shop: JSON.parse(JSON.stringify(shop ?? {})),
    settings: JSON.parse(JSON.stringify(settings ?? {})),
    auditLogs: JSON.parse(JSON.stringify(auditLogs ?? [])),
    missingRequired,
    smtpConfigured: Boolean(process.env.SMTP_HOST),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const section = form.get("section");

  await connectMongo();

  if (section === "upgrade_plan") {
    const updatedShop = await Shop.findOneAndUpdate(
      { shop_domain: session.shop },
      { $set: { plan: form.get("plan") || "free" } },
      { new: true }
    );
    return { ok: true, section, message: `Successfully upgraded to ${form.get("plan")} plan!`, shop: JSON.parse(JSON.stringify(updatedShop)) };
  }

  if (section === "cancel_plan") {
    const updatedShop = await Shop.findOneAndUpdate(
      { shop_domain: session.shop },
      { $set: { plan: "free" } },
      { new: true }
    );
    return { ok: true, section, message: "Subscription cancelled successfully.", shop: JSON.parse(JSON.stringify(updatedShop)) };
  }

  if (section === "business") {
    const updatedShop = await Shop.findOneAndUpdate(
      { shop_domain: session.shop },
      {
        $set: {
          store_name: form.get("store_name"),
          legal_name: form.get("legal_name"),
          tax_id: form.get("tax_id"),
          registration_number: form.get("registration_number"),
          bank_details: form.get("bank_details"),
          address1: form.get("address1"),
          zip: form.get("zip"),
          phone: form.get("phone"),
          email: form.get("email"),
          logo_url: form.get("logo_url"),
          timezone: form.get("timezone"),
        },
      },
      { upsert: true, new: true },
    );
    return { ok: true, section, message: "Business details saved!", shop: JSON.parse(JSON.stringify(updatedShop)) };
  }

  if (section === "general") {
    const oldShop = await Shop.findOne({ shop_domain: session.shop });
    const oldPrefix = oldShop?.invoice_prefix || "INV";
    const newPrefix = form.get("invoice_prefix") || "INV";

    const oldInvoiceCounter = oldShop?.invoice_counter ?? 1000;
    const oldPackingSlipCounter = oldShop?.packing_slip_counter ?? 1000;
    const oldCreditNoteCounter = oldShop?.credit_note_counter ?? 1000;

    const newInvoiceCounter = Number(form.get("invoice_counter") || 1000);
    const newPackingSlipCounter = Number(form.get("packing_slip_counter") || 1000);
    const newCreditNoteCounter = Number(form.get("credit_note_counter") || 1000);

    const hasCounterOverride =
      newInvoiceCounter !== oldInvoiceCounter ||
      newPackingSlipCounter !== oldPackingSlipCounter ||
      newCreditNoteCounter !== oldCreditNoteCounter;

    const userName = form.get("override_user") as string;
    const reason = form.get("override_reason") as string;

    if (hasCounterOverride && (!userName || !reason)) {
      return { 
        ok: false, 
        section, 
        error: "Name and Reason are required when manually overriding sequence counters." 
      };
    }

    // Save changes to Shop document
    const updatedShop = await Shop.findOneAndUpdate(
      { shop_domain: session.shop },
      {
        $set: {
          invoice_prefix: newPrefix,
          invoice_counter: newInvoiceCounter,
          packing_slip_prefix: form.get("packing_slip_prefix") || "PS",
          packing_slip_counter: newPackingSlipCounter,
          credit_note_prefix: form.get("credit_note_prefix") || "CN",
          credit_note_counter: newCreditNoteCounter,
          currency: form.get("currency"),
          language: form.get("language") || "en",
        },
      },
      { upsert: true, new: true }
    );

    // Write audit logs if counters were overridden
    if (hasCounterOverride) {
      if (newInvoiceCounter !== oldInvoiceCounter) {
        await AuditLog.create({
          shop_domain: session.shop,
          user: userName,
          action: "manual_numbering_override",
          document_type: "invoice",
          field_changed: "counter",
          old_value: String(oldInvoiceCounter),
          new_value: String(newInvoiceCounter),
          reason,
        });
      }

      if (newPackingSlipCounter !== oldPackingSlipCounter) {
        await AuditLog.create({
          shop_domain: session.shop,
          user: userName,
          action: "manual_numbering_override",
          document_type: "packing_slip",
          field_changed: "counter",
          old_value: String(oldPackingSlipCounter),
          new_value: String(newPackingSlipCounter),
          reason,
        });
      }

      if (newCreditNoteCounter !== oldCreditNoteCounter) {
        await AuditLog.create({
          shop_domain: session.shop,
          user: userName,
          action: "manual_numbering_override",
          document_type: "credit_note",
          field_changed: "counter",
          old_value: String(oldCreditNoteCounter),
          new_value: String(newCreditNoteCounter),
          reason,
        });
      }
    }

    const updatedSettings = await ShopSettings.findOneAndUpdate(
      { shop_domain: session.shop },
      {
        $set: {
          allow_customer_download: form.get("allow_customer_download") === "true",
          allow_pdf_download: form.get("allow_pdf_download") === "true",
          allow_csv_download: form.get("allow_csv_download") === "true",
          allow_credit_note_download: form.get("allow_credit_note_download") === "true",
          allow_packing_slip_download: form.get("allow_packing_slip_download") === "true",
          allow_draft_order_download: form.get("allow_draft_order_download") === "true",
          download_retention_days: Number(form.get("download_retention_days")) || 30,
        },
      },
      { upsert: true, new: true }
    );

    const updateInvoices = updatedSettings?.update_invoices_on_change !== false;
    const separator = newPrefix.endsWith("-") ? "" : "-";
    const prefixWithSeparator = `${newPrefix}${separator}`;

    console.log("[DEBUG] prefix sync checks:", {
      newPrefix,
      prefixWithSeparator,
      updateInvoices,
      shopDomain: session.shop
    });

    if (updateInvoices) {
      const invoices = await Invoice.find({ shop_domain: session.shop });
      console.log(`[DEBUG] scanning ${invoices.length} invoices for prefix alignment`);

      for (const inv of invoices) {
        if (!inv.invoice_number.startsWith(prefixWithSeparator)) {
          const match = inv.invoice_number.match(/\d+$/);
          console.log(`[DEBUG] prefix mismatch on invoice: ${inv.invoice_number}, match:`, match);
          if (match) {
            const counter = match[0];
            const newNumber = `${newPrefix}${separator}${counter}`;
            const updateResult = await Invoice.updateOne(
              { _id: inv._id },
              { $set: { invoice_number: newNumber, pdf_data: null } }
            );
            console.log(`[DEBUG] invoice ID ${inv._id} synced prefix to: ${newNumber}, result:`, updateResult);
          }
        }
      }
    }

    return { 
      ok: true, 
      section, 
      message: "General settings saved successfully!", 
      shop: JSON.parse(JSON.stringify(updatedShop)),
      settings: JSON.parse(JSON.stringify(updatedSettings)) 
    };
  }

  if (section === "orders_printing") {
    const updatedSettings = await ShopSettings.findOneAndUpdate(
      { shop_domain: session.shop },
      {
        $set: {
          generate_refund_after: form.get("generate_refund_after"),
          update_invoices_on_change: form.get("update_invoices_on_change") === "true",
          multi_download_format: form.get("multi_download_format"),
          filename_format: form.get("filename_format"),
          sort_product_items: form.get("sort_product_items"),
        },
      },
      { upsert: true, new: true },
    );
    return { ok: true, section, message: "Orders & printing options saved!", settings: JSON.parse(JSON.stringify(updatedSettings)) };
  }

  if (section === "email") {
    const updatedSettings = await ShopSettings.findOneAndUpdate(
      { shop_domain: session.shop },
      {
        $set: {
          custom_email_enabled: form.get("custom_email_enabled") === "true",
        },
      },
      { upsert: true, new: true }
    );

    const updatedShop = await Shop.findOneAndUpdate(
      { shop_domain: session.shop },
      {
        $set: {
          sender_name: form.get("sender_name"),
          reply_to_email: form.get("reply_to_email"),
        },
      },
      { upsert: true, new: true }
    );

    return { 
      ok: true, 
      section, 
      message: "Email sender settings saved!", 
      shop: JSON.parse(JSON.stringify(updatedShop)),
      settings: JSON.parse(JSON.stringify(updatedSettings)) 
    };
  }

  if (section === "storage") {
    const updatedSettings = await ShopSettings.findOneAndUpdate(
      { shop_domain: session.shop },
      {
        $set: {
          google_drive_connected: form.get("google_drive_connected") === "true",
          auto_upload_invoice: form.get("auto_upload_invoice") === "true",
          auto_upload_packing_slip: form.get("auto_upload_packing_slip") === "true",
          auto_upload_refund: form.get("auto_upload_refund") === "true",
        },
      },
      { upsert: true, new: true }
    );
    return { ok: true, section, message: "Online storage upload options saved!", settings: JSON.parse(JSON.stringify(updatedSettings)) };
  }

  if (section === "online_store") {
    const updatedSettings = await ShopSettings.findOneAndUpdate(
      { shop_domain: session.shop },
      {
        $set: {
          draft_order_create_enabled: form.get("draft_order_create_enabled") === "true",
          quotation_create_enabled: form.get("quotation_create_enabled") === "true",
        },
      },
      { upsert: true, new: true }
    );
    return { ok: true, section, message: "Online store widgets configurations saved!", settings: JSON.parse(JSON.stringify(updatedSettings)) };
  }

  return { ok: false, section, error: "Invalid section identifier" };
};

// ─── SVG Icons ─────────────────────────────────────────────────────────────────
const UserIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
);
const MailIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
);
const PrinterIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v5"/><rect x="6" y="14" width="12" height="8" rx="1"/></svg>
);
const StorageIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/></svg>
);
const StoreIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m2 7 4.41-3.67A2 2 0 0 1 7.73 3h8.54a2 2 0 0 1 1.32.33L22 7"/><path d="M4 12V9"/><path d="M12 12V9"/><path d="M16 12V9"/><path d="M20 12V9"/><path d="M3 12h18v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7Z"/></svg>
);
const DownloadIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
);
const SparklesIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>
);
const HomeIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
);
const CompanyIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="16" height="20" x="4" y="2" rx="2"/><line x1="9" x2="15" y1="22" y2="22"/><line x1="8" x2="8" y1="6" y2="6"/><line x1="12" x2="12" y1="6" y2="6"/><line x1="16" x2="16" y1="6" y2="6"/><line x1="8" x2="8" y1="10" y2="10"/><line x1="12" x2="12" y1="10" y2="10"/><line x1="16" x2="16" y1="10" y2="10"/><line x1="8" x2="8" y1="14" y2="14"/><line x1="12" x2="12" y1="14" y2="14"/><line x1="16" x2="16" y1="14" y2="14"/><line x1="8" x2="8" y1="18" y2="18"/><line x1="12" x2="12" y1="18" y2="18"/><line x1="16" x2="16" y1="18" y2="18"/></svg>
);
const TaxIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v20"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
);
const HashIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/></svg>
);
const BankIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01"/><path d="M18 12h.01"/></svg>
);
const MapPinIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
);
const PhoneIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
);
const ClockIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
);
const CheckIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
);
const InfoIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
);
const DocIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>
);

export default function Settings() {
  const data = useLoaderData<typeof loader>();
  const [shop, setShop] = useState(data.shop);
  const [settings, setSettings] = useState(data.settings);

  // Tab State
  const [activeTab, setActiveTab] = useState("My account");

  // Fetcher for Submitting edits
  const fetcher = useFetcher();
  const upgradeFetcher = useFetcher();

  // Dialog State
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);

  // Custom Toast State
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Banners Display states
  const [showEmailBanner, setShowEmailBanner] = useState(true);
  const [showStorageBanner, setShowStorageBanner] = useState(true);

  // Edit Mode states for Cards
  const [isEditingLogo, setIsEditingLogo] = useState(false);
  const [isEditingStore, setIsEditingStore] = useState(false);
  const [isEditingEmail, setIsEditingEmail] = useState(false);
  const [isEditingRefund, setIsEditingRefund] = useState(false);
  const [isEditingDownloadOptions, setIsEditingDownloadOptions] = useState(false);
  const [isEditingSort, setIsEditingSort] = useState(false);
  const [isEditingStorageAuto, setIsEditingStorageAuto] = useState(false);
  const [isEditingDraftOrder, setIsEditingDraftOrder] = useState(false);
  const [isEditingQuotation, setIsEditingQuotation] = useState(false);

  const [logoUrlInput, setLogoUrlInput] = useState(shop.logo_url || "");

  // Sync logo input state when edit starts or logo changes
  useEffect(() => {
    if (isEditingLogo) {
      setLogoUrlInput(shop.logo_url || "");
    }
  }, [isEditingLogo, shop.logo_url]);

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        if (event.target?.result) {
          setLogoUrlInput(event.target.result as string);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  // Synchronize state updates when action succeeds
  useEffect(() => {
    if (fetcher.data && fetcher.state === "idle") {
      if (fetcher.data.ok) {
        setToastMessage(fetcher.data.message || "Settings updated!");
        if (fetcher.data.shop) setShop(fetcher.data.shop);
        if (fetcher.data.settings) setSettings(fetcher.data.settings);

        // Turn off edit states
        setIsEditingLogo(false);
        setIsEditingStore(false);
        setIsEditingEmail(false);
        setIsEditingRefund(false);
        setIsEditingDownloadOptions(false);
        setIsEditingSort(false);
        setIsEditingStorageAuto(false);
        setIsEditingDraftOrder(false);
        setIsEditingQuotation(false);

        setTimeout(() => setToastMessage(null), 3000);
      } else if (fetcher.data.error) {
        setToastMessage("Error: " + fetcher.data.error);
        setTimeout(() => setToastMessage(null), 5000);
      }
    }
  }, [fetcher.data, fetcher.state]);

  useEffect(() => {
    if (upgradeFetcher.data && upgradeFetcher.state === "idle") {
      if (upgradeFetcher.data.ok) {
        setToastMessage(upgradeFetcher.data.message || "Plan updated!");
        if (upgradeFetcher.data.shop) setShop(upgradeFetcher.data.shop);
        setTimeout(() => setToastMessage(null), 3000);
      }
    }
  }, [upgradeFetcher.data, upgradeFetcher.state]);

  const isPremium = shop.plan && shop.plan !== "free";

  const renderActiveTabContent = () => {
    switch (activeTab) {
      case "My account":
        return (
          <>
            {/* Logo Card */}
            <div className="settings-card">
              <div className="card-header">
                <h2>Logo</h2>
                {!isEditingLogo ? (
                  <button className="btn-edit" onClick={() => setIsEditingLogo(true)}>Edit</button>
                ) : (
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button className="btn-edit btn-secondary" onClick={() => setIsEditingLogo(false)}>Cancel</button>
                    <button 
                      className="btn-edit btn-primary" 
                      onClick={() => document.getElementById("logo-form")?.requestSubmit()}
                      disabled={fetcher.state === "submitting"}
                    >
                      {fetcher.state === "submitting" ? "Saving..." : "Save"}
                    </button>
                  </div>
                )}
              </div>
              
              {!isEditingLogo ? (
                <div className="logo-preview-container">
                  {shop.logo_url ? (
                    <img src={shop.logo_url} alt="Store logo" className="logo-img" />
                  ) : (
                    <div className="logo-preview">LOGO</div>
                  )}
                </div>
              ) : (
                <fetcher.Form method="post" id="logo-form">
                  <input type="hidden" name="section" value="business" />
                  {/* Keep other details so we do not overwrite them with empty values */}
                  <input type="hidden" name="store_name" value={shop.store_name || ""} />
                  <input type="hidden" name="legal_name" value={shop.legal_name || ""} />
                  <input type="hidden" name="tax_id" value={shop.tax_id || ""} />
                  <input type="hidden" name="registration_number" value={shop.registration_number || ""} />
                  <input type="hidden" name="bank_details" value={shop.bank_details || ""} />
                  <input type="hidden" name="address1" value={shop.address1 || ""} />
                  <input type="hidden" name="zip" value={shop.zip || ""} />
                  <input type="hidden" name="phone" value={shop.phone || ""} />
                  <input type="hidden" name="email" value={shop.email || ""} />
                  <input type="hidden" name="timezone" value={shop.timezone || ""} />

                  <div className="form-group" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                    <div style={{ display: "flex", gap: "15px", alignItems: "center", marginBottom: "8px" }}>
                      {logoUrlInput ? (
                        <img src={logoUrlInput} alt="Logo preview" style={{ maxWidth: "80px", maxHeight: "80px", borderRadius: "4px", border: "1px solid #e5e7eb", objectFit: "contain" }} />
                      ) : (
                        <div style={{ width: "80px", height: "80px", background: "#f3f4f6", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "4px", border: "1px solid #e5e7eb", color: "#9ca3af", fontSize: "12px", fontWeight: "bold" }}>LOGO</div>
                      )}
                      <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
                        <label style={{ display: "inline-block", padding: "6px 12px", background: "#008060", color: "#ffffff", borderRadius: "4px", cursor: "pointer", fontSize: "13px", fontWeight: "600", textAlign: "center" }}>
                          Choose file
                          <input 
                            type="file" 
                            accept="image/*" 
                            onChange={handleLogoFileChange} 
                            style={{ display: "none" }} 
                          />
                        </label>
                        {logoUrlInput && (
                          <button 
                            type="button" 
                            onClick={() => setLogoUrlInput("")} 
                            style={{ padding: "4px 8px", background: "transparent", color: "#ef4444", border: "none", cursor: "pointer", fontSize: "12px", textDecoration: "underline", textAlign: "left" }}
                          >
                            Remove Logo
                          </button>
                        )}
                      </div>
                    </div>

                    <div>
                      <label style={{ display: "block", marginBottom: "4px", fontSize: "13px", fontWeight: "500" }}>Logo URL (Or Paste URL)</label>
                      <input 
                        type="text" 
                        name="logo_url" 
                        value={logoUrlInput} 
                        onChange={(e) => setLogoUrlInput(e.target.value)} 
                        placeholder="https://cdn.shopify.com/files/...png" 
                        className="input-text" 
                        style={{ width: "100%", padding: "8px", border: "1px solid #d1d5db", borderRadius: "4px" }}
                      />
                      <span className="help-text">You can upload an image from your computer, or paste a hosted image URL.</span>
                    </div>
                  </div>
                </fetcher.Form>
              )}
            </div>

            {/* Store Information Card */}
            <div className="settings-card">
              <div className="card-header">
                <h2>Store information</h2>
                {!isEditingStore ? (
                  <button className="btn-edit" onClick={() => setIsEditingStore(true)}>Edit</button>
                ) : (
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button className="btn-edit btn-secondary" onClick={() => setIsEditingStore(false)}>Cancel</button>
                    <button 
                      className="btn-edit btn-primary" 
                      onClick={() => document.getElementById("store-form")?.requestSubmit()}
                      disabled={fetcher.state === "submitting"}
                    >
                      {fetcher.state === "submitting" ? "Saving..." : "Save"}
                    </button>
                  </div>
                )}
              </div>

              {!isEditingStore ? (
                <div className="details-container">
                  <div className="details-section">
                    <h3>Business Details</h3>
                    <div className="details-grid">
                      <div className="detail-item">
                        <div className="detail-icon"><HomeIcon /></div>
                        <div className="detail-texts">
                          <span className="detail-label">Store Name</span>
                          <span className="detail-value">{shop.store_name || shop.legal_name || "—"}</span>
                        </div>
                      </div>
                      <div className="detail-item">
                        <div className="detail-icon"><CompanyIcon /></div>
                        <div className="detail-texts">
                          <span className="detail-label">Company Name</span>
                          <span className="detail-value">{shop.legal_name || "—"}</span>
                        </div>
                      </div>
                      <div className="detail-item">
                        <div className="detail-icon"><TaxIcon /></div>
                        <div className="detail-texts">
                          <span className="detail-label">Tax Number</span>
                          <span className="detail-value">{shop.tax_id || "—"}</span>
                        </div>
                      </div>
                      <div className="detail-item">
                        <div className="detail-icon"><HashIcon /></div>
                        <div className="detail-texts">
                          <span className="detail-label">Registration number</span>
                          <span className="detail-value">{shop.registration_number || "—"}</span>
                        </div>
                      </div>
                      <div className="detail-item" style={{ gridColumn: "span 2" }}>
                        <div className="detail-icon"><BankIcon /></div>
                        <div className="detail-texts">
                          <span className="detail-label">Bank Details</span>
                          <span className="detail-value" style={{ whiteSpace: "pre-line" }}>{shop.bank_details || "—"}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <hr className="divider" />

                  <div className="details-section" style={{ marginTop: "20px" }}>
                    <h3>Contact & Location</h3>
                    <div className="details-grid">
                      <div className="detail-item">
                        <div className="detail-icon"><MapPinIcon /></div>
                        <div className="detail-texts">
                          <span className="detail-label">Address</span>
                          <span className="detail-value">{shop.address1 || "—"}</span>
                        </div>
                      </div>
                      <div className="detail-item">
                        <div className="detail-icon"><HashIcon /></div>
                        <div className="detail-texts">
                          <span className="detail-label">Zip Code</span>
                          <span className="detail-value">{shop.zip || "—"}</span>
                        </div>
                      </div>
                      <div className="detail-item">
                        <div className="detail-icon"><PhoneIcon /></div>
                        <div className="detail-texts">
                          <span className="detail-label">Phone Number</span>
                          <span className="detail-value">{shop.phone || "—"}</span>
                        </div>
                      </div>
                      <div className="detail-item">
                        <div className="detail-icon"><MailIcon /></div>
                        <div className="detail-texts">
                          <span className="detail-label">Email</span>
                          <span className="detail-value">{shop.email || "—"}</span>
                        </div>
                      </div>
                      <div className="detail-item">
                        <div className="detail-icon"><ClockIcon /></div>
                        <div className="detail-texts">
                          <span className="detail-label">Timezone</span>
                          <span className="detail-value">{shop.timezone || "—"}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <fetcher.Form method="post" id="store-form">
                  <input type="hidden" name="section" value="business" />
                  <input type="hidden" name="logo_url" value={shop.logo_url || ""} />

                  <div className="edit-form-grid">
                    <div className="form-group">
                      <label>Store Name</label>
                      <input type="text" name="store_name" defaultValue={shop.store_name || ""} className="input-text" />
                    </div>
                    <div className="form-group">
                      <label>Company Name</label>
                      <input type="text" name="legal_name" defaultValue={shop.legal_name || ""} className="input-text" />
                    </div>
                    <div className="form-group">
                      <label>Tax Number</label>
                      <input type="text" name="tax_id" defaultValue={shop.tax_id || ""} className="input-text" />
                    </div>
                    <div className="form-group">
                      <label>Registration number</label>
                      <input type="text" name="registration_number" defaultValue={shop.registration_number || ""} className="input-text" />
                    </div>
                    <div className="form-group" style={{ gridColumn: "span 2" }}>
                      <label>Bank Details</label>
                      <textarea name="bank_details" defaultValue={shop.bank_details || ""} className="input-text textarea-input" rows={2} />
                    </div>
                    <div className="form-group">
                      <label>Address</label>
                      <input type="text" name="address1" defaultValue={shop.address1 || ""} className="input-text" />
                    </div>
                    <div className="form-group">
                      <label>Zip Code</label>
                      <input type="text" name="zip" defaultValue={shop.zip || ""} className="input-text" />
                    </div>
                    <div className="form-group">
                      <label>Phone Number</label>
                      <input type="text" name="phone" defaultValue={shop.phone || ""} className="input-text" />
                    </div>
                    <div className="form-group">
                      <label>Email</label>
                      <input type="email" name="email" defaultValue={shop.email || ""} className="input-text" />
                    </div>
                    <div className="form-group">
                      <label>Timezone</label>
                      <input type="text" name="timezone" defaultValue={shop.timezone || ""} className="input-text" />
                    </div>
                  </div>
                </fetcher.Form>
              )}
            </div>

            {/* Plan Details Card */}
            {/* <div className="settings-card">
              <div className="card-header" style={{ marginBottom: "4px" }}>
                <h2>Your plan details</h2>
              </div>
              <p className="card-subtitle">Information about your current plan</p>
              
              <table className="plan-table">
                <tbody>
                  <tr>
                    <td className="label">Plan name</td>
                    <td className="value" style={{ textTransform: "uppercase", color: isPremium ? "#008060" : "#111827" }}>
                      {isPremium ? "PREMIUM PLAN" : "FREE PLAN"}
                    </td>
                  </tr>
                  <tr>
                    <td className="label">Member Since</td>
                    <td className="value">
                      {shop.installed_at 
                        ? new Date(shop.installed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                        : "Jun, 30 2026"}
                    </td>
                  </tr>
                  <tr>
                    <td className="label">Billing Cycle</td>
                    <td className="value">Every 1 month</td>
                  </tr>
                  <tr>
                    <td className="label">Recurring charge</td>
                    <td className="value">{isPremium ? "$9.99" : "$0"}</td>
                  </tr>
                  <tr>
                    <td className="label">Discount</td>
                    <td className="value">$0</td>
                  </tr>
                </tbody>
              </table>

              <div className="plan-actions">
                {!isPremium ? (
                  <button className="btn-action btn-primary" onClick={() => setShowUpgradeModal(true)}>Upgrade Plan</button>
                ) : (
                  <div style={{ display: "flex", gap: "12px", alignItems: "center" }}>
                    <button className="btn-action btn-secondary" onClick={() => setShowUpgradeModal(true)}>Change Plan</button>
                    <upgradeFetcher.Form method="post">
                      <input type="hidden" name="section" value="cancel_plan" />
                      <button type="submit" className="btn-danger-text">Cancel subscription</button>
                    </upgradeFetcher.Form>
                  </div>
                )}
              </div>
            </div> */}
          </>
        );
      case "Email configuration":
        return (
          <>
            {showEmailBanner && !isPremium && (
              <div className="upgrade-banner">
                <div style={{ display: "flex", gap: "12px" }}>
                  <div className="banner-icon-container" style={{ color: "#0284c7" }}><InfoIcon /></div>
                  <div>
                    <h4 style={{ fontWeight: 600, color: "#0369a1", fontSize: "14px", margin: "0 0 4px" }}>Upgrade to unlock this feature</h4>
                    <p style={{ color: "#075985", fontSize: "13px", margin: 0 }}>
                      This feature is only available in the <span className="badge-premium" style={{ margin: "0 4px", background: "#bae6fd", color: "#0369a1" }}>★ Pro</span> or <strong>higher</strong> plan. You can start a <strong>14-day free trial</strong> or <strong>upgrade your plan</strong> to try it out.
                    </p>
                  </div>
                </div>
                <button className="banner-close" onClick={() => setShowEmailBanner(false)}>×</button>
              </div>
            )}

            <div className="settings-card" style={{ opacity: isPremium ? 1 : 0.85 }}>
              <div className="card-header">
                <h2>Email sender</h2>
                {isPremium ? (
                  !isEditingEmail ? (
                    <button className="btn-edit" onClick={() => setIsEditingEmail(true)}>Edit</button>
                  ) : (
                    <div style={{ display: "flex", gap: "8px" }}>
                      <button className="btn-edit btn-secondary" onClick={() => setIsEditingEmail(false)}>Cancel</button>
                      <button 
                        className="btn-edit btn-primary" 
                        onClick={() => document.getElementById("email-form")?.requestSubmit()}
                        disabled={fetcher.state === "submitting"}
                      >
                        {fetcher.state === "submitting" ? "Saving..." : "Save"}
                      </button>
                    </div>
                  )
                ) : (
                  <button className="btn-edit" onClick={() => setShowUpgradeModal(true)}>Edit</button>
                )}
              </div>

              {!isEditingEmail ? (
                <div className="detail-item">
                  <div className="detail-icon"><MailIcon /></div>
                  <div className="detail-texts">
                    <span className="detail-label">Custom email</span>
                    <span className="detail-value">{settings.custom_email_enabled && isPremium ? "Enabled" : "Disabled"}</span>
                    {settings.custom_email_enabled && isPremium && (
                      <span className="detail-label" style={{ marginTop: "4px", fontSize: "13px" }}>
                        From: <strong>{shop.sender_name || "Not set"}</strong> &lt;{shop.reply_to_email || "Not set"}&gt;
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <fetcher.Form method="post" id="email-form">
                  <input type="hidden" name="section" value="email" />
                  <div className="edit-form-grid">
                    <div className="form-group" style={{ gridColumn: "span 2" }}>
                      <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" }}>
                        <input 
                          type="checkbox" 
                          name="custom_email_enabled" 
                          value="true" 
                          defaultChecked={settings.custom_email_enabled === true} 
                          style={{ width: "16px", height: "16px" }}
                        />
                        <span>Enable Custom SMTP email sender settings</span>
                      </label>
                    </div>
                    <div className="form-group">
                      <label>Sender Display Name</label>
                      <input 
                        type="text" 
                        name="sender_name" 
                        defaultValue={shop.sender_name || ""} 
                        placeholder="e.g. Acme Billing" 
                        className="input-text" 
                      />
                    </div>
                    <div className="form-group">
                      <label>Reply-to Email Address</label>
                      <input 
                        type="email" 
                        name="reply_to_email" 
                        defaultValue={shop.reply_to_email || ""} 
                        placeholder="e.g. billing@acme.com" 
                        className="input-text" 
                      />
                    </div>
                  </div>
                </fetcher.Form>
              )}
            </div>
          </>
        );
      case "Orders & Printing":
        return (
          <>
            {/* Refund & Updates Card */}
            <div className="settings-card">
              <div className="card-header">
                <h2>Refund & Updates</h2>
                {!isEditingRefund ? (
                  <button className="btn-edit" onClick={() => setIsEditingRefund(true)}>Edit</button>
                ) : (
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button className="btn-edit btn-secondary" onClick={() => setIsEditingRefund(false)}>Cancel</button>
                    <button 
                      className="btn-edit btn-primary" 
                      onClick={() => document.getElementById("refund-form")?.requestSubmit()}
                      disabled={fetcher.state === "submitting"}
                    >
                      {fetcher.state === "submitting" ? "Saving..." : "Save"}
                    </button>
                  </div>
                )}
              </div>

              {!isEditingRefund ? (
                <div className="details-grid">
                  <div className="detail-item">
                    <div className="detail-icon"><PrinterIcon /></div>
                    <div className="detail-texts">
                      <span className="detail-label">Generate refund after</span>
                      <span className="detail-value">{settings.generate_refund_after || "Created"}</span>
                    </div>
                  </div>
                  <div className="detail-item">
                    <div className="detail-icon"><DocIcon /></div>
                    <div className="detail-texts">
                      <span className="detail-label">Update invoices after changes</span>
                      <span className="detail-value">{settings.update_invoices_on_change !== false ? "Yes" : "No"}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <fetcher.Form method="post" id="refund-form">
                  <input type="hidden" name="section" value="orders_printing" />
                  {/* Preserve other options */}
                  <input type="hidden" name="multi_download_format" value={settings.multi_download_format || "zip"} />
                  <input type="hidden" name="filename_format" value={settings.filename_format || "exclude_prefix_suffix"} />
                  <input type="hidden" name="sort_product_items" value={settings.sort_product_items || "default"} />

                  <div className="edit-form-grid">
                    <div className="form-group">
                      <label>Generate refund after</label>
                      <select name="generate_refund_after" defaultValue={settings.generate_refund_after || "Created"} className="input-select">
                        <option value="Created">Created</option>
                        <option value="Paid">Paid</option>
                        <option value="Fulfilled">Fulfilled</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label>Update invoices after changes</label>
                      <select name="update_invoices_on_change" defaultValue={settings.update_invoices_on_change !== false ? "true" : "false"} className="input-select">
                        <option value="true">Yes</option>
                        <option value="false">No</option>
                      </select>
                    </div>
                  </div>
                </fetcher.Form>
              )}
            </div>

            {/* Download Options Card */}
            <div className="settings-card">
              <div className="card-header">
                <h2>Download Options</h2>
                {!isEditingDownloadOptions ? (
                  <button className="btn-edit" onClick={() => setIsEditingDownloadOptions(true)}>Edit</button>
                ) : (
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button className="btn-edit btn-secondary" onClick={() => setIsEditingDownloadOptions(false)}>Cancel</button>
                    <button 
                      className="btn-edit btn-primary" 
                      onClick={() => document.getElementById("download-options-form")?.requestSubmit()}
                      disabled={fetcher.state === "submitting"}
                    >
                      {fetcher.state === "submitting" ? "Saving..." : "Save"}
                    </button>
                  </div>
                )}
              </div>

              {!isEditingDownloadOptions ? (
                <div className="details-grid">
                  <div className="detail-item">
                    <div className="detail-icon"><DownloadIcon /></div>
                    <div className="detail-texts">
                      <span className="detail-label">Multi-download options</span>
                      <span className="detail-value">
                        {settings.multi_download_format === "individual" 
                          ? "Download individually" 
                          : "Download as 1 compressed .zip file"}
                      </span>
                    </div>
                  </div>
                  <div className="detail-item">
                    <div className="detail-icon"><DownloadIcon /></div>
                    <div className="detail-texts">
                      <span className="detail-label">Downloaded filename with prefix and suffix</span>
                      <span className="detail-value">
                        {settings.filename_format === "include" 
                          ? "Include prefix and suffix" 
                          : "Exclude prefix and suffix"}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <fetcher.Form method="post" id="download-options-form">
                  <input type="hidden" name="section" value="orders_printing" />
                  {/* Preserve others */}
                  <input type="hidden" name="generate_refund_after" value={settings.generate_refund_after || "Created"} />
                  <input type="hidden" name="update_invoices_on_change" value={settings.update_invoices_on_change !== false ? "true" : "false"} />
                  <input type="hidden" name="sort_product_items" value={settings.sort_product_items || "default"} />

                  <div className="edit-form-grid">
                    <div className="form-group">
                      <label>Multi-download options</label>
                      <select name="multi_download_format" defaultValue={settings.multi_download_format || "zip"} className="input-select">
                        <option value="zip">Download as 1 compressed .zip file</option>
                        <option value="individual">Download individually</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label>Downloaded filename format</label>
                      <select name="filename_format" defaultValue={settings.filename_format || "exclude_prefix_suffix"} className="input-select">
                        <option value="exclude_prefix_suffix">Exclude prefix and suffix</option>
                        <option value="include">Include prefix and suffix</option>
                      </select>
                    </div>
                  </div>
                </fetcher.Form>
              )}
            </div>

            {/* Sorting Card */}
            <div className="settings-card">
              <div className="card-header">
                <h2>Sorting & Organization</h2>
                {!isEditingSort ? (
                  <button className="btn-edit" onClick={() => setIsEditingSort(true)}>Edit</button>
                ) : (
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button className="btn-edit btn-secondary" onClick={() => setIsEditingSort(false)}>Cancel</button>
                    <button 
                      className="btn-edit btn-primary" 
                      onClick={() => document.getElementById("sort-form")?.requestSubmit()}
                      disabled={fetcher.state === "submitting"}
                    >
                      {fetcher.state === "submitting" ? "Saving..." : "Save"}
                    </button>
                  </div>
                )}
              </div>

              {!isEditingSort ? (
                <div className="detail-item">
                  <div className="detail-icon" style={{ transform: "rotate(90deg)" }}><CheckIcon /></div>
                  <div className="detail-texts">
                    <span className="detail-label">Sort product items</span>
                    <span className="detail-value" style={{ textTransform: "capitalize" }}>{settings.sort_product_items || "Default"}</span>
                  </div>
                </div>
              ) : (
                <fetcher.Form method="post" id="sort-form">
                  <input type="hidden" name="section" value="orders_printing" />
                  {/* Preserve others */}
                  <input type="hidden" name="generate_refund_after" value={settings.generate_refund_after || "Created"} />
                  <input type="hidden" name="update_invoices_on_change" value={settings.update_invoices_on_change !== false ? "true" : "false"} />
                  <input type="hidden" name="multi_download_format" value={settings.multi_download_format || "zip"} />
                  <input type="hidden" name="filename_format" value={settings.filename_format || "exclude_prefix_suffix"} />

                  <div className="form-group" style={{ maxWidth: "50%" }}>
                    <label>Sort product items</label>
                    <select name="sort_product_items" defaultValue={settings.sort_product_items || "default"} className="input-select">
                      <option value="default">Default</option>
                      <option value="sku">By SKU</option>
                      <option value="title">By Title</option>
                    </select>
                  </div>
                </fetcher.Form>
              )}
            </div>
          </>
        );
      case "Online Storage":
        return (
          <>
            {showStorageBanner && !isPremium && (
              <div className="upgrade-banner">
                <div style={{ display: "flex", gap: "12px" }}>
                  <div className="banner-icon-container" style={{ color: "#0284c7" }}><InfoIcon /></div>
                  <div>
                    <h4 style={{ fontWeight: 600, color: "#0369a1", fontSize: "14px", margin: "0 0 4px" }}>Upgrade to unlock this feature</h4>
                    <p style={{ color: "#075985", fontSize: "13px", margin: 0 }}>
                      This feature is only available in the <span className="badge-premium" style={{ margin: "0 4px", background: "#bae6fd", color: "#0369a1" }}>★ Pro</span> or <strong>higher</strong> plan. You can start a <strong>14-day free trial</strong> or <strong>upgrade your plan</strong> to try it out.
                    </p>
                  </div>
                </div>
                <button className="banner-close" onClick={() => setShowStorageBanner(false)}>×</button>
              </div>
            )}

            {/* Google Drive Card */}
            <div className="settings-card" style={{ opacity: isPremium ? 1 : 0.85 }}>
              <div className="google-drive-row">
                <div style={{ display: "flex", gap: "16px", alignItems: "flex-start" }}>
                  <div className="gdrive-logo-box">
                    <svg viewBox="0 0 36 36" width="32" height="32">
                      <path fill="#00A859" d="M12.4 23.3L6.1 12.2l12.4-2.2 6.3 11.1z"/>
                      <path fill="#00579E" d="M24.8 21.1L18.5 32.2l-12.4-2.2 6.3-11.1z"/>
                      <path fill="#FFC107" d="M18.5 10L24.8 21.1l-6.3 11.1h-12.4l6.3-11.1z"/>
                      <path fill="#000" fillOpacity=".15" d="M18.5 10l6.3 11.1-6.3 11.1z"/>
                    </svg>
                  </div>
                  <div>
                    <h3 style={{ fontSize: "15px", fontWeight: 600, color: "#111827", margin: "0 0 4px" }}>Google Drive</h3>
                    <p style={{ fontSize: "13px", color: "#4b5563", margin: 0 }}>
                      Connect Google Drive to manually and automatically sync your invoices, packing slips, and refunds.
                    </p>
                  </div>
                </div>
                <button 
                  className={`btn-action ${settings.google_drive_connected && isPremium ? "btn-secondary" : "btn-primary"}`}
                  disabled={!isPremium}
                  onClick={() => {
                    if (isPremium) {
                      // Submit connection toggle
                      const fd = new FormData();
                      fd.append("section", "storage");
                      fd.append("google_drive_connected", settings.google_drive_connected ? "false" : "true");
                      fd.append("auto_upload_invoice", settings.auto_upload_invoice ? "true" : "false");
                      fd.append("auto_upload_packing_slip", settings.auto_upload_packing_slip ? "true" : "false");
                      fd.append("auto_upload_refund", settings.auto_upload_refund ? "true" : "false");
                      fetcher.submit(fd, { method: "post" });
                    }
                  }}
                  style={{ minWidth: "90px" }}
                >
                  {settings.google_drive_connected && isPremium ? "Disconnect" : "Connect"}
                </button>
              </div>
            </div>

            {/* Auto Upload Card */}
            <div className="settings-card" style={{ opacity: isPremium ? 1 : 0.85 }}>
              <div className="card-header">
                <div>
                  <h2 style={{ margin: 0 }}>Auto upload</h2>
                  <p className="card-subtitle" style={{ marginTop: "4px", marginBottom: 0 }}>
                    Upload invoice, packing slip, refund automatically to Google Drive.
                  </p>
                </div>
                {isPremium ? (
                  !isEditingStorageAuto ? (
                    <button className="btn-edit" onClick={() => setIsEditingStorageAuto(true)}>Edit</button>
                  ) : (
                    <div style={{ display: "flex", gap: "8px" }}>
                      <button className="btn-edit btn-secondary" onClick={() => setIsEditingStorageAuto(false)}>Cancel</button>
                      <button 
                        className="btn-edit btn-primary" 
                        onClick={() => document.getElementById("storage-auto-form")?.requestSubmit()}
                        disabled={fetcher.state === "submitting"}
                      >
                        {fetcher.state === "submitting" ? "Saving..." : "Save"}
                      </button>
                    </div>
                  )
                ) : (
                  <button className="btn-edit" onClick={() => setShowUpgradeModal(true)}>Edit</button>
                )}
              </div>

              {!isEditingStorageAuto ? (
                <div className="details-grid">
                  <div className="detail-item">
                    <div className="detail-icon"><DocIcon /></div>
                    <div className="detail-texts">
                      <span className="detail-label">Auto upload Invoice</span>
                      <span className="detail-value">{settings.auto_upload_invoice && isPremium ? "Enabled" : "Disabled"}</span>
                    </div>
                  </div>
                  <div className="detail-item">
                    <div className="detail-icon"><StorageIcon /></div>
                    <div className="detail-texts">
                      <span className="detail-label">Auto upload Packing slip</span>
                      <span className="detail-value">{settings.auto_upload_packing_slip && isPremium ? "Enabled" : "Disabled"}</span>
                    </div>
                  </div>
                  <div className="detail-item">
                    <div className="detail-icon"><PrinterIcon /></div>
                    <div className="detail-texts">
                      <span className="detail-label">Auto upload Refund</span>
                      <span className="detail-value">{settings.auto_upload_refund && isPremium ? "Enabled" : "Disabled"}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <fetcher.Form method="post" id="storage-auto-form">
                  <input type="hidden" name="section" value="storage" />
                  <input type="hidden" name="google_drive_connected" value={settings.google_drive_connected ? "true" : "false"} />
                  <div className="edit-form-grid" style={{ gridTemplateColumns: "1fr" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer" }}>
                      <input 
                        type="checkbox" 
                        name="auto_upload_invoice" 
                        value="true" 
                        defaultChecked={settings.auto_upload_invoice === true} 
                        style={{ width: "16px", height: "16px" }}
                      />
                      <span>Auto upload Invoices to Google Drive</span>
                    </label>
                    <label style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer" }}>
                      <input 
                        type="checkbox" 
                        name="auto_upload_packing_slip" 
                        value="true" 
                        defaultChecked={settings.auto_upload_packing_slip === true} 
                        style={{ width: "16px", height: "16px" }}
                      />
                      <span>Auto upload Packing Slips to Google Drive</span>
                    </label>
                    <label style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer" }}>
                      <input 
                        type="checkbox" 
                        name="auto_upload_refund" 
                        value="true" 
                        defaultChecked={settings.auto_upload_refund === true} 
                        style={{ width: "16px", height: "16px" }}
                      />
                      <span>Auto upload Refund Credit Notes to Google Drive</span>
                    </label>
                  </div>
                </fetcher.Form>
              )}
            </div>
          </>
        );
      case "Online Store":
        return (
          <>
            <div className="tips-banner">
              <div style={{ display: "flex", gap: "12px", alignItems: "flex-start" }}>
                <div style={{ color: "#0284c7" }}><InfoIcon /></div>
                <div>
                  <h4 style={{ fontWeight: 600, color: "#0369a1", fontSize: "14px", margin: "0 0 4px" }}>Tips</h4>
                  <p style={{ color: "#075985", fontSize: "13px", margin: "0 0 10px" }}>
                    This feature allows you to add a button to your online store.
                  </p>
                  <button className="btn-action btn-secondary" style={{ padding: "4px 10px", fontSize: "12px" }}>Learn more</button>
                </div>
              </div>
            </div>

            {/* Draft Order Create Card */}
            <div className="settings-card">
              <div className="card-header">
                <h2 style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span>Draft Order Create</span>
                  <span className="badge-premium">★ Pro</span>
                </h2>
                <button 
                  className={`btn-action ${settings.draft_order_create_enabled && isPremium ? "btn-secondary" : "btn-primary"}`}
                  onClick={() => {
                    if (!isPremium) {
                      setShowUpgradeModal(true);
                      return;
                    }
                    const fd = new FormData();
                    fd.append("section", "online_store");
                    fd.append("draft_order_create_enabled", settings.draft_order_create_enabled ? "false" : "true");
                    fd.append("quotation_create_enabled", settings.quotation_create_enabled ? "true" : "false");
                    fetcher.submit(fd, { method: "post" });
                  }}
                  style={{ minWidth: "80px" }}
                >
                  {settings.draft_order_create_enabled && isPremium ? "Disable" : "Enable"}
                </button>
              </div>

              <div style={{ fontSize: "13px", color: "#4B5563", display: "flex", flexDirection: "column", gap: "12px" }}>
                <p style={{ margin: 0 }}>
                  Add a Draft Order Create button to cart page. <a href="#" style={{ color: "#008060", textDecoration: "underline" }}>Click here</a> for instructions.
                </p>
                <p style={{ margin: 0 }}>
                  This feature require to update the <code className="code-badge">write_draft_orders</code> shopify scope to access draft orders create. Please click <button className="btn-edit" style={{ padding: "2px 8px", fontSize: "11px" }} disabled>Update scope</button> to update.
                </p>

                <div className="subbox-settings">
                  <h4 style={{ fontWeight: 600, color: "#1f2937", margin: "0 0 10px", fontSize: "13px" }}>Email configuration</h4>
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", opacity: 0.65, cursor: "not-allowed" }}>
                      <input type="checkbox" defaultChecked disabled style={{ width: "15px", height: "15px" }} />
                      <span>Send email to customer when creating draft order</span>
                    </label>
                    <p style={{ fontSize: "12px", color: "#6b7280", margin: "0 0 0 23px" }}>
                      Automatically send email with PDF invoice to customer when a draft order is created
                    </p>
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", opacity: 0.65, cursor: "not-allowed" }}>
                      <input type="checkbox" defaultChecked disabled style={{ width: "15px", height: "15px" }} />
                      <span>Send email to merchant when creating draft order</span>
                    </label>
                    <p style={{ fontSize: "12px", color: "#6b7280", margin: "0 0 0 23px" }}>
                      Automatically send email with PDF invoice to merchant when a draft order is created
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Quotation Create Card */}
            <div className="settings-card">
              <div className="card-header">
                <h2 style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span>Quotation Create</span>
                  <span className="badge-premium">★ Pro</span>
                </h2>
                <button 
                  className={`btn-action ${settings.quotation_create_enabled && isPremium ? "btn-secondary" : "btn-primary"}`}
                  onClick={() => {
                    if (!isPremium) {
                      setShowUpgradeModal(true);
                      return;
                    }
                    const fd = new FormData();
                    fd.append("section", "online_store");
                    fd.append("draft_order_create_enabled", settings.draft_order_create_enabled ? "true" : "false");
                    fd.append("quotation_create_enabled", settings.quotation_create_enabled ? "false" : "true");
                    fetcher.submit(fd, { method: "post" });
                  }}
                  style={{ minWidth: "80px" }}
                >
                  {settings.quotation_create_enabled && isPremium ? "Disable" : "Enable"}
                </button>
              </div>
              <p style={{ fontSize: "13px", color: "#4b5563", margin: 0 }}>
                Add a Quotation Create button to cart page. <a href="#" style={{ color: "#008060", textDecoration: "underline" }}>Click here</a> for instructions.
              </p>
            </div>
          </>
        );
      case "General":
        return (
          <div className="settings-card">
            <div className="card-header">
              <h2>General configurations</h2>
              <div style={{ display: "flex", gap: "8px" }}>
                <button 
                  className="btn-edit btn-primary" 
                  onClick={() => document.getElementById("general-form")?.requestSubmit()}
                  disabled={fetcher.state === "submitting"}
                >
                  {fetcher.state === "submitting" ? "Saving..." : "Save general"}
                </button>
              </div>
            </div>

            <fetcher.Form method="post" id="general-form">
              <input type="hidden" name="section" value="general" />
              <div className="edit-form-grid">
                <div className="form-group" style={{ gridColumn: "span 2" }}>
                  <h3 style={{ fontSize: "14px", fontWeight: 600, color: "#111827", margin: "10px 0 14px" }}>
                    Document Numbering & Sequences
                  </h3>
                  
                  <div style={{ display: "flex", flexDirection: "column", gap: "16px", marginBottom: "16px" }}>
                    {/* Invoices */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      <span style={{ fontSize: "12.5px", fontWeight: 600, color: "#374151" }}>Invoice Sequence</span>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                        <div>
                          <label className="form-label" style={{ fontSize: "11px", fontWeight: 500, color: "#6b7280", display: "block", marginBottom: "3px" }}>Prefix</label>
                          <input type="text" name="invoice_prefix" defaultValue={shop.invoice_prefix || "INV"} className="input-text" />
                        </div>
                        <div>
                          <label className="form-label" style={{ fontSize: "11px", fontWeight: 500, color: "#6b7280", display: "block", marginBottom: "3px" }}>Next Number</label>
                          <input type="number" name="invoice_counter" defaultValue={shop.invoice_counter || 1000} className="input-text" />
                        </div>
                      </div>
                    </div>

                    {/* Packing Slips */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      <span style={{ fontSize: "12.5px", fontWeight: 600, color: "#374151" }}>Packing Slip Sequence</span>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                        <div>
                          <label className="form-label" style={{ fontSize: "11px", fontWeight: 500, color: "#6b7280", display: "block", marginBottom: "3px" }}>Prefix</label>
                          <input type="text" name="packing_slip_prefix" defaultValue={shop.packing_slip_prefix || "PS"} className="input-text" />
                        </div>
                        <div>
                          <label className="form-label" style={{ fontSize: "11px", fontWeight: 500, color: "#6b7280", display: "block", marginBottom: "3px" }}>Next Number</label>
                          <input type="number" name="packing_slip_counter" defaultValue={shop.packing_slip_counter || 1000} className="input-text" />
                        </div>
                      </div>
                    </div>

                    {/* Credit Notes */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      <span style={{ fontSize: "12.5px", fontWeight: 600, color: "#374151" }}>Credit Note Sequence</span>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                        <div>
                          <label className="form-label" style={{ fontSize: "11px", fontWeight: 500, color: "#6b7280", display: "block", marginBottom: "3px" }}>Prefix</label>
                          <input type="text" name="credit_note_prefix" defaultValue={shop.credit_note_prefix || "CN"} className="input-text" />
                        </div>
                        <div>
                          <label className="form-label" style={{ fontSize: "11px", fontWeight: 500, color: "#6b7280", display: "block", marginBottom: "3px" }}>Next Number</label>
                          <input type="number" name="credit_note_counter" defaultValue={shop.credit_note_counter || 1000} className="input-text" />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Override Trail Validation Fields */}
                  <div style={{ 
                    background: "#f9fafb", 
                    border: "1px dashed #d1d5db", 
                    borderRadius: "8px", 
                    padding: "16px",
                    marginTop: "16px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "12px"
                  }}>
                    <span style={{ fontSize: "13px", fontWeight: 600, color: "#374151" }}>
                      ⚠️ Sequence Counter Override Verification
                    </span>
                    <p style={{ fontSize: "12px", color: "#6b7280", margin: 0 }}>
                      If you are manually changing the "Next Number" values, you must provide your name and a justification for the audit trail.
                    </p>
                    <div style={{ display: "flex", gap: "16px" }}>
                      <div style={{ flex: 1 }}>
                        <label style={{ fontSize: "12px", fontWeight: 500, color: "#4b5563", display: "block", marginBottom: "4px" }}>Your Name / Email</label>
                        <input type="text" name="override_user" placeholder="e.g. John Doe (john@store.com)" className="input-text" style={{ padding: "6px 10px", fontSize: "13px" }} />
                      </div>
                      <div style={{ flex: 2 }}>
                        <label style={{ fontSize: "12px", fontWeight: 500, color: "#4b5563", display: "block", marginBottom: "4px" }}>Reason for Change</label>
                        <input type="text" name="override_reason" placeholder="e.g. Accounting reset for fiscal year" className="input-text" style={{ padding: "6px 10px", fontSize: "13px" }} />
                      </div>
                    </div>
                  </div>

                  {/* Audit Log History */}
                  {data.auditLogs && data.auditLogs.length > 0 && (
                    <div style={{ marginTop: "24px" }}>
                      <h4 style={{ fontSize: "12px", fontWeight: 600, color: "#4b5563", marginBottom: "8px", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                        Numbering Audit Logs History
                      </h4>
                      <div style={{ 
                        border: "1px solid #e5e7eb", 
                        borderRadius: "8px", 
                        overflow: "hidden",
                        fontSize: "12px"
                      }}>
                        <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
                          <thead>
                            <tr style={{ background: "#f9fafb", borderBottom: "1px solid #e5e7eb" }}>
                              <th style={{ padding: "10px 14px", fontWeight: 600, color: "#4b5563" }}>Date & Time</th>
                              <th style={{ padding: "10px 14px", fontWeight: 600, color: "#4b5563" }}>User</th>
                              <th style={{ padding: "10px 14px", fontWeight: 600, color: "#4b5563" }}>Document</th>
                              <th style={{ padding: "10px 14px", fontWeight: 600, color: "#4b5563" }}>Change</th>
                              <th style={{ padding: "10px 14px", fontWeight: 600, color: "#4b5563" }}>Reason</th>
                            </tr>
                          </thead>
                          <tbody>
                            {data.auditLogs.map((log: any) => (
                              <tr key={log._id} style={{ borderBottom: "1px solid #f3f4f6" }}>
                                <td style={{ padding: "10px 14px", color: "#374151" }}>
                                  {new Date(log.timestamp).toLocaleString()}
                                </td>
                                <td style={{ padding: "10px 14px", color: "#374151", fontWeight: 500 }}>
                                  {log.user}
                                </td>
                                <td style={{ padding: "10px 14px", color: "#374151" }}>
                                  <span style={{ 
                                    display: "inline-block", 
                                    padding: "2px 6px", 
                                    borderRadius: "4px", 
                                    background: log.document_type === "invoice" ? "#e0f2fe" : log.document_type === "packing_slip" ? "#fef3c7" : "#fee2e2",
                                    color: log.document_type === "invoice" ? "#0369a1" : log.document_type === "packing_slip" ? "#b45309" : "#b91c1c",
                                    fontWeight: 600,
                                    fontSize: "10.5px",
                                    textTransform: "capitalize"
                                  }}>
                                    {log.document_type.replace("_", " ")}
                                  </span>
                                </td>
                                <td style={{ padding: "10px 14px", color: "#374151" }}>
                                  {log.old_value} → <span style={{ fontWeight: 600, color: "#16a34a" }}>{log.new_value}</span>
                                </td>
                                <td style={{ padding: "10px 14px", color: "#6b7280" }}>
                                  {log.reason}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
                <div className="form-group">
                  <label>Default Currency</label>
                  <input type="text" name="currency" defaultValue={shop.currency || "USD"} placeholder="e.g. USD, EUR, INR" className="input-text" />
                </div>
                <div className="form-group">
                  <label>Language</label>
                  <select name="language" defaultValue={shop.language || "en"} className="input-select">
                    <option value="en">English (en)</option>
                    <option value="fr">French (fr)</option>
                    <option value="es">Spanish (es)</option>
                    <option value="de">German (de)</option>
                    <option value="it">Italian (it)</option>
                  </select>
                </div>

                <div className="form-group" style={{ gridColumn: "span 2", marginTop: "12px" }}>
                  <h3 style={{ fontSize: "13px", fontWeight: 600, color: "#4b5563", textTransform: "uppercase", letterSpacing: "0.05em", margin: "0 0 12px" }}>
                    Customer portal & secure downloads
                  </h3>
                  
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px 24px", marginTop: "4px" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" }}>
                      <input 
                        type="checkbox" 
                        name="allow_customer_download" 
                        value="true" 
                        defaultChecked={settings.allow_customer_download !== false} 
                        style={{ width: "15px", height: "15px" }}
                      />
                      <span style={{ fontSize: "13px" }}>Allow secure link portal access</span>
                    </label>
                    
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" }}>
                      <input 
                        type="checkbox" 
                        name="allow_pdf_download" 
                        value="true" 
                        defaultChecked={settings.allow_pdf_download !== false} 
                        style={{ width: "15px", height: "15px" }}
                      />
                      <span style={{ fontSize: "13px" }}>Allow PDF download</span>
                    </label>
                    
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" }}>
                      <input 
                        type="checkbox" 
                        name="allow_csv_download" 
                        value="true" 
                        defaultChecked={settings.allow_csv_download !== false} 
                        style={{ width: "15px", height: "15px" }}
                      />
                      <span style={{ fontSize: "13px" }}>Allow CSV download</span>
                    </label>

                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" }}>
                      <input 
                        type="checkbox" 
                        name="allow_credit_note_download" 
                        value="true" 
                        defaultChecked={settings.allow_credit_note_download !== false} 
                        style={{ width: "15px", height: "15px" }}
                      />
                      <span style={{ fontSize: "13px" }}>Allow credit note download</span>
                    </label>

                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" }}>
                      <input 
                        type="checkbox" 
                        name="allow_packing_slip_download" 
                        value="true" 
                        defaultChecked={settings.allow_packing_slip_download !== false} 
                        style={{ width: "15px", height: "15px" }}
                      />
                      <span style={{ fontSize: "13px" }}>Allow packing slip download</span>
                    </label>

                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" }}>
                      <input 
                        type="checkbox" 
                        name="allow_draft_order_download" 
                        value="true" 
                        defaultChecked={settings.allow_draft_order_download !== false} 
                        style={{ width: "15px", height: "15px" }}
                      />
                      <span style={{ fontSize: "13px" }}>Allow draft order download</span>
                    </label>
                  </div>
                </div>

                <div className="form-group">
                  <label>Download link retention period</label>
                  <select name="download_retention_days" defaultValue={String(settings.download_retention_days || 30)} className="input-select">
                    <option value="30">30 days</option>
                    <option value="90">90 days</option>
                    <option value="365">1 year</option>
                    <option value="2555">7 years</option>
                  </select>
                </div>
              </div>
            </fetcher.Form>
          </div>
        );
      default:
        return null;
    }
  };

  const sidebarTabs = [
    { name: "My account", icon: <UserIcon /> },
    { name: "Email configuration", icon: <MailIcon /> },
    { name: "Orders & Printing", icon: <PrinterIcon /> },
    { name: "Online Storage", icon: <StorageIcon /> },
    { name: "Online Store", icon: <StoreIcon /> },
    { name: "General", icon: <SparklesIcon /> },
  ];

  return (
    <s-page heading="Settings">
      {/* Banner indicating incompleteness */}
      {data.missingRequired && (
        <s-banner tone="warning" heading="Finish setup before going live">
          <s-paragraph>
            Add your store's legal name, billing address, and country below — these are required on every invoice.
          </s-paragraph>
        </s-banner>
      )}

      {/* Page layout styling overrides */}
      <style>{cssStyles}</style>

      {/* Main Settings Panel */}
      <div className="settings-page-header">
        <h1 className="settings-title">Settings</h1>
        <a href="#" className="docs-link">
          <DocIcon />
          <span>Documentation</span>
        </a>
      </div>

      <div className="settings-layout">
        {/* Left Sidebar */}
        <div className="settings-sidebar">
          {sidebarTabs.map((tab) => (
            <div 
              key={tab.name}
              className={`sidebar-item ${activeTab === tab.name ? "active" : ""}`}
              onClick={() => setActiveTab(tab.name)}
            >
              <div className="sidebar-icon">{tab.icon}</div>
              <span className="sidebar-text">{tab.name}</span>
              {activeTab === tab.name && (
                <div className="active-checkmark"><CheckIcon /></div>
              )}
            </div>
          ))}
        </div>

        {/* Right Tab panels */}
        <div className="settings-content">
          {renderActiveTabContent()}
        </div>
      </div>

      {/* Upgrade Premium Modal */}
      {showUpgradeModal && (
        <div className="modal-overlay" onClick={() => setShowUpgradeModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close-btn" onClick={() => setShowUpgradeModal(false)}>×</button>
            <div className="modal-header">
              <div className="modal-spark-icon"><SparklesIcon /></div>
              <h2>Select Subscription Plan</h2>
              <p>Choose the plan that fits your business volume and requirement needs.</p>
            </div>
            <div className="modal-grid">
              {/* Free Plan */}
              <div className={`pricing-tier free ${(!shop.plan || shop.plan === "free") ? "active-tier" : ""}`}>
                <h3>Free Plan</h3>
                <p style={{ fontSize: "11px", color: "#6b7280", marginTop: "-8px", marginBottom: "12px", minHeight: "32px" }}>For starters testing out their invoices</p>
                <div className="price">$0<span>/ month</span></div>
                <ul className="tier-features">
                  <li>Up to 20 invoices / month</li>
                  <li>Standard PDF template</li>
                  <li>Manual downloads</li>
                </ul>
                <upgradeFetcher.Form method="post">
                  <input type="hidden" name="section" value="upgrade_plan" />
                  <input type="hidden" name="plan" value="free" />
                  <button 
                    type="submit" 
                    className="btn-upgrade-action"
                    disabled={!shop.plan || shop.plan === "free"}
                    onClick={() => {
                      setTimeout(() => setShowUpgradeModal(false), 200);
                    }}
                  >
                    {(!shop.plan || shop.plan === "free") ? "Active Plan" : "Downgrade to Free"}
                  </button>
                </upgradeFetcher.Form>
              </div>

              {/* Pro Plan */}
              <div className={`pricing-tier pro ${shop.plan === "pro" ? "active-tier" : ""}`}>
                <div className="popular-badge">POPULAR</div>
                <h3>Pro Plan</h3>
                <p style={{ fontSize: "11px", color: "#6b7280", marginTop: "-8px", marginBottom: "12px", minHeight: "32px" }}>For growing brands seeking workflow speed</p>
                <div className="price">$9<span>/ month</span></div>
                <ul className="tier-features">
                  <li>Up to 100 invoices / month</li>
                  <li>Premium invoice templates</li>
                  <li>Automated email delivery</li>
                  <li>Priority 24/7 Support</li>
                </ul>
                <upgradeFetcher.Form method="post">
                  <input type="hidden" name="section" value="upgrade_plan" />
                  <input type="hidden" name="plan" value="pro" />
                  <button 
                    type="submit" 
                    className="btn-upgrade-action premium-btn"
                    disabled={shop.plan === "pro"}
                    onClick={() => {
                      setTimeout(() => setShowUpgradeModal(false), 200);
                    }}
                  >
                    {shop.plan === "pro" ? "Active Plan" : "Upgrade to Pro"}
                  </button>
                </upgradeFetcher.Form>
              </div>

              {/* Elite Plan */}
              <div className={`pricing-tier elite ${shop.plan === "elite" ? "active-tier" : ""}`}>
                <h3>Elite Plan</h3>
                <p style={{ fontSize: "11px", color: "#6b7280", marginTop: "-8px", marginBottom: "12px", minHeight: "32px" }}>For high volume merchants requiring scale</p>
                <div className="price">$29<span>/ month</span></div>
                <ul className="tier-features">
                  <li>Up to 500 invoices / month</li>
                  <li>All invoice template styles</li>
                  <li>Full Automation & Webhook rules</li>
                  <li>Dedicated support line</li>
                </ul>
                <upgradeFetcher.Form method="post">
                  <input type="hidden" name="section" value="upgrade_plan" />
                  <input type="hidden" name="plan" value="elite" />
                  <button 
                    type="submit" 
                    className="btn-upgrade-action premium-btn"
                    disabled={shop.plan === "elite"}
                    onClick={() => {
                      setTimeout(() => setShowUpgradeModal(false), 200);
                    }}
                  >
                    {shop.plan === "elite" ? "Active Plan" : "Upgrade to Elite"}
                  </button>
                </upgradeFetcher.Form>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div className="custom-toast">
          <span>{toastMessage}</span>
        </div>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);

// ─── CSS Styles ────────────────────────────────────────────────────────────────
const cssStyles = `
  .settings-page-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 24px;
    padding-bottom: 12px;
    border-bottom: 1px solid #e5e7eb;
  }

  .settings-title {
    font-size: 24px;
    font-weight: 700;
    color: #111827;
    margin: 0;
  }

  .docs-link {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: #008060;
    text-decoration: underline;
    font-weight: 500;
  }

  .docs-link:hover {
    color: #006e52;
  }

  .settings-layout {
    display: flex;
    gap: 24px;
    align-items: flex-start;
  }

  @media (max-width: 768px) {
    .settings-layout {
      flex-direction: column;
    }
    .settings-sidebar {
      width: 100% !important;
    }
  }

  .settings-sidebar {
    width: 250px;
    background: #ffffff;
    border: 1px solid #e1e3e5;
    border-radius: 12px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex-shrink: 0;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
  }

  .sidebar-item {
    display: flex;
    align-items: center;
    padding: 10px 12px;
    font-size: 13.5px;
    color: #4b5563;
    border-radius: 8px;
    cursor: pointer;
    transition: all 0.2s ease;
    user-select: none;
  }

  .sidebar-item:hover {
    background: #f4f4f5;
    color: #111827;
  }

  .sidebar-item.active {
    background: #f1f1f1;
    color: #111827;
    font-weight: 600;
  }

  .sidebar-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    margin-right: 10px;
    color: inherit;
  }

  .sidebar-text {
    flex-grow: 1;
  }

  .active-checkmark {
    display: flex;
    align-items: center;
    justify-content: center;
    color: #4b5563;
    font-weight: 700;
  }

  .settings-content {
    flex-grow: 1;
    display: flex;
    flex-direction: column;
    gap: 20px;
    min-width: 0;
  }

  .settings-card {
    background: #ffffff;
    border: 1px solid #e1e3e5;
    border-radius: 12px;
    padding: 24px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
    position: relative;
  }

  .card-subtitle {
    font-size: 13px;
    color: #6b7280;
    margin: -10px 0 16px 0;
  }

  .card-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 20px;
  }

  .card-header h2 {
    font-size: 15px;
    font-weight: 600;
    color: #111827;
    margin: 0;
  }

  .btn-edit {
    background: #ffffff;
    border: 1px solid #d1d5db;
    border-radius: 6px;
    padding: 6px 12px;
    font-size: 13px;
    font-weight: 500;
    color: #374151;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .btn-edit:hover:not(:disabled) {
    background: #f9fafb;
    border-color: #9ca3af;
  }

  .btn-edit:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .btn-primary {
    background: #008060 !important;
    color: #ffffff !important;
    border-color: #008060 !important;
  }

  .btn-primary:hover:not(:disabled) {
    background: #006e52 !important;
    border-color: #006e52 !important;
  }

  .btn-secondary {
    background: #ffffff;
    border-color: #d1d5db;
  }

  .divider {
    border: none;
    border-top: 1px solid #f3f4f6;
    margin: 20px 0;
  }

  .details-section h3 {
    font-size: 11px;
    font-weight: 700;
    color: #9ca3af;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin: 0 0 16px 0;
  }

  .details-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
  }

  @media (max-width: 576px) {
    .details-grid {
      grid-template-columns: 1fr;
    }
  }

  .detail-item {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .detail-icon {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: #eaeaea;
    color: #4b5563;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .detail-texts {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .detail-label {
    font-size: 11.5px;
    color: #6b7280;
    margin-bottom: 2px;
  }

  .detail-value {
    font-size: 13px;
    font-weight: 600;
    color: #111827;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .logo-preview-container {
    padding: 8px 0;
  }

  .logo-img {
    max-height: 80px;
    max-width: 200px;
    object-fit: contain;
    border-radius: 6px;
    border: 1px solid #e5e7eb;
    background: #fafafa;
    padding: 4px;
  }

  .logo-preview {
    width: 80px;
    height: 80px;
    border-radius: 6px;
    background: #eaeaea;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    font-weight: 700;
    color: #9ca3af;
    letter-spacing: 0.05em;
  }

  .plan-table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 20px;
  }

  .plan-table td {
    padding: 10px 0;
    border-bottom: 1px solid #f3f4f6;
    font-size: 13px;
  }

  .plan-table tr:last-child td {
    border-bottom: none;
  }

  .plan-table td.label {
    color: #6b7280;
    font-weight: 500;
  }

  .plan-table td.value {
    color: #111827;
    font-weight: 600;
    text-align: right;
  }

  .plan-actions {
    display: flex;
    align-items: center;
  }

  .btn-danger-text {
    background: transparent;
    border: none;
    color: #dc2626;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    padding: 6px 12px;
  }

  .btn-danger-text:hover {
    text-decoration: underline;
  }

  /* Upgrade / Info Banners */
  .upgrade-banner {
    background: #e0f2fe;
    border: 1px solid #bae6fd;
    border-radius: 12px;
    padding: 16px;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
  }

  .banner-icon-container {
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: 2px;
    flex-shrink: 0;
  }

  .banner-close {
    background: transparent;
    border: none;
    font-size: 20px;
    font-weight: 600;
    color: #0369a1;
    cursor: pointer;
    line-height: 1;
    padding: 0 4px;
  }

  .badge-premium {
    background: #dbeafe;
    color: #1e40af;
    font-size: 11px;
    font-weight: 600;
    padding: 2px 6px;
    border-radius: 4px;
    white-space: nowrap;
  }

  /* Forms styling */
  .edit-form-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
  }

  .form-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .form-group label {
    font-size: 12.5px;
    font-weight: 600;
    color: #4b5563;
  }

  .input-text {
    padding: 8px 12px;
    border: 1px solid #d1d5db;
    border-radius: 6px;
    font-size: 13px;
    outline: none;
    background: #ffffff;
    color: #111827;
    transition: border-color 0.15s ease;
  }

  .input-text:focus {
    border-color: #008060;
  }

  .textarea-input {
    resize: vertical;
    font-family: inherit;
  }

  .input-select {
    padding: 8px 12px;
    border: 1px solid #d1d5db;
    border-radius: 6px;
    font-size: 13px;
    background: #ffffff;
    color: #111827;
    outline: none;
    cursor: pointer;
  }

  .help-text {
    font-size: 11px;
    color: #6b7280;
    margin-top: -2px;
  }

  .code-badge {
    background: #f3f4f6;
    padding: 2px 6px;
    border-radius: 4px;
    font-family: monospace;
    font-size: 12px;
    color: #1f2937;
  }

  /* Subbox configurations */
  .subbox-settings {
    background: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 8px;
    padding: 16px;
    margin-top: 8px;
  }

  /* Google Drive integration panel styling */
  .google-drive-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
  }

  .gdrive-logo-box {
    width: 48px;
    height: 48px;
    background: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  /* Tips panel */
  .tips-banner {
    background: #e0f2fe;
    border: 1px solid #bae6fd;
    border-radius: 12px;
    padding: 16px;
  }

  /* Pricing upgrade modal styling */
  .modal-overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.4);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 9999;
    animation: fade-in-anim 0.2s ease-out;
  }

  .modal-card {
    background: #ffffff;
    border-radius: 16px;
    width: 960px;
    max-width: 95%;
    padding: 32px;
    box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1);
    position: relative;
    animation: scale-up-anim 0.25s cubic-bezier(0.16, 1, 0.3, 1);
  }

  .modal-close-btn {
    position: absolute;
    top: 20px;
    right: 20px;
    background: transparent;
    border: none;
    font-size: 24px;
    font-weight: 400;
    color: #9ca3af;
    cursor: pointer;
    line-height: 1;
  }

  .modal-close-btn:hover {
    color: #4b5563;
  }

  .modal-header {
    text-align: center;
    margin-bottom: 28px;
  }

  .modal-spark-icon {
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: #fef3c7;
    color: #d97706;
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 0 auto 12px auto;
  }

  .modal-header h2 {
    font-size: 20px;
    font-weight: 700;
    color: #111827;
    margin: 0 0 6px 0;
  }

  .modal-header p {
    font-size: 13.5px;
    color: #4b5563;
    margin: 0;
  }

  .modal-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 16px;
  }

  @media (max-width: 900px) {
    .modal-grid {
      grid-template-columns: 1fr 1fr;
    }
  }

  @media (max-width: 500px) {
    .modal-grid {
      grid-template-columns: 1fr;
    }
  }

  .pricing-tier {
    border: 1px solid #e5e7eb;
    border-radius: 12px;
    padding: 20px;
    display: flex;
    flex-direction: column;
    position: relative;
  }

  .pricing-tier h3 {
    font-size: 15px;
    font-weight: 700;
    color: #111827;
    margin: 0 0 12px 0;
  }

  .pricing-tier .price {
    font-size: 24px;
    font-weight: 800;
    color: #111827;
    margin-bottom: 16px;
  }

  .pricing-tier .price span {
    font-size: 13px;
    color: #6b7280;
    font-weight: 500;
  }

  .tier-features {
    list-style: none;
    padding: 0;
    margin: 0 0 24px 0;
    flex-grow: 1;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .tier-features li {
    font-size: 12px;
    color: #4b5563;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .tier-features li::before {
    content: "✓";
    color: #10b981;
    font-weight: bold;
  }

  .btn-upgrade-action {
    width: 100%;
    padding: 10px;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 600;
    border: none;
    cursor: pointer;
    transition: all 0.2s;
  }

  .pricing-tier.free .btn-upgrade-action {
    background: #f3f4f6;
    color: #9ca3af;
    cursor: not-allowed;
  }

  .pricing-tier.pro, .pricing-tier.elite {
    border-color: #e5e7eb;
  }

  .pricing-tier.pro {
    border-color: #008060;
    background: #f0fdf4;
  }

  .popular-badge {
    position: absolute;
    top: -12px;
    left: 50%;
    transform: translateX(-50%);
    background: #008060;
    color: #ffffff;
    font-size: 10px;
    font-weight: 700;
    padding: 4px 10px;
    border-radius: 20px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }

  .premium-btn {
    background: #008060;
    color: #ffffff;
  }

  .premium-btn:hover {
    background: #006e52;
  }

  .active-tier {
    box-shadow: 0 0 0 2px #008060;
  }

  /* Custom animated toast notification */
  .custom-toast {
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 99999;
    padding: 12px 24px;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 500;
    color: #ffffff;
    background: #10b981;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    animation: fade-in-toast-anim 0.3s ease;
  }

  @keyframes fade-in-toast-anim {
    from {
      opacity: 0;
      bottom: 12px;
    }
    to {
      opacity: 1;
      bottom: 24px;
    }
  }

  @keyframes scale-up-anim {
    from {
      transform: scale(0.95);
      opacity: 0;
    }
    to {
      transform: scale(1);
      opacity: 1;
    }
  }

  @keyframes fade-in-anim {
    from { opacity: 0; }
    to { opacity: 1; }
  }
`;
