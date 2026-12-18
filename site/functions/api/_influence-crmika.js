// Delivery is tied to a submission. CRMika reads the registry itself and
// acknowledges only the submitted row digests. Do not forward Sheets or bot credentials.
const endpoint = "https://crm.gitelman.team/api/influence-links/refresh";
const bytes = s => new TextEncoder().encode(s);
const hex = b => Array.from(new Uint8Array(b), v => v.toString(16).padStart(2, "0")).join("");
async function sign(key, data) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, bytes(data));
}
export const crmReady = "CRMika подключена";
export const crmPending = "CRMika ждёт проверки";
export function markSync(note, ok) {
  const parts = String(note || "").split(" · ").filter(p => p && p !== crmPending && p !== crmReady);
  return [...parts, ok ? crmReady : crmPending].join(" · ");
}
export async function syncInfluence(env, { tag, waText, phrase, wa }, action = "save", send = fetch) {
  const secret = env.CRM_INFLUENCE_TRIGGER_KEY || env.CRM_STAFF_TELEGRAM_WEBHOOK_SECRET;
  if (env.GO_WORK_SHEET_ID || env.GO_DIR_SHEET_ID || !secret || secret.length < 16 ||
      (!env.CRM_INFLUENCE_TRIGGER_KEY && env.CRM_STAFF_TELEGRAM_URL !== "https://crm.gitelman.team/api/staff-telegram/webhook")) return false;
  const rows = [];
  if (waText) {
    if (!/^https:\/\/wa\.me\/77010439135\?/.test(wa || "")) return false;
    rows.push(["=", waText, "интеграции", tag, "77010439135"]);
  }
  if (phrase) rows.push(["=", phrase, "интеграции", tag, null]);
  if (!rows.length || !tag) return false;
  const hashes = await Promise.all(rows.map(async row => hex(await crypto.subtle.digest("SHA-256", bytes(JSON.stringify(row))))));
  const key = await sign(bytes(secret), "shtab/CRMika/influence-links/v1");
  for (let n = 0; n < 3; n++) {
    if (n) await new Promise(resolve => setTimeout(resolve, 500 * n * n));
    const body = JSON.stringify({ at: Date.now(), action, hashes });
    const signature = hex(await sign(key, body));
    try {
      const response = await send(endpoint, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(6500),
        headers: { "Content-Type": "application/json", "X-CRMika-Signature": signature }, body });
      if (response.ok) {
        const receipt = await response.json();
        return receipt?.ok === true && receipt.action === action && JSON.stringify(receipt.hashes) === JSON.stringify(hashes);
      }
      if (response.status < 500 && ![409, 429].includes(response.status)) return false;
    } catch { /* A timeout can occur after a refresh. Retrying does not append rows. */ }
  }
  return false;
}
