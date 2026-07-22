import mongoose, { Schema } from "mongoose";

// ─── Shop ─────────────────────────────────────────────────────────────────────
const ShopSchema = new Schema(
  {
    shop_domain: { type: String, required: true, unique: true },
    access_token: { type: String, required: true },
    // Onboarding settings (filled from Onboarding screen)
    legal_name: String,
    tax_id: String,           // GSTIN / VAT / Tax ID
    address1: String,
    address2: String,
    city: String,
    province: String,
    zip: String,
    country: String,
    logo_url: String,
    invoice_prefix: { type: String, default: "INV" },
    invoice_counter: { type: Number, default: 1000 },
    packing_slip_prefix: { type: String, default: "PS" },
    packing_slip_counter: { type: Number, default: 1000 },
    credit_note_prefix: { type: String, default: "CN" },
    credit_note_counter: { type: Number, default: 1000 },
    // Phase 2 — delivery
    sender_name: String,           // display name used as email "from"
    reply_to_email: String,
    currency: String,
    language: { type: String, default: "en" },
    timezone: String,
    store_name: String,
    registration_number: String,
    bank_details: String,
    phone: String,
    email: String,
    plan: { type: String, default: "free" },
    is_active: { type: Boolean, default: true },
    onboarding_completed: { type: Boolean, default: false },
    onboarding_step_1: { type: Boolean, default: false },
    onboarding_step_2: { type: Boolean, default: false },
    onboarding_step_3: { type: Boolean, default: false },
    onboarding_step_4: { type: Boolean, default: false },
    installed_at: { type: Date, default: Date.now },
    uninstalled_at: Date,
  },
  { timestamps: true }
);
export const Shop = mongoose.models.Shop || mongoose.model("Shop", ShopSchema);

// ─── Order ────────────────────────────────────────────────────────────────────
// This matches exactly what your n8n already stores, plus extra fields useful for invoicing
const LineItemSchema = new Schema({
  id: String,
  title: String,
  variant_title: String,
  sku: String,
  quantity: Number,
  price: String,
  total_discount: String,
  tax_lines: Array,
  properties: Array,
  weight: String,
  barcode: String,
  hs_code: String,
  tags: String,
  metafield: String,
  variant_metafield: String,
  product_type: String,
  type: String,
  grams: Number,
}, { _id: false });

const AddressSchema = new Schema({
  name: String,
  company: String,
  address1: String,
  address2: String,
  city: String,
  province: String,
  zip: String,
  country: String,
  country_code: String,
  phone: String,
}, { _id: false });

const OrderSchema = new Schema(
  {
    shop_domain: { type: String, required: true, index: true },
    // ↓ your current n8n fields (exactly matching your workflow)
    shopify_order_id: { type: String, required: true },
    shopify_webhook_id: String,
    order_number: String,
    order_name: String,           // e.g. "#1005"
    financial_status: String,           // pending / paid / refunded
    fulfillment_status: String,
    currency: String,
    presentment_currency: String,
    subtotal_price: String,
    total_tax: String,
    total_discounts: String,
    total_shipping: String,
    total_price: String,
    customer_name: String,
    customer_email: String,
    billing_address: AddressSchema,
    shipping_address: AddressSchema,
    line_items: [LineItemSchema],
    created_at: Date,
    processed_at: Date,
    // ↓ extra fields added by this app (not in n8n yet)
    invoice_status: {
      type: String,
      enum: ["pending", "generated", "sent", "failed"],
      default: "pending",
    },
    invoice_id: { type: Schema.Types.ObjectId, ref: "Invoice" },
    tags: [String],
    note: String,
  },
  { timestamps: true }
);
// Compound unique index: one order per shop
OrderSchema.index({ shop_domain: 1, shopify_order_id: 1 }, { unique: true });
OrderSchema.index({ shop_domain: 1, created_at: -1 });
OrderSchema.index({ shop_domain: 1, invoice_status: 1, created_at: -1 });
export const Order = mongoose.models.Order || mongoose.model("Order", OrderSchema);

// ─── Invoice ──────────────────────────────────────────────────────────────────
const InvoiceSchema = new Schema(
  {
    shop_domain: { type: String, required: true, index: true },
    order_id: { type: Schema.Types.ObjectId, ref: "Order", required: true },
    shopify_order_id: { type: String, required: true },
    invoice_number: { type: String, required: true },   // e.g. "INV-1005"
    packing_slip_number: String,
    invoice_date: { type: Date, default: Date.now },
    due_date: Date,
    status: {
      type: String,
      enum: ["draft", "generated", "sent", "viewed", "paid", "cancelled"],
      default: "draft",
    },
    pdf_url: String,
    pdf_data: Buffer,        // PDF bytes stored directly (MVP — no S3 yet)
    pdf_generated_at: Date,
    // Phase 2 — secure, expiring customer download link
    download_token: { type: String, index: true },
    download_token_expires: Date,
    // Phase 1 — lightweight regeneration audit trail
    regenerated_count: { type: Number, default: 0 },
    download_count: { type: Number, default: 0 },
    // Customer snapshot (copied from order at generation time)
    customer_name: String,
    customer_email: String,
    billing_address: AddressSchema,
    // Amounts
    subtotal: String,
    tax: String,
    discount: String,
    shipping: String,
    total: String,
    currency: String,
    // Email tracking
    email_sent_at: Date,
    email_status: {
      type: String,
      enum: ["not_sent", "sent", "failed", "bounced"],
      default: "not_sent",
    },
    // Credit note (for refunds)
    is_credit_note: { type: Boolean, default: false },
    refund_id: String,
    // Template used
    template_id: { type: Schema.Types.ObjectId, ref: "Template" },
    notes: String,
  },
  { timestamps: true }
);
InvoiceSchema.index({ shop_domain: 1, shopify_order_id: 1, is_credit_note: 1 });
InvoiceSchema.index({ shop_domain: 1, is_credit_note: 1, createdAt: -1 });
InvoiceSchema.index({ shop_domain: 1, updatedAt: -1 });
export const Invoice = mongoose.models.Invoice || mongoose.model("Invoice", InvoiceSchema);

// ─── Template ─────────────────────────────────────────────────────────────────
const TemplateSchema = new Schema(
  {
    shop_domain: { type: String, required: true, index: true },
    name: { type: String, required: true },
    is_default: { type: Boolean, default: false },
    logo_url: String,
    primary_color: { type: String, default: "#000000" },
    font: { type: String, default: "Inter" },
    show_tax: { type: Boolean, default: true },
    show_shipping: { type: Boolean, default: true },
    show_discount: { type: Boolean, default: true },
    footer_text: String,
    custom_fields: [{ label: String, value: String }],
    html_template: String,   // raw HTML/Handlebars for advanced users
  },
  { timestamps: true }
);
export const Template = mongoose.models.Template || mongoose.model("Template", TemplateSchema);

// ─── ShopSettings ────────────────────────────────────────────────────────────
const ShopSettingsSchema = new Schema(
  {
    shop_domain: { type: String, required: true, unique: true },
    // Automation rules
    auto_generate: { type: Boolean, default: true },   // generate on orders/create
    auto_send: { type: Boolean, default: false },  // email automatically
    send_trigger: {
      type: String,
      enum: ["orders/create", "orders/paid", "orders/fulfilled"],
      default: "orders/paid",
    },
    // Customer portal
    allow_customer_download: { type: Boolean, default: true },
    download_access_method: { type: String, enum: ["customer_account", "secure_link"], default: "secure_link" },
    allow_pdf_download: { type: Boolean, default: true },
    allow_csv_download: { type: Boolean, default: true },
    allow_credit_note_download: { type: Boolean, default: true },
    allow_packing_slip_download: { type: Boolean, default: true },
    allow_draft_order_download: { type: Boolean, default: true },
    download_retention_days: { type: Number, default: 30 },
    // Compliance
    include_tax_breakdown: { type: Boolean, default: true },
    selected_template_id: { type: String, default: "bold-banner" },
    selected_template_packing_slip_id: { type: String, default: "ps-bold-banner" },
    selected_template_refund_id: { type: String, default: "rf-bold-banner" },
    selected_template_draft_orders_id: { type: String, default: "do-bold-banner" },
    selected_template_quotation_id: { type: String, default: "qt-bold-banner" },
    // B2B Settings
    b2b_show_company_name: { type: Boolean, default: true },
    b2b_use_company_address: { type: Boolean, default: true },
    b2b_show_payment_terms: { type: Boolean, default: true },
    b2b_show_po_number: { type: Boolean, default: true },
    // Orders & Printing
    generate_refund_after: { type: String, default: "Created" }, // Created, Paid, Fulfilled
    update_invoices_on_change: { type: Boolean, default: true },
    multi_download_format: { type: String, default: "zip" }, // zip or individual
    filename_format: { type: String, default: "exclude_prefix_suffix" }, // exclude_prefix_suffix, include
    sort_product_items: { type: String, default: "default" },
    // Email Config
    custom_email_enabled: { type: Boolean, default: false },
    // Online Storage
    google_drive_connected: { type: Boolean, default: false },
    auto_upload_invoice: { type: Boolean, default: false },
    auto_upload_packing_slip: { type: Boolean, default: false },
    auto_upload_refund: { type: Boolean, default: false },
    // Online Store
    draft_order_create_enabled: { type: Boolean, default: false },
    quotation_create_enabled: { type: Boolean, default: false },
    // Download buttons
    download_buttons_customer_portal: { type: Boolean, default: true },
    download_buttons_thank_you_page: { type: Boolean, default: true },
    template_customizations: {
      type: Map,
      of: new Schema({
        logo_url: String,
        logo_enabled: { type: Boolean, default: true },
        primary_color: String,
        font: String,
        show_order_info: { type: Boolean, default: true },
        show_payment_info: { type: Boolean, default: true },
        show_shipping_info: { type: Boolean, default: true },
        show_customer_info: { type: Boolean, default: true },
        show_items_info: { type: Boolean, default: true },
        show_order_total: { type: Boolean, default: true },
        footer_text: String,
        show_social: { type: Boolean, default: true },

        // Extra information settings
        show_extra_barcode: { type: Boolean, default: true },
        barcode_type: { type: String, default: "QR Code" },
        show_custom_barcode_content: { type: Boolean, default: false },
        show_extra_order_notes: { type: Boolean, default: true },
        show_extra_footer_notes: { type: Boolean, default: true },
        show_store_domain: { type: Boolean, default: true },
        store_domain: { type: String, default: "" },
        show_signature: { type: Boolean, default: false },
        show_watermark: { type: Boolean, default: false },

        // Social information settings
        show_social_page: { type: Boolean, default: false },
        facebook_url: { type: String, default: "" },
        google_plus_url: { type: String, default: "" },
        instagram_url: { type: String, default: "" },
        twitter_url: { type: String, default: "" },
        youtube_url: { type: String, default: "" },
        tiktok_url: { type: String, default: "" },
        pinterest_url: { type: String, default: "" },

        // Order totals information
        show_order_subtotal: { type: Boolean, default: true },
        show_order_discount: { type: Boolean, default: true },
        show_order_discount_reason: { type: Boolean, default: false },
        show_order_shipping: { type: Boolean, default: true },
        show_order_shipping_rate_name: { type: Boolean, default: false },
        show_order_exclude_tax: { type: Boolean, default: false },
        show_order_duties: { type: Boolean, default: false },
        show_order_tax: { type: Boolean, default: true },
        show_group_tax_lines: { type: Boolean, default: false },
        show_order_paid: { type: Boolean, default: true },
        show_order_refund: { type: Boolean, default: true },
        show_order_net_payment: { type: Boolean, default: true },
        show_order_balance: { type: Boolean, default: true },

        // Order identification
        show_order_number: { type: Boolean, default: true },
        show_invoice_number: { type: Boolean, default: true },
        show_custom_invoice_number: { type: Boolean, default: false },
        show_purchase_order_number: { type: Boolean, default: false },
        show_order_date: { type: Boolean, default: true },
        show_due_date: { type: Boolean, default: false },
        date_format: { type: String, default: "YYYY-MM-DD HH:mm:ss" },
        show_order_amount: { type: Boolean, default: true },
        show_order_tags: { type: Boolean, default: false },
        show_order_metafields: { type: Boolean, default: false },

        // Payment information
        show_payment_address: { type: Boolean, default: true },
        show_payment_method: { type: Boolean, default: true },
        show_credit_card: { type: Boolean, default: true },

        // Shipping information
        show_company_info: { type: Boolean, default: false },
        show_shipping_address: { type: Boolean, default: true },
        show_shipping_email: { type: Boolean, default: true },
        show_shipping_phone: { type: Boolean, default: true },

        // Customer information
        show_customer_note: { type: Boolean, default: false },
        show_customer_metafields: { type: Boolean, default: false },

        // Items information
        show_product_image: { type: Boolean, default: true },
        show_product_sku: { type: Boolean, default: true },
        show_product_weight: { type: Boolean, default: false },
        show_product_variant: { type: Boolean, default: true },
        show_product_type: { type: Boolean, default: false },
        show_discount: { type: Boolean, default: true },
        show_discount_reason: { type: Boolean, default: false },
        show_compare_at_price: { type: Boolean, default: false },
        item_price_exclude_tax: { type: Boolean, default: false },
        subtotal_include_tax: { type: Boolean, default: false },
        item_price_after_discount: { type: Boolean, default: false },
        show_total_qty: { type: Boolean, default: false },
        show_item_total_tax: { type: Boolean, default: true },
        show_properties: { type: Boolean, default: false },
        use_translation_for_title: { type: Boolean, default: false },
        show_product_tags: { type: Boolean, default: false },
        show_items_metafields: { type: Boolean, default: false },
        show_variant_metafields: { type: Boolean, default: false },
        show_barcode: { type: Boolean, default: false },
        show_commercial_invoice: { type: Boolean, default: false },
        group_same_variant_items: { type: Boolean, default: true },
      }, { _id: false }),
      default: {}
    },
  },
  { timestamps: true }
);
export const ShopSettings = mongoose.models.ShopSettings || mongoose.model("ShopSettings", ShopSettingsSchema);

// ─── AutomationRule ─────────────────────────────────────────────────────────
const AutomationRuleSchema = new Schema(
  {
    shop_domain: { type: String, required: true, index: true },
    name: { type: String, required: true },
    status: { type: String, enum: ["active", "paused"], default: "active" },
    trigger: { type: String, default: "orders/paid" },
    filters: [
      {
        field: String,
        operator: String,
        value: String,
      }
    ],
    action: { type: String, default: "send_invoice" },
    action_timing: { type: String, default: "immediately" },
    retry_count: { type: Number, default: 3 },
    retry_interval: { type: Number, default: 15 },
  },
  { timestamps: true }
);
export const AutomationRule = mongoose.models.AutomationRule || mongoose.model("AutomationRule", AutomationRuleSchema);

// ─── DelayedJob ─────────────────────────────────────────────────────────────
const DelayedJobSchema = new Schema(
  {
    shop_domain: { type: String, required: true, index: true },
    rule_id: { type: Schema.Types.ObjectId, ref: "AutomationRule", required: true },
    shopify_order_id: { type: String, required: true },
    action: { type: String, required: true }, // "send_invoice" | "send_credit_note" | "send_reminder" | "retry_job"
    status: { type: String, enum: ["pending", "processing", "completed", "failed"], default: "pending", index: true },
    run_at: { type: Date, required: true, index: true },
    attempts: { type: Number, default: 0 },
    max_attempts: { type: Number, default: 3 },
    retry_interval: { type: Number, default: 15 }, // in minutes
    last_error: String,
    context_data: Schema.Types.Mixed, // optional payload/refund data
  },
  { timestamps: true }
);
export const DelayedJob = mongoose.models.DelayedJob || mongoose.model("DelayedJob", DelayedJobSchema);

// ─── ComplianceRegion ───────────────────────────────────────────────────────
const ComplianceRegionSchema = new Schema(
  {
    shop_domain: { type: String, required: true, index: true },
    region_code: { type: String, required: true },
    name: { type: String, required: true },
    enabled: { type: Boolean, default: true },
    warnings_count: { type: Number, default: 0 },
    errors_count: { type: Number, default: 0 },
    readiness_rate: { type: Number, default: 100 },
    last_validated: { type: Date, default: Date.now },
    checklist: [
      {
        requirement: String,
        status: { type: String, enum: ["valid", "warning", "critical"] },
        count: Number,
      }
    ],
    common_issues: [
      {
        issue: String,
        count: Number,
      }
    ]
  },
  { timestamps: true }
);
export const ComplianceRegion = mongoose.models.ComplianceRegion || mongoose.model("ComplianceRegion", ComplianceRegionSchema);

// ─── CompanyBilling ──────────────────────────────────────────────────────────
const CompanyBillingSchema = new Schema(
  {
    shop_domain: { type: String, required: true, index: true },
    company_id: { type: String, required: true, unique: true },
    company_name: String,
    company_email: String,
    vat_id: String,
    tax_id: String,
    country: String,
    payment_terms: String,
    po_number: String,
    currency: String,
    credit_limit: { type: Number, default: 10000 },
    open_balance: { type: Number, default: 0 },
  },
  { timestamps: true }
);
export const CompanyBilling = mongoose.models.CompanyBilling || mongoose.model("CompanyBilling", CompanyBillingSchema);

// ─── TempExport ──────────────────────────────────────────────────────────────
const TempExportSchema = new Schema(
  {
    token: { type: String, required: true, unique: true, index: true },
    content_type: { type: String, required: true },
    filename: { type: String, required: true },
    data: { type: Buffer, required: true },
    createdAt: { type: Date, default: Date.now, expires: 3600 } // Auto-delete after 1 hour (3600 seconds)
  }
);
export const TempExport = mongoose.models.TempExport || mongoose.model("TempExport", TempExportSchema);

// ─── BulkPrintJob ────────────────────────────────────────────────────────────
const BulkPrintJobSchema = new Schema(
  {
    token: { type: String, required: true, unique: true, index: true },
    shop_domain: { type: String, required: true },
    order_ids: [{ type: String, required: true }],
    document_type: { type: String, required: true }, // "invoice" | "packing_slip" | "refund"
    createdAt: { type: Date, default: Date.now, expires: 3600 } // Auto-delete after 1 hour (3600 seconds)
  }
);
export const BulkPrintJob = mongoose.models.BulkPrintJob || mongoose.model("BulkPrintJob", BulkPrintJobSchema);

// ─── AuditLog ────────────────────────────────────────────────────────────────
const AuditLogSchema = new Schema(
  {
    shop_domain: { type: String, required: true, index: true },
    user: { type: String, required: true },
    action: { type: String, required: true },
    timestamp: { type: Date, default: Date.now },
    document_type: { type: String, required: true }, // "invoice" | "packing_slip" | "credit_note"
    field_changed: { type: String, required: true }, // "prefix" | "counter"
    old_value: String,
    new_value: String,
    reason: String,
  }
);
AuditLogSchema.index({ shop_domain: 1, timestamp: -1 });
export const AuditLog = mongoose.models.AuditLog || mongoose.model("AuditLog", AuditLogSchema);

