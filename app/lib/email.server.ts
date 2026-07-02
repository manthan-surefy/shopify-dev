import nodemailer, { type Transporter } from "nodemailer";

let transporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (transporter) return transporter;
  if (!process.env.SMTP_HOST) return null;

  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  });
  return transporter;
}

type SendInvoiceEmailArgs = {
  to: string;
  shopName: string;
  senderName?: string;
  replyTo?: string;
  invoiceNumber: string;
  total?: string;
  currency?: string;
  downloadUrl: string;
  pdfBuffer: Buffer;
  isCreditNote?: boolean;
};

/**
 * Sends the invoice/credit-note email from the app-managed email service.
 * Throws if SMTP isn't configured yet — callers should catch this and mark
 * the invoice's email_status as "failed" rather than crash the webhook.
 */
export async function sendInvoiceEmail({
  to,
  shopName,
  senderName,
  replyTo,
  invoiceNumber,
  total,
  currency,
  downloadUrl,
  pdfBuffer,
  isCreditNote = false,
}: SendInvoiceEmailArgs) {
  const t = getTransporter();
  if (!t) {
    throw new Error(
      "SMTP not configured — set SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS to enable sending.",
    );
  }

  const docLabel = isCreditNote ? "Credit Note" : "Invoice";
  const fromName = senderName || process.env.FROM_NAME || shopName;
  const fromEmail = process.env.FROM_EMAIL || process.env.SMTP_USER;

  await t.sendMail({
    from: `"${fromName}" <${fromEmail}>`,
    to,
    replyTo: replyTo || undefined,
    subject: `${docLabel} ${invoiceNumber} from ${shopName}`,
    text:
      `Hi,\n\n` +
      `Your ${docLabel.toLowerCase()} ${invoiceNumber}` +
      `${total ? ` (${total} ${currency || ""})` : ""} from ${shopName} is attached.\n\n` +
      `You can also download it securely here (link expires in 30 days):\n${downloadUrl}\n\n` +
      `Thanks,\n${shopName}`,
    attachments: [
      {
        filename: `${invoiceNumber}.pdf`,
        content: pdfBuffer,
        contentType: "application/pdf",
      },
    ],
  });
}
