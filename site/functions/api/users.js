// Пользователи: только персональная сессия администратора.
//   GET   /api/users                      — список
//   POST  /api/users {login,name,role,sections}            — создать, вернёт временный пароль
//   PATCH /api/users {login, action, ...}  — reset (новый временный пароль) / disable / enable / update {name,role,sections}
import { json, bad, canRead, isAdmin, hashPassword, randomId, audit, now, tgSend, SECTIONS, NOTIFY, notifyList, getCookie, SESSION_COOKIE, viewerSelection } from "./_lib.js";

const ROLES = ["admin", "head", "member", "viewer"];
const RE_LOGIN = /^[a-z0-9._-]{3,32}$/;

function tempPassword() {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  const b = crypto.getRandomValues(new Uint8Array(12));
  return [...b].map((x) => abc[x % abc.length]).join("");
}

async function gate(request, env) {
  const user = await canRead(request, env);
  if (!user || !isAdmin(user)) return null;
  return user;
}

export async function onRequestGet({ request, env }) {
  const me = await gate(request, env);
  if (!me) return bad("только для администратора", 403);
  const rows = await env.DB.prepare(
    "SELECT login, name, role, sections, active, created_at, last_login, must_change, tg_id, tg_username, photo, notify FROM users ORDER BY role, login").all();
  const pr = await env.DB.prepare("SELECT login, section, level FROM perms").all();
  const byLogin = {};
  for (const r of (pr.results || [])) (byLogin[r.login] = byLogin[r.login] || {})[r.section] = Number(r.level);
  const users = (rows.results || []).map((u) => Object.assign(u, { perms: byLogin[u.login] || (u.role === "viewer" ? viewerSelection(u.sections) : null) }));
  return json({ ok: true, users, sections: SECTIONS, topics: NOTIFY });
}

export async function onRequestPost({ request, env }) {
  const me = await gate(request, env);
  if (!me) return bad("только для администратора", 403);
  let b;
  try { b = await request.json(); } catch (e) { return bad("тело не JSON"); }
  const login = String(b.login || "").trim().toLowerCase();
  if (!RE_LOGIN.test(login)) return bad("логин: 3–32 символа, латиница, цифры, точка, дефис");
  const role = ROLES.includes(b.role) ? b.role : "member";
  const sections = String(b.sections || "").split(",").map((s) => s.trim()).filter(Boolean).join(",");
  const exists = await env.DB.prepare("SELECT login FROM users WHERE login = ?").bind(login).first();
  if (exists) return bad("такой логин уже есть", 409);
  const password = tempPassword(), salt = randomId(16);
  await env.DB.prepare(
    "INSERT INTO users (login, pass_hash, salt, name, role, sections, active, must_change, created_at, temp_expires) VALUES (?,?,?,?,?,?,1,1,?,?)")
    .bind(login, await hashPassword(password, salt), salt, String(b.name || "").slice(0, 80), role, sections, now(), new Date(Date.now()+86400000).toISOString()).run();
  await audit(env, me.login, "user.create", login, role + (sections ? " " + sections : ""));
  return json({ ok: true, login, password });
}

export async function onRequestPatch({ request, env }) {
  const me = await gate(request, env);
  if (!me) return bad("только для администратора", 403);
  let b;
  try { b = await request.json(); } catch (e) { return bad("тело не JSON"); }
  const login = String(b.login || "").trim().toLowerCase();
  const row = await env.DB.prepare("SELECT login, role, sections FROM users WHERE login = ?").bind(login).first();
  if (!row) return bad("пользователь не найден", 404);
  const action = String(b.action || "");
  if (action === "reset") {
    const password = tempPassword(), salt = randomId(16);
    const keep = login === me.login ? getCookie(request,SESSION_COOKIE) : "";
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET pass_hash=?,salt=?,must_change=1,temp_expires=? WHERE login=?")
        .bind(await hashPassword(password,salt),salt,new Date(Date.now()+86400000).toISOString(),login),
      env.DB.prepare("DELETE FROM sessions WHERE login=? AND id!=?").bind(login,keep),
    ]);
    await audit(env, me.login, "user.reset", login);
    return json({ ok: true, password });
  }
  if (action === "disable" || action === "enable") {
    if (action === "disable" && login === me.login) return bad("нельзя отключить себя");
    await env.DB.prepare("UPDATE users SET active = ? WHERE login = ?").bind(action === "enable" ? 1 : 0, login).run();
    if (action === "disable") await env.DB.prepare("DELETE FROM sessions WHERE login = ?").bind(login).run();
    await audit(env, me.login, "user." + action, login);
    return json({ ok: true });
  }
  if (action === "approve") {
    if (row.role !== "pending") return bad("это не заявка");
    const role = ROLES.includes(b.role) ? b.role : "member";
    const sections = String(b.sections || "").split(",").map((s) => s.trim()).filter(Boolean).join(",");
    const result = await env.DB.prepare("UPDATE users SET role = ?, sections = ?, active = 1 WHERE login = ? AND role = 'pending'").bind(role, sections, login).run();
    if (!result.meta.changes) return bad("заявка уже обработана", 409);
    await audit(env, me.login, "user.approve", login, role + (sections ? " " + sections : ""));
    const u = await env.DB.prepare("SELECT tg_id FROM users WHERE login = ?").bind(login).first();
    if (u && u.tg_id) await tgSend(env, u.tg_id, "Доступ в Штаб открыт. Если вкладка входа ещё открыта, она откроет Штаб сама. Иначе: " + new URL(request.url).origin + "/ — кнопка «Войти через Telegram».");
    return json({ ok: true });
  }
  if (action === "reject") {
    if (row.role !== "pending") return bad("это не заявка");
    await env.DB.prepare("DELETE FROM users WHERE login = ? AND role = 'pending'").bind(login).run();
    await audit(env, me.login, "user.reject", login);
    return json({ ok: true });
  }
  if (action === "perms") {
    // полный набор прав: {section: 0|1|2}; отсутствующие разделы наследуют отдел
    const perms = (b.perms && typeof b.perms === "object") ? b.perms : {};
    const stmts = [env.DB.prepare("DELETE FROM perms WHERE login = ?").bind(login)];
    const note = [];
    const role = ROLES.includes(b.role) ? b.role : row.role;
    for (const s of Object.keys(perms)) {
      if (s === "*" && perms[s] === 0) {
        stmts.push(env.DB.prepare("INSERT INTO perms (login, section, level) VALUES (?, '*', 0)").bind(login));
        note.push("*=0");
        continue;
      }
      if (!SECTIONS.includes(s)) continue;
      const lv = Math.max(0, Math.min(role === "viewer" ? 1 : 2, parseInt(perms[s], 10) || 0));
      stmts.push(env.DB.prepare("INSERT INTO perms (login, section, level) VALUES (?,?,?)").bind(login, s, lv));
      note.push(s + "=" + lv);
    }
    // После сохранения дерева прежний список не должен восстановиться при снятии ограничений.
    if (role === "viewer" || row.role === "viewer") {
      stmts.push(env.DB.prepare("UPDATE users SET sections = '' WHERE login = ?").bind(login));
    }
    if (b.role && ROLES.includes(b.role) && !(login === me.login && b.role !== "admin")) {
      stmts.push(env.DB.prepare("UPDATE users SET role = ? WHERE login = ?").bind(b.role, login));
    }
    if (typeof b.name === "string") stmts.push(env.DB.prepare("UPDATE users SET name = ? WHERE login = ?").bind(b.name.slice(0, 80), login));
    if (b.notify != null) { const n = notifyList(b.notify); stmts.push(env.DB.prepare("UPDATE users SET notify = ? WHERE login = ?").bind(n, login)); note.push("уведомления=" + (n || "нет")); }
    await env.DB.batch(stmts);
    await audit(env, me.login, "user.perms", login, note.join(" "));
    return json({ ok: true });
  }
  if (action === "update") {
    const role = ROLES.includes(b.role) ? b.role : row.role;
    if (login === me.login && role !== "admin") return bad("нельзя снять с себя администратора");
    const sections = String(b.sections ?? row.sections ?? "").split(",").map((s) => s.trim()).filter(Boolean).join(",");
    const update = env.DB.prepare("UPDATE users SET name = ?, role = ?, sections = ? WHERE login = ?")
      .bind(String(b.name || "").slice(0, 80), role, sections, login);
    if (role === "viewer" && typeof b.sections === "string") {
      await env.DB.batch([update, env.DB.prepare("DELETE FROM perms WHERE login = ?").bind(login)]);
    } else {
      await update.run();
    }
    await audit(env, me.login, "user.update", login, role + (sections ? " " + sections : ""));
    return json({ ok: true });
  }
  return bad("неизвестное действие");
}
