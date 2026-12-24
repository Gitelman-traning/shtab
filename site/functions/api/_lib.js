import {reserveTokens} from "./_quota.js";
// Общие помощники для API Штаба. Файлы с подчёркиванием маршрутами не становятся.

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

export function bad(message, status = 400) {
  return json({ ok: false, error: message }, status);
}

export function now() {
  return new Date().toISOString();
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomId(bytes = 24) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)));
}

// ---------- токен сборщика ----------
export function hasIngestToken(request, env) {
  const h = request.headers.get("authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  return !!(env.INGEST_TOKEN && token && timingSafeEqual(token, env.INGEST_TOKEN));
}

export function getCookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) { try { return decodeURIComponent(v.join("=")); } catch { return ""; } }
  }
  return "";
}

// ---------- пароли и сессии именных пользователей ----------
export async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 100000 }, key, 256);
  return hex(bits);
}

export async function verifyPassword(password, salt, stored) {
  return timingSafeEqual(await hashPassword(password, salt), stored || "");
}

export const SESSION_COOKIE = "shtab_s";
const SESSION_DAYS = 30;

export function sessionTicket() {
  const id = randomId(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  return { id, expires, cookie: `${SESSION_COOKIE}=${id}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax` };
}

export async function createSession(env, login, verifiedHash = null) {
  const ticket = sessionTicket(), { id, expires } = ticket;
  const issued = await env.DB.prepare("INSERT INTO sessions (id,login,expires) SELECT ?,login,? FROM users WHERE login=? AND active=1 AND role!='pending' AND (must_change=0 OR temp_expires>?) AND (? IS NULL OR pass_hash=?)")
    .bind(id,expires,login,now(),verifiedHash,verifiedHash).run();
  if (!issued.meta.changes) return null;
  await env.DB.prepare("UPDATE users SET last_login = ? WHERE login = ?").bind(now(), login).run();
  return ticket;
}

export async function dropSession(env, request) {
  const sid = getCookie(request, SESSION_COOKIE);
  if (sid) await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sid).run();
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

export async function currentUser(request, env, allowTemporary = false) {
  const sid = getCookie(request, SESSION_COOKIE);
  if (!sid) return null;
  const row = await env.DB.prepare(
    "SELECT u.login, u.name, u.role, u.sections, u.must_change FROM sessions s JOIN users u ON u.login = s.login " +
    "WHERE s.id = ? AND s.expires > ? AND u.active = 1 AND u.role!='pending' AND (u.must_change=0 OR u.temp_expires>?)"
  ).bind(sid, now(), now()).first();
  if (!row || (row.must_change && !allowTemporary)) return null;
  row.perms = await loadPerms(env, row.login, row.sections, row.role);
  return row;
}

// ---------- права по разделам ----------
// дерево разделов: подраздел наследует уровень отдела, если своей строки нет
export const SECTIONS = ["hub", "tasks", "sales", "sales.l1", "sales.l2", "sales.l2.okk", "marketing", "marketing.instagram", "marketing.telegram", "marketing.telegram.materials", "marketing.telegram.analytics", "marketing.influence", "marketing.youtube", "marketing.youtube.deals", "marketing.fb", "marketing.sitechat", "marketing.site", "marketing.site.links", "hr", "hr.structure", "hr.events", "hr.leave", "hr.team", "guide", "status", "users", "tags", "budget", "dashboard"];
const PARENT = { "sales.l1": "sales", "sales.l2": "sales", "sales.l2.okk": "sales.l2", "marketing.instagram": "marketing", "marketing.telegram": "marketing", "marketing.telegram.materials": "marketing.telegram", "marketing.telegram.analytics": "marketing.telegram", "marketing.influence": "marketing", "marketing.youtube": "marketing", "marketing.youtube.deals": "marketing.youtube", "marketing.fb": "marketing", "marketing.sitechat": "marketing", "marketing.site": "marketing", "marketing.site.links": "marketing.site", "hr.structure": "hr", "hr.events": "hr", "hr.leave": "hr", "hr.team": "hr" };
// закрытые по умолчанию: видят только те, кому выдано явно, или у кого «правка» на отделе (сотрудники HR, ведущие YouTube)
const PRIVATE = { "hr.team": "hr", "marketing.youtube.deals": "marketing.youtube" };

// Для читателя выбранные при подтверждении разделы образуют закрытый список.
export function viewerSelection(csv) {
  const names = String(csv || "").split(",").map(s => s.trim()).filter(Boolean);
  if (!names.length) return {};
  const perms = { "*": 0 };
  for (const name of names) if (SECTIONS.includes(name)) perms[name] = 1;
  return perms;
}

export async function loadPerms(env, login, sectionsCsv, role) {
  const rows = await env.DB.prepare("SELECT section, level FROM perms WHERE login = ?").bind(login).all();
  const p = {};
  for (const r of (rows.results || [])) p[r.section] = Number(r.level);
  // старое поле sections (через запятую) = право редактирования, пока не задано явно
  if (!Object.keys(p).length && sectionsCsv) {
    if (role === "viewer") return viewerSelection(sectionsCsv);
    for (const s of String(sectionsCsv).split(",").map((x) => x.trim()).filter(Boolean)) p[s] = 2;
  }
  return p;
}

// 0 закрыт · 1 просмотр · 2 редактирование
export function level(user, section) {
  if (!user || !SECTIONS.includes(section)) return 0;
  if (user.role === "pending" || user.active === 0) return 0;
  if (user.role === "service") return user.perms?.[section] || 0;
  if (user.login === "shared") return 0; // общий вход выведен из эксплуатации
  if (user.role === "admin") return 2;
  if (section === "users" || section === "tags" || section === "budget" || section === "dashboard") return 0;   // dashboard — личный дашборд Никиты
  const p = user.perms || {};
  if (user.role === "viewer") {
    // Выбор отдельных подразделов не открывает их родителей. Правка исключена
    // даже при смене роли пользователя со старыми правами уровня 2.
    let key = section;
    while (key) {
      if (p[key] != null) return p[key] > 0 ? 1 : 0;
      if (PRIVATE[key] && p["*"] === 0) return 0;
      key = PARENT[key];
    }
    return p["*"] === 0 ? 0 : 1;
  }
  if (PRIVATE[section]) {
    if (p[section] != null) return p[section];
    return (p[PRIVATE[section]] ?? 0) >= 2 ? 2 : 0;
  }
  let s = section;
  while (s) { if (p[s] != null) return p[s]; s = PARENT[s] || null; }
  if (p["*"] != null) return p["*"];
  return 1;   // по умолчанию именной пользователь видит всё, менять не может
}

export function effectivePerms(user) {
  const out = {};
  for (const s of SECTIONS) out[s] = level(user, s);
  return out;
}

// какой раздел отвечает за адрес страницы
export function sectionOf(pathname) {
  const p = pathname.replace(/\.html$/, "").replace(/\/index$/, "/").replace(/\/+$/, "") || "/";
  if (p === "/" || p === "") return "hub";
  if (p === "/__ask") return "sales.l2.okk";
  if (/^\/sales\/l2\/(meetings|managers|compare|coach)/.test(p)) return "sales.l2.okk";
  if (p.startsWith("/sales/l2")) return "sales.l2";
  if (p.startsWith("/sales/l1")) return "sales.l1";
  if (p.startsWith("/sales")) return "sales";
  if (p.startsWith("/marketing/youtube/deals")) return "marketing.youtube.deals";
  const telegram = /^\/marketing\/telegram\/(materials|analytics)(?:\/|$)/.exec(p);
  if (telegram) return "marketing.telegram." + telegram[1];
  const mk = /^\/marketing\/([a-z]+)/.exec(p);
  if (mk) return "marketing." + mk[1];
  if (p.startsWith("/marketing")) return "marketing";
  if (p.startsWith("/hr/structure")) return "hr.structure";
  if (p.startsWith("/hr/team")) return "hr.team";
  if (p.startsWith("/hr/events")) return "hr.events";
  if (p.startsWith("/hr/leave")) return "hr.leave";
  if (p === "/hr" || p.startsWith("/hr/")) return "hr";
  if (p === "/guide" || p.startsWith("/guide/")) return "guide";
  if (p === "/tasks" || p.startsWith("/tasks/")) return "tasks";
  if (p === "/status") return "status";
  if (p === "/users") return "users";
  if (p === "/tags") return "tags";
  if (p === "/budget") return "budget";
  if (p.startsWith("/settings/dashboard")) return "dashboard";
  if (p.startsWith("/settings/pbx-log")) return "users";   // журнал проверок АТС — тем, кто управляет пользователями
  if (p.startsWith("/settings/amo-watch")) return "users";
  return null;
}

// ---------- кто пришёл ----------
// Служебный токен допускается только на перечисленные операции чтения.
// Запись сборщиков проверяется отдельно через hasIngestToken в служебных маршрутах.
const COLLECTOR_READ = new Map([
  ["/api/points", {}], ["/api/metrics", {}], ["/api/status", { status: 1 }],
  // Подготовка и пинги читают свои прежние результаты перед следующим расчётом.
  ["/api/prep", { "sales.l2": 1 }], ["/api/pings", { "sales.l2": 1 }],
]);
export async function canRead(request, env) {
  if (hasIngestToken(request, env)) {
    const perms = COLLECTOR_READ.get(new URL(request.url).pathname);
    if (request.method !== "GET" || !perms) return null;
    return { login: "collector", role: "service", sections: "", perms };
  }
  return currentUser(request, env);
}

export function isAdmin(user) {
  return !!user && user.role === "admin";
}

// Менять раздел может тот, у кого уровень «редактирование»
export function canEdit(user, section) {
  return level(user, section) >= 2;
}
export function canView(user, section) {
  return level(user, section) >= 1;
}

export async function audit(env, login, action, target = "", note = "") {
  try {
    await env.DB.prepare("INSERT INTO audit (at, login, action, target, note) VALUES (?,?,?,?,?)")
      .bind(now(), login || "?", action, String(target || "").slice(0, 120), String(note || "").slice(0, 400)).run();
  } catch (e) { console.error('shtab.audit_write_failed',{action:String(action).slice(0,60),type:e?.name || 'Error'}); }
}

// ---------- модель (тот же провайдер, что у «вопроса по встрече») ----------
const DEFAULT_BASE = "https://openrouter.ai/api/v1";
const FREE_MODELS = ["minimax/minimax-m3:free", "z-ai/glm-5.2:free"];

export async function llmChat(env, messages, opts = {}) {
  const signal=opts.signal || AbortSignal.timeout(60000);
  const base = (env.LLM_BASE_URL || DEFAULT_BASE).replace(/\/+$/, "");
  const key = env.LLM_API_KEY || env.OPENROUTER_API_KEY;
  if (!key) throw new Error("ключ модели не настроен");
  const paid = !!env.LLM_BASE_URL && !/openrouter\.ai/.test(base);
  const models = opts.model ? [opts.model]
    : paid ? [env.EDIT_MODEL || env.ASK_MODEL || "anthropic/claude-sonnet-5"]
    : [env.EDIT_MODEL || "anthropic/claude-sonnet-5", ...FREE_MODELS];
  // каждую модель пробуем дважды: провайдеры за Cloudflare отвечают 524/502 на долгие ответы
  const attempts = [];
  for (const m of models) { attempts.push(m); attempts.push(m); }
  let last = "";
  for (const model of attempts) {
    if (signal.aborted) throw new Error('истекло время ожидания модели');
    await reserveTokens(env,messages,opts.max_tokens || 16000);
    try {
      const r = await fetch(base + "/chat/completions", {
        method: "POST", signal,
        headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json", "Accept": "text/event-stream",
                   "HTTP-Referer": "https://okk-dashboard.pages.dev", "X-Title": "Shtab edit" },
        body: JSON.stringify({ model, temperature: opts.temperature ?? 0.2, max_tokens: opts.max_tokens || 16000, messages, stream: true }),
      });
      if (!r.ok) { last = "ответ " + r.status; continue; }
      const ctype = r.headers.get("content-type") || "";
      let text = "", finish = "";
      if (/event-stream/.test(ctype)) {
        // SSE: строки "data: {...}" с choices[0].delta.content
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (payload === "[DONE]") continue;
            try {
              const j = JSON.parse(payload);
              const c0 = j.choices && j.choices[0];
              const d = c0 && (c0.delta || c0.message);
              if (d && d.content) text += d.content;
              if (c0 && c0.finish_reason) finish = c0.finish_reason;
            } catch (e) { /* неполная строка — подождём следующий кусок */ }
          }
        }
        // хвост без перевода строки
        const tail = buf.trim();
        if (tail.startsWith("data:")) {
          try { const j = JSON.parse(tail.slice(5).trim()); const d = j.choices && j.choices[0] && (j.choices[0].delta || j.choices[0].message); if (d && d.content) text += d.content; } catch (e) {}
        }
      } else {
        const data = await r.json();
        const c0 = data.choices && data.choices[0];
        text = (c0 && c0.message && c0.message.content) || "";
        finish = (c0 && c0.finish_reason) || "";
      }
      text = text.trim();
      if (!text) { last = "пустой ответ"; continue; }
      return { text, model, finish };
    } catch (e) {
      if (signal.aborted) throw new Error('истекло время ожидания модели');
      last = String(e).slice(0, 120);
    }
  }
  throw new Error("модель не ответила (" + last + ")");
}

// ---------- Telegram Login Widget ----------
// Виджет присылает id, first_name, last_name, username, photo_url, auth_date, hash.
// Подпись: HMAC-SHA256(data_check_string, SHA256(bot_token)). Годна сутки.
export async function tgVerify(params, botToken) {
  const data = {};
  for (const [k, v] of params) if (k !== "hash") data[k] = v;
  const hash = params.get("hash") || "";
  if (!hash || !data.id || !data.auth_date) return null;
  if (Math.abs(Date.now() / 1000 - Number(data.auth_date)) > 86400) return null;
  const check = Object.keys(data).sort().map((k) => k + "=" + data[k]).join("\n");
  const secret = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(botToken));
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(check)));
  return timingSafeEqual(mac, hash) ? data : null;
}

// Заявка на доступ по аккаунту Telegram: общая для виджета на странице входа (/__tg) и для «/start» боту в личку
// (запасной путь, когда браузер режет виджет — сторонние cookie, Safari/Яндекс). tg = {id, username, first_name, last_name, photo_url}.
// Возвращает: "created" (заявка создана и ушла админу), "pending" (уже ждёт), "active" (доступ уже есть, {login}).
export async function tgRequestAccess(env, tg, origin, help = "") {
  const tgId = Number(tg.id);
  const fullName = [tg.first_name, tg.last_name].filter(Boolean).join(" ").slice(0, 80);
  const row = await env.DB.prepare("SELECT login, role, active FROM users WHERE tg_id = ?").bind(tgId).first();
  if (row) return { status: row.active && row.role !== "pending" ? "active" : "pending", login: row.login };
  let login = String(tg.username || "").toLowerCase().replace(/[^a-z0-9._-]/g, "");
  if (login.length < 3) login = "tg" + tgId;
  const taken = await env.DB.prepare("SELECT login FROM users WHERE login = ?").bind(login).first();
  if (taken) login = login + "-" + String(tgId).slice(-4);
  await env.DB.prepare(
    "INSERT INTO users (login, pass_hash, salt, name, role, sections, active, must_change, created_at, tg_id, tg_username, photo) VALUES (?,?,?,?,?,?,0,0,?,?,?,?)")
    .bind(login, "", "", fullName, "pending", "", now(), tgId, tg.username || "", tg.photo_url || "").run();
  await audit(env, login, "tg.request", login, fullName + (tg.username ? " @" + tg.username : ""));
  await tgSend(env, env.TG_ADMIN_CHAT, "Штаб: заявка на доступ — " + fullName + (tg.username ? " (@" + tg.username + ")" : "") + ". Подтвердить: " + origin + "/users");
  await tgSend(env, tgId, help + "Заявка на доступ в Штаб отправлена. Когда администратор подтвердит, придёт сообщение.");
  return { status: "created", login };
}

// темы уведомлений в Telegram (users.notify через запятую); новая тема = строка здесь
export const NOTIFY = { journal: "Вышла статья журнала" };
export function notifyList(v) {
  return String(Array.isArray(v) ? v.join(",") : v || "").split(",").map((s) => s.trim()).filter((s) => NOTIFY[s]).join(",");
}

// разослать по теме всем активным с tg_id; только sendMessage (вебхук бота занят входом и задачами)
// → {sent:[имя], failed:[{name,error}]}; пустой sent и failed = никто не подписан
export async function notifyTopic(env, topic, text) {
  const out = { sent: [], failed: [] };
  const r = await env.DB.prepare(
    "SELECT login, name, tg_id FROM users WHERE active = 1 AND tg_id IS NOT NULL AND (',' || notify || ',') LIKE ? ORDER BY login").bind("%," + topic + ",%").all();
  for (const u of (r.results || [])) {
    let err = "";
    if (!env.TG_BOT_TOKEN) err = "бот Штаба не настроен";
    else try {
      const res = await fetch("https://api.telegram.org/bot" + env.TG_BOT_TOKEN + "/sendMessage", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: u.tg_id, text }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) err = d.description || ("HTTP " + res.status);
    } catch (e) { err = "Telegram не ответил"; }
    if (err) out.failed.push({ name: u.name || u.login, error: err }); else out.sent.push(u.name || u.login);
  }
  return out;
}

export async function tgSend(env, chatId, text) {
  if (!env.TG_BOT_TOKEN || !chatId) return false;
  try {
    const r = await fetch("https://api.telegram.org/bot" + env.TG_BOT_TOKEN + "/sendMessage", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    });
    return r.ok;
  } catch (e) { return false; }
}
