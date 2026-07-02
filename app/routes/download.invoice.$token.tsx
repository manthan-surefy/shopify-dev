import type { LoaderFunctionArgs } from "react-router";
import { connectMongo } from "../lib/mongodb.server";
import { Invoice } from "../lib/models.server";

/**
 * Secure customer download link: /download/invoice/:token
 *
 * The token is a random 48-hex-char value (crypto.randomBytes(24)), so it
 * can't be guessed or enumerated, and it only ever resolves to a single
 * invoice — never exposes any other order or customer data. Links expire
 * after 30 days (PRD 2.6: "Expiring links and revocation are supported").
 */
export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { token } = params;
  if (!token) return new Response("Not found", { status: 404 });

  await connectMongo();
  const invoice = await Invoice.findOne({ download_token: token });

  if (!invoice) {
    return new Response("This link is invalid.", { status: 404 });
  }
  if (invoice.download_token_expires && invoice.download_token_expires.getTime() < Date.now()) {
    return new Response("This download link has expired. Ask the store for a new one.", {
      status: 410,
    });
  }
  if (!invoice.pdf_data) {
    return new Response("This document isn't ready yet.", { status: 404 });
  }

  // Increment download count and mark as viewed if appropriate
  await Invoice.updateOne(
    { _id: invoice._id },
    {
      $inc: { download_count: 1 },
      $set: {
        ...(invoice.status === "generated" || invoice.status === "sent" || invoice.status === "draft"
          ? { status: "viewed" }
          : {}),
      },
    }
  );

  const url = new URL(request.url);
  const isDownload = url.searchParams.get("download") === "true";
  const isPrint = url.searchParams.get("print") === "true";

  if (isPrint) {
    // Serve HTML print wrapper that loads PDF and auto-triggers printer dialog
    return new Response(
      `<!DOCTYPE html>
<html>
<head>
  <title>${invoice.invoice_number}</title>
  <style>
    body, html { margin: 0; padding: 0; height: 100%; overflow: hidden; background: #f3f4f6; }
    iframe { width: 100%; height: 100%; border: none; }
  </style>
</head>
<body>
  <iframe id="pdf-frame" src="/download/invoice/${token}"></iframe>
  <script>
    const frame = document.getElementById('pdf-frame');
    const triggerPrint = () => {
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } catch (e) {
        console.error("Print error:", e);
        window.print();
      }
    };
    frame.onload = () => {
      setTimeout(triggerPrint, 500);
    };
  </script>
</body>
</html>`,
      {
        status: 200,
        headers: {
          "Content-Type": "text/html",
          "Cache-Control": "private, no-store",
        },
      }
    );
  }

  const bytes = Buffer.isBuffer(invoice.pdf_data)
    ? invoice.pdf_data
    : Buffer.from(invoice.pdf_data as any);

  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${isDownload ? "attachment" : "inline"}; filename="${invoice.invoice_number}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
};
