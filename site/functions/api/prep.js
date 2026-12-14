// Подготовка диагноста к встрече (collector/prep.py, страница /sales/l2/prep/).
// GET  /api/prep?days=14&back=30    — список подготовок (право sales.l2): встречи за 30 дней назад и на две недели вперёд + очередь и ошибки.
//                                     Заодно дотягивает диагноста из копии сделки на Второй линии для подготовок, где он не определён (до 3 за запрос).
// GET  /api/prep?deal=ID            — одна подготовка целиком (досье, участники, текст, обратная связь) + разбор встречи, если есть
// GET  /api/prep?mode=debriefs      — список разборов встреч (раздел «Разбор встречи»)
// GET  /api/prep?mode=managers      — список людей amo для выбора диагноста (кэш в KV на сутки)
// GET  /api/prep?mode=collector     — для сборщика (токен): {queued, known, no_manager, done_today, cases, styles}
// GET  /api/prep?mode=transcripts&deals=1,2,3 — для сборщика (токен): расшифровки встреч из KV (t:<deal>), которые есть
// POST /api/prep {action:"recalc", deal}                       — поставить в очередь (сборщик подхватит в ближайший прогон)
// POST /api/prep {action:"fill", deal, company, site, turn, staff} — дописать вводные в amo и подготовить
// POST /api/prep {action:"debrief_start", deal}                — «Встреча проведена»: разбор сразу, как появится запись
// POST /api/prep {action:"feedback", deal, useful, comment}    — «полезно / не полезно»
// POST /api/prep {action:"manager", deal, manager}             — диагност вручную
import { ownerMaps } from "./_owners.js";
import { json, bad, canRead, level, now, audit, hasIngestToken } from "./_lib.js";

const LIST_COLS = "deal, contact, meet_at, manager, client, company, niche, turn, staff, geo, status, error, model, tokens_in, tokens_out, searches, amo_url, updated_at";
const AMO = "https://pavelgitelman.amocrm.ru/api/v4";
const L2_PIPES = [9701010, 8733518];

// Токен интеграции Team_Training_Reports (чтение); AMO_TOKEN — запасной.
function amoToken(env) {
  return (env.AMO_TOKEN_REPORTS || env.AMO_TOKEN || "").trim();
}

async function amoGet(env, path, params) {
  const token = amoToken(env);
  if (!token) return null;
  const u = new URL(AMO + path);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, v);
  const r = await fetch(u, { headers: { Authorization: "Bearer " + token } });
  if (r.status === 204) return {};
  if (!r.ok) return null;
  return r.json();
}

// люди amo: id → имя, кэш в KV на сутки
async function amoUsers(env) {
  let users = null;
  try { const raw = await env.OKK_KV.get("prep:amo-users"); if (raw) users = JSON.parse(raw); } catch (e) { users = null; }
  if (!users) {
    const j = await amoGet(env, "/users", { limit: 250 });
    users = {};
    for (const u of ((j && j._embedded && j._embedded.users) || [])) if (u.rights ? u.rights.is_active !== false : true) users[u.id] = u.name || String(u.id);
    if (Object.keys(users).length) await env.OKK_KV.put("prep:amo-users", JSON.stringify(users), { expirationTtl: 86400 });
  }
  return users;
}

// диагност = ответственный открытой копии сделки на Второй линии (через контакт); "" если копии ещё нет
async function findManager(env, deal) {
  const lead = await amoGet(env, "/leads/" + deal, { with: "contacts" });
  const cs = (lead && lead._embedded && lead._embedded.contacts) || [];
  const main = cs.find((c) => c.is_main) || cs[0];
  if (!main) return "";
  const contact = await amoGet(env, "/contacts/" + main.id, { with: "leads" });
  const users = await amoUsers(env);
  for (const x of ((contact && contact._embedded && contact._embedded.leads) || [])) {
    if (x.id === deal) continue;
    const l = await amoGet(env, "/leads/" + x.id);
    if (l && L2_PIPES.includes(l.pipeline_id) && l.status_id !== 142 && l.status_id !== 143) return users[l.responsible_user_id] || String(l.responsible_user_id);
  }
  return "";
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const u = new URL(request.url);
  const mode = u.searchParams.get("mode") || "";
  if (mode === "collector" || mode === "transcripts") {
    if (!hasIngestToken(request, env)) return bad("нет доступа", 401);
    if (mode === "transcripts") {
      const ids = String(u.searchParams.get("deals") || "").split(",").map((x) => Number(x)).filter(Boolean).slice(0, 60);
      const out = [];
      for (const d of ids) {
        const t = await env.OKK_KV.get("t:" + d);
        if (t) out.push({ deal: d, text: t.slice(0, 60000) });
        if (out.length >= 12) break;
      }
      return json({ ok: true, transcripts: out });
    }
    const q = await env.DB.prepare("SELECT deal FROM prep WHERE status = 'queued'").all();
    const k = await env.DB.prepare("SELECT deal FROM prep WHERE status != 'queued'").all();
    const nm = await env.DB.prepare("SELECT deal FROM prep WHERE manager IN ('', 'Администратор') AND status = 'ready' AND updated_at > ?").bind(new Date(Date.now() - 14 * 864e5).toISOString()).all();
    const today = new Date().toISOString().slice(0, 10);
    const dt = await env.DB.prepare("SELECT COUNT(*) AS n FROM prep WHERE status = 'ready' AND created_at >= ?").bind(today).first();
    const c = await env.DB.prepare("SELECT deal, pipeline, name, company, niche, sphere, turn, staff, site, role, city, country, paid_at, result, checked_at, source FROM prep_cases").all();
    const st = await env.DB.prepare("SELECT manager, text FROM prep_style").all();
    let alumni = [];   // база кейсов выпускников из отчётных презентаций (19.10.2026)
    try { alumni = (await env.DB.prepare("SELECT * FROM prep_alumni ORDER BY id").all()).results || []; } catch (e) { alumni = []; }
    return json({ ok: true, queued: (q.results || []).map((r) => r.deal), known: (k.results || []).map((r) => r.deal), no_manager: (nm.results || []).map((r) => r.deal),
      done_today: (dt && dt.n) || 0, cases: c.results || [], styles: st.results || [], alumni });
  }
  const user = await canRead(request, env);
  if (!user || level(user, "sales.l2") < 1) return bad("нет доступа", 401);
  if (mode === "debriefs") {   // раздел «Разбор встречи» (13.10.2026)
    const r = await env.DB.prepare("SELECT deal, loyalty, client, company, manager, meeting_at, model, updated_at FROM prep_debrief ORDER BY meeting_at DESC LIMIT 500").all();
    let pending = [];   // цепочка (15.10.2026): по каким сделкам разбор ещё не готов и почему
    try { pending = (await env.DB.prepare("SELECT deal, l2, status, note, client, company, manager, meet_at, updated_at FROM debrief_queue WHERE status != 'ready' ORDER BY meet_at DESC LIMIT 200").all()).results || []; } catch (e) { pending = []; }
    const own = await ownerMaps(env);   // 22.10.2026: «чья» + фильтр «Мои / Все»
    return json({ ok: true, rows: (r.results || []).map((x) => own.tag(x)), pending: pending.map((x) => own.tag(x)), me: user.login, me_name: own.names[user.login] || "" });
  }
  if (mode === "managers") {
    const users = await amoUsers(env);
    return json({ ok: true, managers: Object.values(users).sort((a, b) => a.localeCompare(b, "ru")) });
  }
  const deal = Number(u.searchParams.get("deal"));
  if (deal) {
    let row = await env.DB.prepare("SELECT * FROM prep WHERE deal = ?").bind(deal).first();
    // разбор встречи (13.10.2026): может быть и без подготовки
    let debrief = null;
    try { debrief = await env.DB.prepare("SELECT text, loyalty, client, company, manager, meeting_at, model, cost, updated_at FROM prep_debrief WHERE deal = ?").bind(deal).first(); } catch (e) { debrief = null; }
    if (!row && !debrief) return bad("подготовки нет", 404);
    if (!row) row = { deal, status: "none", brief: "", client: debrief.client, company: debrief.company, manager: debrief.manager,
                      meet_at: debrief.meeting_at, amo_url: "https://pavelgitelman.amocrm.ru/leads/detail/" + deal };
    let sources = [], cases = [];
    try { sources = JSON.parse(row.sources || "[]"); } catch (e) { sources = []; }
    try { cases = JSON.parse(row.cases || "[]"); } catch (e) { cases = []; }
    const fb = await env.DB.prepare("SELECT login, useful, comment, at FROM prep_feedback WHERE deal = ? ORDER BY at DESC").bind(deal).all();
    let versions = [];
    try { versions = (await env.DB.prepare("SELECT id, label, text, loyalty, model, cost, created_at FROM prep_debrief_ver WHERE deal = ? ORDER BY id").bind(deal).all()).results || []; } catch (e) { versions = []; }
    return json({ ok: true, row: { ...row, sources, cases }, debrief, versions, feedback: fb.results || [], me: user.login });
  }
  const days = Math.min(Number(u.searchParams.get("days")) || 14, 60);
  const back = Math.min(Number(u.searchParams.get("back")) || 30, 120);   // прошедшие встречи тоже видны — подготовку смотрят и после встречи
  const from = new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
  const to = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10) + " 99";
  const rows = (await env.DB.prepare(
    "SELECT " + LIST_COLS + " FROM prep WHERE (meet_at >= ? AND meet_at <= ?) OR status != 'ready' OR meet_at = '' ORDER BY meet_at DESC, updated_at DESC LIMIT 300")
    .bind(from, to).all()).results || [];
  // разборы встреч: отметка у подготовки + сделки, где есть только разбор (без подготовки)
  try {
    const deb = (await env.DB.prepare("SELECT deal, loyalty, client, company, manager, meeting_at, updated_at FROM prep_debrief").all()).results || [];
    const byDeal = {};
    for (const r of rows) byDeal[r.deal] = r;
    for (const d of deb) {
      if (byDeal[d.deal]) { byDeal[d.deal].debrief = d.loyalty || 0; continue; }
      if (d.meeting_at && d.meeting_at < from) continue;
      rows.push({ deal: d.deal, status: "none", meet_at: d.meeting_at, client: d.client, company: d.company, manager: d.manager,
                  debrief: d.loyalty || 0, updated_at: d.updated_at, amo_url: "https://pavelgitelman.amocrm.ru/leads/detail/" + d.deal });
    }
    rows.sort((a, b) => String(b.meet_at || "").localeCompare(String(a.meet_at || "")));
  } catch (e) { /* таблицы разборов может ещё не быть */ }
  // диагност не определён — копия на Второй линии могла появиться позже; дотягиваем прямо здесь, не дожидаясь сборщика
  const pending = rows.filter((r) => (!r.manager || r.manager === "Администратор") && r.status === "ready").slice(0, 3);   // 23.10: «Администратор» — копия ещё не распределена
  if (user.role !== "viewer" && pending.length && amoToken(env)) {
    const work = (async () => {
      for (const r of pending) {
        try {
          const m = await findManager(env, r.deal);
          if (m && m !== "Администратор") { await env.DB.prepare("UPDATE prep SET manager = ?, updated_at = ? WHERE deal = ? AND manager IN ('', 'Администратор')").bind(m, now(), r.deal).run(); r.manager = m; }
        } catch (e) { /* в следующий раз */ }
      }
    })();
    await work;
  }
  const cases = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN result != '' THEN 1 ELSE 0 END) AS checked FROM prep_cases").first();
  const own = await ownerMaps(env);
  rows.forEach((x) => own.tag(x));
  return json({ ok: true, rows, cases: (cases && cases.n) || 0, checked: (cases && cases.checked) || 0, me: user.login, me_name: own.names[user.login] || "" });
}

export async function onRequestPost({ request, env }) {
  const user = await canRead(request, env);
  if (!user || level(user, "sales.l2") < 1) return bad("нет доступа", 401);
  let b;
  try { b = await request.json(); } catch (e) { return bad("тело не JSON"); }
  const deal = Number(b.deal);
  if (!deal) return bad("нужна сделка");
  const stamp = now();
  if (b.action === "recalc") {
    await env.DB.prepare(
      "INSERT INTO prep (deal, status, queued_by, amo_url, created_at, updated_at) VALUES (?, 'queued', ?, ?, ?, ?) " +
      "ON CONFLICT(deal) DO UPDATE SET status = 'queued', queued_by = excluded.queued_by, error = '', updated_at = excluded.updated_at")
      .bind(deal, user.login, "https://pavelgitelman.amocrm.ru/leads/detail/" + deal, stamp, stamp).run();
    await audit(env, user.login, "prep.recalc", String(deal), "");
    // 13.10.2026: прогон сразу по нажатию (без расписания) — GitHub Actions repository_dispatch «prep_deal» с номером сделки
    let started = false;
    if (env.GH_DISPATCH_TOKEN) {
      const r = await fetch("https://api.github.com/repos/Gitelman-traning/shtab/dispatches", {
        method: "POST",
        headers: { "Authorization": "Bearer " + env.GH_DISPATCH_TOKEN, "Accept": "application/vnd.github+json", "User-Agent": "shtab-prep" },
        body: JSON.stringify({ event_type: "prep_deal", client_payload: { deal: String(deal) } }),
      }).catch(() => null);
      started = !!(r && r.status === 204);
      if (!started) await audit(env, user.login, "prep.dispatch_fail", String(deal), r ? String(r.status) : "сеть");
    }
    return json({ ok: true, started });
  }
  if (b.action === "fill") {   // 16.10.2026: «не хватает вводных» — диагност дописал, сборщик пишет в сделку amo и сразу готовит
    const t = (x, n) => String(x == null ? "" : x).trim().slice(0, n);
    const fill = { company: t(b.company, 120), site: t(b.site, 200), turn: t(b.turn, 12).replace(/[^\d.,]/g, ""), staff: t(b.staff, 8).replace(/\D/g, "") };
    if (!fill.company && !fill.site && !fill.turn && !fill.staff) return bad("заполните хотя бы одно поле");
    const old = await env.DB.prepare("SELECT inputs FROM prep WHERE deal = ?").bind(deal).first();
    let had = {}; try { had = JSON.parse((old && old.inputs) || "{}"); } catch (e) { had = {}; }
    if (!fill.company && !fill.site && !had.company && !had.site) return bad("нужно название компании, сайт или ссылка на соцсеть — без них подготовку не считаем");
    await env.DB.prepare(
      "INSERT INTO prep (deal, status, queued_by, amo_url, created_at, updated_at) VALUES (?, 'queued', ?, ?, ?, ?) " +
      "ON CONFLICT(deal) DO UPDATE SET status = 'queued', queued_by = excluded.queued_by, error = '', updated_at = excluded.updated_at")
      .bind(deal, user.login, "https://pavelgitelman.amocrm.ru/leads/detail/" + deal, stamp, stamp).run();
    await audit(env, user.login, "prep.fill", String(deal), Object.keys(fill).filter((k) => fill[k]).join(","));
    let started = false;
    if (env.GH_DISPATCH_TOKEN) {
      const r = await fetch("https://api.github.com/repos/Gitelman-traning/shtab/dispatches", {
        method: "POST",
        headers: { "Authorization": "Bearer " + env.GH_DISPATCH_TOKEN, "Accept": "application/vnd.github+json", "User-Agent": "shtab-prep" },
        body: JSON.stringify({ event_type: "prep_deal", client_payload: { deal: String(deal), fill } }),
      }).catch(() => null);
      started = !!(r && r.status === 204);
      if (!started) await audit(env, user.login, "prep.dispatch_fail", String(deal), r ? String(r.status) : "сеть");
    }
    return json({ ok: true, started });
  }
  if (b.action === "debrief_start") {   // 15.10.2026: кнопка «Встреча проведена» — сразу ждём запись и разбираем (без расписания)
    const upd = await env.DB.prepare("UPDATE debrief_queue SET status = 'running', note = ?, updated_at = ? WHERE deal = ?")
      .bind("встреча проведена — ищу запись Zoom", stamp, deal).run();
    if (!(upd.meta && upd.meta.changes)) {
      const p = await env.DB.prepare("SELECT client, company, manager, meet_at FROM prep WHERE deal = ?").bind(deal).first();
      await env.DB.prepare("INSERT INTO debrief_queue (deal, status, note, client, company, manager, meet_at, updated_at) VALUES (?, 'running', ?, ?, ?, ?, ?, ?)")
        .bind(deal, "встреча проведена — ищу запись Zoom", (p && p.client) || "", (p && p.company) || "", (p && p.manager) || "", (p && p.meet_at) || "", stamp).run();
    }
    await audit(env, user.login, "debrief.start", String(deal), "");
    let started = false;
    if (env.GH_DISPATCH_TOKEN) {
      const r = await fetch("https://api.github.com/repos/Gitelman-traning/shtab/dispatches", {
        method: "POST",
        headers: { "Authorization": "Bearer " + env.GH_DISPATCH_TOKEN, "Accept": "application/vnd.github+json", "User-Agent": "shtab-prep" },
        body: JSON.stringify({ event_type: "debrief_deal", client_payload: { deal: String(deal) } }),
      }).catch(() => null);
      started = !!(r && r.status === 204);
    }
    if (!started) await env.DB.prepare("UPDATE debrief_queue SET status = 'wait', note = ? WHERE deal = ?")
      .bind("запустить сразу не вышло — подхвачу в ближайшую проверку (раз в 30 минут)", deal).run();
    return json({ ok: true, started });
  }
  if (b.action === "feedback") {
    const useful = b.useful ? 1 : 0;
    const comment = String(b.comment || "").slice(0, 1000);
    await env.DB.prepare(
      "INSERT INTO prep_feedback (deal, login, useful, comment, at) VALUES (?,?,?,?,?) " +
      "ON CONFLICT(deal, login) DO UPDATE SET useful = excluded.useful, comment = excluded.comment, at = excluded.at")
      .bind(deal, user.login, useful, comment, stamp).run();
    await audit(env, user.login, "prep.feedback", String(deal), (useful ? "полезно" : "не полезно") + (comment ? ": " + comment.slice(0, 100) : ""));
    return json({ ok: true });
  }
  if (b.action === "manager") {
    const manager = String(b.manager || "").trim().slice(0, 80);
    await env.DB.prepare("UPDATE prep SET manager = ?, updated_at = ? WHERE deal = ?").bind(manager, stamp, deal).run();
    await audit(env, user.login, "prep.manager", String(deal), manager);
    return json({ ok: true });
  }
  return bad("неизвестное действие");
}
