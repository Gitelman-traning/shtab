// Маркетинг → Сайт → Сайт gitelman.team. Публично доступна только
// цель одного адреса, без истории, имён и прав сотрудников.
import { audit, bad, canRead, json, level, now } from "./_lib.js";

const SECTION = "marketing.site.links";
const BASE = "https://gitelman.team/";
const CODE = /^[1-9]\d{1,8}$/;
const LIMIT = 10;

function normalize(value) {
  if (typeof value !== "string") return "";
  const raw = value.trim();
  if (!/^https?:\/\/[^/\\]/i.test(raw) || /[\s\\\x00-\x1f\x7f]/.test(raw)) return "";
  let u;
  try { u = new URL(raw); } catch { return ""; }
  if (!u.hostname || u.username || u.password || u.href.length > 4096) return "";
  if (/^(www\.)?gitelman\.team\.?$/i.test(u.hostname) && /^\/\d+\/?$/.test(u.pathname)) return "";
  return u.href;
}

function view(row) {
  return { short: BASE + row.code, url: row.url };
}

async function access(request, env) {
  const user = await canRead(request, env);
  if (!user || user.login === "shared" || user.role === "service" || level(user, "marketing.site") < 1) return null;
  const links = level(user, SECTION);
  if (links < 1) return null;
  return { user, edit: user.role !== "viewer" && links >= 2 };
}

export async function onRequestGet({ request, env }) {
  const params = new URL(request.url).searchParams;
  if (params.has("code")) {
    const code = params.get("code");
    if (!CODE.test(code)) return bad("Ссылка не найдена", 404);
    const row = await env.DB.prepare("SELECT url FROM site_short_links WHERE code=?").bind(Number(code)).first();
    return row ? json({ ok: true, url: row.url }) : bad("Ссылка не найдена", 404);
  }

  const auth = await access(request, env);
  if (!auth) return bad("Нет доступа", 403);
  const q = (params.get("q") || "").trim().toLowerCase().slice(0, 200);
  const { results } = await env.DB.prepare(
    "SELECT code, url FROM site_short_links WHERE ?='' OR instr(lower(url),?) OR instr(? || code,?) " +
    "ORDER BY created_at DESC, code DESC LIMIT ?"
  ).bind(q, q, BASE, q, LIMIT + 1).all();
  return json({ ok: true, can_create: auth.edit, items: results.slice(0, LIMIT).map(view), more: results.length > LIMIT });
}

export async function onRequestPost({ request, env }) {
  const auth = await access(request, env);
  if (!auth?.edit) return bad("Для создания ссылки нужно право редактировать «Короткие ссылки».", 403);
  if (!/^application\/json\b/i.test(request.headers.get("content-type") || "")) return bad("Ожидается JSON", 415);
  const body = await request.json().catch(() => null);
  const url = normalize(body?.url);
  if (!url) return bad("Вставьте полный адрес http:// или https:// без логина и пароля. Уже короткие адреса gitelman.team повторно сокращать не нужно.");

  // В одном запросе выбираем первый свободный номер после 17. Старые
  // /3572, /39135 и /39136 уже в таблице. Повторный запрос не создаёт дубль.
  const result = await env.DB.prepare(
    "INSERT INTO site_short_links(code, url, created_at, created_by) " +
    "SELECT MIN(a.code + 1), ?, ?, ? FROM site_short_links a " +
    "LEFT JOIN site_short_links b ON b.code=a.code+1 WHERE a.code>=17 AND b.code IS NULL " +
    "ON CONFLICT(url) DO NOTHING"
  ).bind(url, now(), auth.user.login).run();
  const row = await env.DB.prepare("SELECT code, url FROM site_short_links WHERE url=?").bind(url).first();
  const created = result.meta.changes > 0;
  if (created) await audit(env, auth.user.login, "site-links.create", String(row.code), new URL(url).hostname);
  return json({ ok: true, created, item: view(row) });
}
