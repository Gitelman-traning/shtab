import {reserve,QuotaError,quotaResponse} from "./api/_quota.js";
import { safeReturn } from "./api/_return-to.js";
/** Персональный вход по паролю или Telegram; общий пароль и публичный setup отключены. */

import { changePassword } from "./api/me.js";
import { beginLogin, redeemCode } from "./api/_tg-login.js";
import { loadSecrets } from "./_secrets.js";
import { getCookie, currentUser, createSession, dropSession, verifyPassword, hashPassword, randomId, audit, tgVerify, tgSend, tgRequestAccess, now, level, sectionOf, SESSION_COOKIE } from "./api/_lib.js";

const RE_LOGIN = /^[a-z0-9._-]{3,32}$/;

function registerPage(message, values = {}, tgBot = "") {
  const v = (k) => String(values[k] || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;");
  const note = message ? `<p class="err">${message}</p>` : `<p class="hint">Заявка уйдёт администратору. После подтверждения войдёте с этим логином и паролем.</p>`;
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Штаб · Регистрация</title>
${STYLE}</head><body>
<form method="POST" action="/__register">
  <div class="mark">12</div>
  <h1>Штаб · Регистрация</h1>
  ${note}
  <input type="text" name="login" placeholder="Логин: латиница, цифры, точка, дефис" value="${v("login")}" required autocomplete="username" minlength="3" maxlength="32" aria-label="Логин">
  <input type="text" name="name" placeholder="Имя и фамилия" value="${v("name")}" required maxlength="80" autocomplete="name" aria-label="Имя">
  <input type="password" name="password" placeholder="Пароль, от 8 символов" required minlength="8" autocomplete="new-password" aria-label="Пароль">
  <input type="password" name="password2" placeholder="Пароль ещё раз" required minlength="8" autocomplete="new-password" aria-label="Повтор пароля">
  <button type="submit">Отправить заявку</button>
  <p class="hint"><a href="/">Уже есть доступ? Войти</a></p>
</form></body></html>`;
}

const COOKIE = "okk_auth"; // удаляем старую cookie при выходе, но больше не принимаем её

const STYLE = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=TikTok+Sans:opsz,wght@12..36,300..900&display=swap">
<style>
  :root{--ground:#f2f2f2;--surface:#fff;--line:#dedbd4;--text:#151616;--muted:#6b6760;
    --accent:#8a6f3d;--gold-a:#d8c9a8;--gold-b:#b59f76;--bad:#b8342a;--bad-bg:#f8ded9}
  @media (prefers-color-scheme:dark){:root{--ground:#151616;--surface:#1c1e1d;--line:#2c2f2e;
    --text:#f4f2ee;--muted:#948f86;--accent:#c9b487;--bad:#f95d51;--bad-bg:#301718}}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--ground);
    color:var(--text);font-family:"TikTok Sans",Arial,Helvetica,sans-serif;padding:24px}
  form{background:var(--surface);border:1px solid var(--line);padding:28px;width:min(380px,100%);
    display:flex;flex-direction:column;gap:14px}
  .mark{width:36px;height:36px;display:grid;place-items:center;color:#151616;font-weight:800;
    background:linear-gradient(135deg,var(--gold-a),var(--gold-b));letter-spacing:-.04em}
  h1{margin:0;font-size:16px;font-weight:800;text-transform:uppercase;letter-spacing:-.01em}
  .hint,.err{margin:0;font-size:12.5px;color:var(--muted);line-height:1.45}
  .hint a{color:var(--accent)}
  .err{color:var(--bad);background:var(--bad-bg);padding:8px 10px}
  input{font-family:inherit;font-size:15px;padding:10px 12px;border:1px solid var(--line);
    background:var(--ground);color:var(--text);width:100%}
  button{font-family:inherit;font-size:12px;font-weight:800;text-transform:uppercase;
    letter-spacing:.08em;padding:11px;border:0;cursor:pointer;color:#151616;
    background:linear-gradient(135deg,var(--gold-a),var(--gold-b))}
  :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  .or{display:flex;align-items:center;gap:10px;color:var(--muted);font-size:12px}.or::before,.or::after{content:"";flex:1;height:1px;background:var(--line)}
  .tg{display:flex;justify-content:center;min-height:40px}
  .tgbtn{display:block;text-align:center;text-decoration:none;font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;padding:11px;background:#145d83;color:#fff}
  .tgbtn:hover,.tgbtn:focus-visible{background:#104b6b}
</style>`;

function returnField(target) {
  const escaped=safeReturn(target).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
  return `<input id="return-to" type="hidden" name="returnTo" value="${escaped}"><script nonce="__AUTH_NONCE__">(function(){var el=document.getElementById("return-to");if(!location.pathname.startsWith("/__"))el.value=location.pathname+location.search+location.hash;else if(location.hash&&!el.value.includes("#"))el.value+=location.hash;document.cookie="__Host-shtab_return="+encodeURIComponent(el.value)+"; Path=/; Max-Age=600; Secure; SameSite=Lax";})();</script>`;
}

function page({ message, tgBot, returnTo="/" }) {
  const title = "Вход";
  const hint = "Страница закрыта: внутри данные компании. Входите по своему логину и паролю или через Telegram.";
  const action = "/__login";
  const button = "Войти";
  const autocomplete = "current-password";
  const note = message ? `<p class="err">${message}</p>` : `<p class="hint">${hint}</p>`;
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Штаб · Вход</title>
${STYLE}</head><body>
<form method="POST" action="${action}">
  ${returnField(returnTo)}
  <div class="mark">12</div>
  <h1>Штаб · ${title}</h1>
  ${note}
  <input type="text" name="login" placeholder="Логин" autofocus required autocomplete="username" aria-label="Логин">
  <input type="password" name="password" placeholder="Пароль" required
         autocomplete="${autocomplete}" aria-label="Пароль">
  <button type="submit">${button}</button>
  ${tgBot ? `<div class="or"><span>или</span></div>
  <a class="tgbtn" id="tgbtn" role="link" aria-disabled="true" tabindex="0" target="_blank" rel="noopener">Войти через Telegram</a>
  <p class="hint" id="tgst">Кнопка откроет бота @${tgBot}: нажмите в нём «Start», и эта вкладка впустит вас сама.
  Первый раз — заявка, администратор подтверждает доступ.</p>
  <button type="button" id="tg-retry" hidden>Повторить вход через Telegram</button>
  <script nonce="__AUTH_NONCE__">
  (function(){
    var bot=${JSON.stringify(tgBot)}, btn=document.getElementById("tgbtn"), st=document.getElementById("tgst"), code="", timer=0, slow=0;
    // код живёт в sessionStorage: мобильный браузер, пока человек в Telegram, может перезагрузить вкладку — она продолжит ждать тот же код
    function keep(c){ try{ c?sessionStorage.setItem("tgcode",c):sessionStorage.removeItem("tgcode"); }catch(e){} }
    var retry=document.getElementById("tg-retry"), polling=false;
    async function call(url,opt){var ctrl=new AbortController(),timer=setTimeout(function(){ctrl.abort();},12000);try{var r=await fetch(url,Object.assign({signal:ctrl.signal},opt));if(!r.ok)throw Error("HTTP "+r.status);return await r.json();}finally{clearTimeout(timer);}}
    function setCode(c){code=c||"";keep(code);btn.setAttribute("aria-disabled",code?"false":"true");if(code)btn.href="https://t.me/"+bot+"?start="+code;else btn.removeAttribute("href");}
    function failed(){clearInterval(timer);timer=0;retry.hidden=false;btn.removeAttribute("href");btn.setAttribute("aria-disabled","true");st.textContent="Не удалось связаться со Штабом. Проверьте соединение и повторите вход.";}
    async function fresh(){retry.hidden=true;setCode("");st.textContent="Получаем ссылку для входа…";try{var d=await call("/__tglink?returnTo="+encodeURIComponent(document.getElementById("return-to").value),{method:"POST"});if(!/^[a-f0-9]{32}$/.test(d.code))throw Error();setCode(d.code);st.textContent="Нажмите «Войти через Telegram», затем «Start» в боте.";}catch(e){failed();}}
    function start(ms){clearInterval(timer);timer=setInterval(poll,ms||2500);}
    async function poll(){
      if(!code||polling)return;polling=true;
      try{var d=await call("/__tglink?code="+code);
        if(d.status==="ok"){clearInterval(timer);keep("");location.href=d.returnTo||"/";return;}
        if(d.status==="pending"){st.textContent="Заявка ждёт подтверждения администратора.";if(!slow){slow=1;start(10000);}return;}
        if(d.status==="expired"){clearInterval(timer);timer=0;setCode("");retry.hidden=false;st.textContent="Ссылка устарела. Получите новую.";return;}
        if(d.status!=="wait")throw Error();
      }catch(e){failed();}finally{polling=false;}
    }
    retry.onclick=function(){if(code){retry.hidden=true;setCode(code);start();poll();}else{fresh();}};
    var saved=""; try{ saved=sessionStorage.getItem("tgcode")||""; }catch(e){}
    if(/^[a-f0-9]{32}$/.test(saved)){ setCode(saved); start(); poll(); } else fresh();
    btn.addEventListener("click",function(e){ if(!btn.hasAttribute("href")){e.preventDefault();return;} st.textContent="Ждём ответа от Telegram: в боте нажмите «Start»…"; slow=0; start(); });
    document.addEventListener("visibilitychange",function(){ if(!document.hidden && timer) poll(); });
  })();
  </script>` : ""}
  <p class="hint" style="text-align:center">Нет доступа? Нажмите «Войти через Telegram» — администратор подтвердит заявку.</p>
</form></body></html>`;
}

function jsonResp(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra } });
}

function html(body, status = 200) {
  const nonce=randomId(16);
  body=body.replaceAll('nonce="__AUTH_NONCE__"', 'nonce="'+nonce+'"');
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "Content-Security-Policy": "default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "X-Frame-Options":"DENY", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff",
    },
  });
}

export async function onRequest(context) {
  let response;
  try { response=await handle(context); }
  catch(error) {
    if(error instanceof QuotaError) response=quotaResponse(error);
    else {
    console.error('shtab.request_failed',error?.name || 'Error');
    response=new URL(context.request.url).pathname.startsWith('/api/') ? jsonResp({ok:false,error:'Сервер временно недоступен'},500) : html('<!doctype html><meta charset=utf-8><p>Сервер временно недоступен. Попробуйте позже.</p>',500);
    }
  }
  const out=new Response(response.body,response);
  out.headers.set('X-Content-Type-Options','nosniff');
  if(!out.headers.has('Referrer-Policy'))out.headers.set('Referrer-Policy','strict-origin-when-cross-origin');
  if(!out.headers.has('Content-Security-Policy'))out.headers.set('Content-Security-Policy',"frame-ancestors 'self'; base-uri 'self'");
  if(!out.headers.has('X-Frame-Options'))out.headers.set('X-Frame-Options','SAMEORIGIN');
  return out;
}

async function handle(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  let returnTo=safeReturn(url.pathname.startsWith("/__") ? url.searchParams.get("returnTo") || getCookie(request,"__Host-shtab_return") : url.pathname+url.search+url.hash);
  await loadSecrets(env, context);   // секреты из Doppler (если задан DOPPLER_TOKEN) — для всех маршрутов, включая /api/*
  // старый адрес okk-dashboard.pages.dev: всех, кроме координатора, переводим на новый сайт (решение Никиты 05.10.2026)
  const OLD_HOST = "okk-dashboard.pages.dev", NEW_SITE = env.SITE_URL || "https://shtab-20v.pages.dev";
  if (url.hostname === OLD_HOST) {
    const who = await currentUser(request, env).catch(() => null);
    if (!who || who.login !== "nikita") return Response.redirect(NEW_SITE + url.pathname + url.search, 302);
  }

  // API витрины Штаба проверяет доступ сам: токен сборщика или персональная сессия
  if (url.pathname.startsWith("/api/") || url.pathname === "/__ask") {
    // Часть действий (задачи, пинги, выпуск ссылок) доступна обычным сотрудникам
    // даже без правки раздела. Для читателя закрываем запись до вызова обработчика.
    const changingPassword = url.pathname === "/api/me" && request.method === "PUT";
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && !changingPassword && getCookie(request, SESSION_COOKIE)) {
      const user = await currentUser(request, env, true);
      if (user?.role === "viewer") return jsonResp({ok:false, error:"У вас доступ только для просмотра"}, 403);
    }
    if (url.pathname.startsWith("/api/")) return next();
  }
  // иконка вкладки — без входа, иначе на странице входа её нет
  if (/^\/(favicon(-\d+)?\.(ico|png)|apple-touch-icon\.png)$/.test(url.pathname)) return next();
  // проверка связи с АТС — скрытая страница без входа (23.10.2026): сотрудник открывает её по прямой ссылке
  if (/^\/pbx-check(\.html|\.js|\.css)?\/?$/.test(url.pathname)) return next();

  if (url.pathname === "/__password") {
    const user = await currentUser(request,env,true);
    if (!user) return html(page({returnTo,tgBot:env.TG_BOT_NAME,message:"Войдите для смены пароля."}),401);
    const passwordSet = await env.DB.prepare("SELECT pass_hash != '' AS present FROM users WHERE login=?").bind(user.login).first();
    let error="", status=200;
    if (request.method === "POST") {
      const form=await request.formData();
      const result=await changePassword(request,env,{password:form.get("password"),new_password:form.get("new_password")});
      if (result.ok) return new Response(null,{status:303,headers:{Location:safeReturn(form.get("returnTo") || returnTo),"Set-Cookie":result.headers.get("Set-Cookie"),"Cache-Control":"no-store"}});
      error=(await result.json()).error;status=result.status;
    }
    return html(`<!doctype html><html lang="ru"><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1"><title>Штаб · Смена пароля</title>${STYLE}<form method="post">${returnField(returnTo)}<h1>Смена пароля</h1><p class="hint">${user.must_change ? "Замените временный пароль, чтобы открыть Штаб." : "После смены пароля другие устройства выйдут из аккаунта."}</p>${error ? '<p class="err">'+error+'</p>' : ''}${passwordSet.present ? '<label>Текущий пароль<input name="password" type="password" required autocomplete="current-password"></label>' : ''}<label>Новый пароль<input name="new_password" type="password" required minlength="8" maxlength="1024" autocomplete="new-password"></label><button>Сохранить пароль</button><a href="/__logout">Выйти</a></form></html>`,status);
  }
  if (url.pathname === "/__setup") return html(page({returnTo, tgBot: env.TG_BOT_NAME, message: "Общий вход отключён. Войдите под личным аккаунтом." }), 410);
  // тело читаем только у форм входа: иначе запрос уйдёт дальше уже «пустым»
  const isForm = request.method === "POST" &&
    (url.pathname === "/__login" || url.pathname === "/__register");
  const posted = isForm;
  let value = "", login = "", reg = null;
  if (isForm) {
    const form = await request.formData();
    returnTo=safeReturn(form.get("returnTo") || returnTo);
    value = String(form.get("password") || "");
    login = String(form.get("login") || "").trim().toLowerCase();
    if (url.pathname === "/__register") reg = { name: String(form.get("name") || "").trim().slice(0, 80), password2: String(form.get("password2") || "") };
  }

  // самостоятельная регистрация: заявка ждёт подтверждения администратора
  if (url.pathname === "/__register") {
    // решение 02.10.2026: новые сотрудники входят только через Telegram; регистрация с паролем закрыта, старые пароли работают
    if (env.ALLOW_PASSWORD_REGISTER !== "1") return Response.redirect(url.origin + "/", 302);
    if (request.method !== "POST") return html(registerPage("", {}, env.TG_BOT_NAME), 200);
    if (!env.DB) return html(registerPage("База пользователей не подключена."), 500);
    const vals = { login, name: reg.name };
    if (!RE_LOGIN.test(login)) return html(registerPage("Логин: 3–32 символа, латиница, цифры, точка, дефис.", vals), 400);
    if (login === "admin") return html(registerPage("Этот логин занят.", vals), 400);
    if (reg.name.length < 2) return html(registerPage("Укажите имя и фамилию.", vals), 400);
    if (value.length < 8) return html(registerPage("Пароль короче 8 символов.", vals), 400);
    if (value !== reg.password2) return html(registerPage("Пароли не совпадают.", vals), 400);
    const taken = await env.DB.prepare("SELECT login FROM users WHERE login = ?").bind(login).first();
    if (taken) return html(registerPage("Такой логин уже есть. Если это вы — войдите или попросите администратора сбросить пароль.", vals), 409);
    const salt = randomId(16);
    await env.DB.prepare(
      "INSERT INTO users (login, pass_hash, salt, name, role, sections, active, must_change, created_at) VALUES (?,?,?,?,'pending','',0,0,?)")
      .bind(login, await hashPassword(value, salt), salt, reg.name, now()).run();
    await audit(env, login, "register", login, reg.name);
    await tgSend(env, env.TG_ADMIN_CHAT, "Штаб: заявка на доступ — " + reg.name + " (" + login + "). Подтвердить: " + url.origin + "/users");
    return html(page({returnTo, tgBot: env.TG_BOT_NAME, message: "Заявка отправлена. Когда администратор подтвердит доступ, входите с этим логином и паролем." }), 202);
  }

  // выход: снимаем и общую cookie, и именную сессию
  if (url.pathname === "/__logout") {
    const gone = await dropSession(env, request);
    return new Response(null, { status: 303, headers: [["Location", "/"], ["Set-Cookie", `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`], ["Set-Cookie", gone], ["Cache-Control", "no-store"]] });
  }

  if (url.pathname === "/__tglink") {
    if (!env.TG_BOT_TOKEN || !env.DB) return jsonResp({ status: "off" }, 503);
    if (request.method === "POST") {
      await reserve(env,request,"tg",getCookie(request,"__Host-shtab_tg"));
      const grant = await beginLogin(env, request,returnTo);
      return jsonResp({ code: grant.code }, 200, { "Set-Cookie": grant.cookie });
    }
    if (request.method !== "GET") return jsonResp({ status: "invalid" }, 405);
    const direct = url.searchParams.has("go");
    const result = await redeemCode(env, request, url.searchParams.get(direct ? "go" : "code") || "", direct);
    const headers = { "Cache-Control": "no-store" };
    if (result.cookie) headers["Set-Cookie"] = result.cookie;
    if (direct) return new Response(null, {status:303, headers:{...headers, Location:safeReturn(result.returnTo)}});
    return jsonResp({status:result.status, returnTo:result.returnTo}, 200, headers);
  }

  // вход через Telegram: виджет возвращает сюда подписанные данные аккаунта
  if (url.pathname === "/__tg") {
    if (!env.TG_BOT_TOKEN || !env.DB) return html(page({returnTo, tgBot: env.TG_BOT_NAME, message: "Вход через Telegram не настроен." }), 503);
    const tg = await tgVerify(url.searchParams, env.TG_BOT_TOKEN);
    if (!tg) return html(page({returnTo, tgBot: env.TG_BOT_NAME, message: "Подпись Telegram не сошлась или устарела. Попробуйте ещё раз." }), 403);
    const req = await tgRequestAccess(env, tg, url.origin);
    if (req.status === "created") {
      return html(page({returnTo, tgBot: env.TG_BOT_NAME, message: "Заявка отправлена. Администратор подтвердит доступ, и вы сможете войти этой же кнопкой." }), 202);
    }
    if (req.status === "pending") {
      return html(page({returnTo, tgBot: env.TG_BOT_NAME, message: "Заявка ещё не подтверждена. Мы напишем в Telegram, когда доступ откроют." }), 403);
    }
    const row = { login: req.login };
    await env.DB.prepare("UPDATE users SET tg_username = ?, photo = ? WHERE login = ?").bind(tg.username || "", tg.photo_url || "", row.login).run();
    const s = await createSession(env, row.login);
    if (!s) return html(page({returnTo,message:"Срок доступа истёк. Обратитесь к администратору."}),403);
    await audit(env, row.login, "login.tg");
    return new Response(null, { status: 303, headers: { Location: returnTo, "Set-Cookie": s.cookie, "Cache-Control": "no-store" } });
  }

  // именной пользователь: проверяем только базу пользователей, сессия в cookie shtab_s
  if (posted && url.pathname === "/__login") {
    const attempt=await reserve(env,request,"password",login);
    const row = env.DB ? await env.DB.prepare("SELECT login, pass_hash, salt, active, role,must_change,temp_expires FROM users WHERE login = ?").bind(login).first() : null;
    if (row && row.role === "pending" && await verifyPassword(value, row.salt, row.pass_hash)) {
      return html(page({returnTo, tgBot: env.TG_BOT_NAME, message: "Заявка ещё не подтверждена администратором. Попробуйте позже." }), 403);
    }
    if (!row || !row.active || !(await verifyPassword(value, row.salt, row.pass_hash))) {
      await audit(env, login, "login.fail");
      return html(page({returnTo, tgBot: env.TG_BOT_NAME, message: "Логин или пароль не подошли. Попробуйте ещё раз." }), 401);
    }
    const s = await createSession(env, row.login, row.pass_hash);
    if (!s) return html(page({returnTo,message:"Срок доступа истёк. Обратитесь к администратору."}),403);
    await env.DB.prepare("DELETE FROM security_usage WHERE id=?").bind(attempt).run();
    await audit(env, row.login, "login");
    return new Response(null, { status: 303, headers: { Location: returnTo, "Set-Cookie": s.cookie, "Cache-Control": "no-store" } });
  }
  const personal = env.DB ? await currentUser(request, env,true) : null;
  if (personal?.must_change) return new Response(null,{status:303,headers:{Location:"/__password?returnTo="+encodeURIComponent(returnTo),"Cache-Control":"no-store"}});
  if (personal) {
    const sec = sectionOf(url.pathname);
    if (personal.role === "viewer" && sec === "hub" && !level(personal, sec)) {
      const destinations = [
        "/marketing/telegram/materials/", "/marketing/telegram/analytics/", "/tasks/",
        "/sales/", "/sales/l1/", "/sales/l2/", "/sales/l2/meetings", "/marketing/",
        "/marketing/telegram/", "/marketing/instagram/", "/marketing/influence/",
        "/marketing/youtube/", "/marketing/youtube/deals/", "/marketing/fb/",
        "/marketing/sitechat/", "/marketing/site/", "/hr/", "/hr/structure/", "/hr/events/",
        "/hr/leave/", "/hr/team/", "/guide/", "/status"
      ];
      const first = destinations.find(path => level(personal, sectionOf(path)));
      if (first) return new Response(null, {status:302, headers:{Location:first, "Cache-Control":"no-store"}});
    }
    if (sec && level(personal, sec) === 0) {
      return html(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Штаб · Раздел закрыт</title>${STYLE}</head><body>
<form onsubmit="return false"><div class="mark">12</div><h1>Раздел закрыт</h1><p class="hint">У вашего аккаунта нет доступа к этому разделу. Если он нужен по работе — напишите администратору.</p><p class="hint"><a href="/" style="color:var(--accent)">На общий экран</a> · <a href="/__logout" style="color:var(--accent)">Выйти</a></p></form></body></html>`, 403);
    }
    const response = await next();
    const out = new Response(response.body, response);
    out.headers.set("Cache-Control", "no-store");
    out.headers.set("X-Robots-Tag", "noindex, nofollow");
    return out;
  }

  return html(page({returnTo, tgBot: env.TG_BOT_NAME, message: "" }), 401);
}
