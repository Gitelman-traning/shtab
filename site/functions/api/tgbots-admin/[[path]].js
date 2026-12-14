// Редактор своих ботов (Маркетинг → Телеграм-канал → Материалы и опросы):
// материалы по ссылке, файлы, опросы, списки. Пересылает в служебное API ядра
// tg-bots-core (/api/admin/*). Смотреть — доступ к разделу, менять — правка
// раздела marketing.telegram. Кто менял — уходит в ядро (X-Shtab-User) и в журнал.
// Рассылки: черновик, счёт сегмента, тест себе (Telegram ID из users.tg_id), запуск, стоп.

import { json, bad, canRead, canView, canEdit, audit } from "../_lib.js";

const SECTION = "marketing.telegram";
const MATERIALS = "marketing.telegram.materials";
const ANALYTICS = "marketing.telegram.analytics";
const MATERIAL_ACTIONS = new Set(["materials", "polls", "lists", "post-cover", "material-file", "delete"]);
const CORE = "https://tg-bots-core.gitelmanteam.workers.dev";
const WRITE = new Set(["materials", "material-file", "post-cover", "polls", "delete",
  "broadcasts", "broadcasts/count", "broadcasts/test", "broadcasts/start", "broadcasts/stop", "broadcasts/resume",
  "templates", "templates/preview", "launches", "launch-circle", "launch-circle-request", "broadcast-photo", "bot-buttons"]);
const READ = new Set(["materials", "post-cover", "polls", "lists", "bots", "broadcasts", "templates", "launches", "analytics", "manager-delivery"]);

async function forward(request, env, path, user) {
  const url = new URL(request.url);
  const headers = {
    Authorization: `Bearer ${env.TG_CORE_API_TOKEN}`,
    "X-Shtab-User": user.login || "?",
  };
  // Тест рассылки уходит проверяющему в Telegram — его ID из входа в Штаб.
  if ((path === "broadcasts/test" || path === "crm-audiences/test" || path === "templates/preview" || path === "launch-circle-request" || path.startsWith("manager-media")) && user.login) {
    const u = await env.DB.prepare("SELECT tg_id FROM users WHERE login = ?").bind(user.login).first().catch(() => null);
    if (u && u.tg_id) headers["X-Shtab-User-Tg"] = String(u.tg_id);
  }
  for (const h of ["content-type", "x-file-name"]) {
    const v = request.headers.get(h);
    if (v) headers[h] = v;
  }
  const target = path === "crm-audiences" || path.startsWith("crm-audiences/")
    ? "https://tg-l1-campaigns.gitelmanteam.workers.dev" : (env.TG_CORE_URL || CORE);
  let r;
  try {
    r = await fetch(`${target}/api/admin/${path}${url.search}`, {
      method: request.method, headers, body: request.method === "POST" ? request.body : undefined,
    });
  } catch (error) {
    console.warn("shtab.tgbots.connection_failed", { path, method: request.method, type: error.name });
    return bad("Связь с движком ботов прервалась. Попробуйте ещё раз.", 502);
  }
  return new Response(r.body, { status: r.status, headers: { "Content-Type": r.headers.get("content-type") || "application/json", "Cache-Control": "no-store" } });
}

export async function onRequest({ request, env, params }) {
  const user = await canRead(request, env);
  if (!user) return bad("нет доступа", 401);
  if (!env.TG_CORE_API_TOKEN) return bad("ядро ботов не подключено", 500);
  const path = [].concat(params.path || []).join("/");

  if (path === "crm-audiences" || path.startsWith("crm-audiences/")) {
    const allowed = request.method === "GET" ? ["crm-audiences", "crm-audiences/campaigns", "crm-audiences/members"]
      : request.method === "POST" ? ["crm-audiences", "crm-audiences/collect", "crm-audiences/campaigns", "crm-audiences/test", "crm-audiences/start", "crm-audiences/count", "crm-audiences/stop", "crm-audiences/resume"] : [];
    if (!allowed.includes(path)) return bad("не найдено", 404);
    if (request.method === "GET" ? !canView(user, SECTION) : (!canEdit(user, SECTION) || user.login === "shared")) return bad("нет доступа к рассылкам", 403);
    const response = await forward(request, env, path, user);
    if (request.method === "POST" && response.ok) await audit(env, user.login, "tgbots." + path, "");
    return response;
  }

  // Шаблоны amo пока настраивает только Никита. Обычных прав на Telegram недостаточно.
  if (path === "manager-media" || path.startsWith("manager-media/")) {
    if (user.login !== "nikita" || user.role !== "admin") return bad("Библиотекой шаблонов пока управляет только Никита", 403);
    const allowed = request.method === "GET" ? ["manager-media", "manager-media/file"]
      : request.method === "POST" ? ["manager-media", "manager-media/upload-request", "manager-media/test", "manager-media/publish"] : [];
    if (!allowed.includes(path)) return bad("не найдено", 404);
    const response = await forward(request, env, path, user);
    if (request.method === "POST" && response.ok) await audit(env, user.login, "tgbots." + path, "");
    return response;
  }

  const section = path === "analytics" ? ANALYTICS : MATERIAL_ACTIONS.has(path) ? MATERIALS : SECTION;
  if (request.method === "GET") {
    if (path === "bots" && !canView(user, SECTION) && (canView(user, MATERIALS) || canView(user, ANALYTICS))) {
      // Для фильтра отчёта достаточно названия и ключа. Настройки ботов закрыты.
      const response = await forward(request, env, path, user);
      if (!response.ok) return bad("не удалось получить список ботов", response.status);
      const data = await response.json();
      return json({ok:true, rows:(data.rows || []).map(({key, title}) => ({key, title}))});
    }
    if (!READ.has(path)) return bad("не найдено", 404);
    if (!canView(user, section)) return bad("нет доступа к разделу «Телеграм-канал»", 403);
    return forward(request, env, path, user);
  }
  if (request.method === "POST") {
    if (!WRITE.has(path)) return bad("не найдено", 404);
    if (!canEdit(user, section) || user.login === "shared") return bad("менять может только тот, у кого правка раздела «Телеграм-канал»", 403);
    const res = await forward(request, env, path, user);
    await audit(env, user.login, "tgbots." + path, new URL(request.url).searchParams.get("key") || "");
    return res;
  }
  return bad("метод не поддерживается", 405);
}
