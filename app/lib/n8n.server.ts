/**
 * Forwards webhook payloads to your n8n instance.
 * n8n then handles: save to MongoDB, generate PDF, send email.
 */

const N8N_BASE = process.env.N8N_WEBHOOK_URL || "";

export async function forwardToN8n(path: string, body: unknown) {
  if (!N8N_BASE) {
    console.warn("N8N_WEBHOOK_URL not set — skipping n8n forward");
    return;
  }
  const url = `${N8N_BASE}${path}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.error(`n8n ${path} returned ${res.status}`);
    }
  } catch (err) {
    console.error(`Failed to reach n8n at ${url}:`, err);
  }
}
