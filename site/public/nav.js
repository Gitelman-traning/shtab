/* Общее меню Штаба: аккордеон по отделам, активный пункт по адресу, виджет аккаунта в шапке.
   На странице: <aside class="side" id="side"></aside> внутри .layout и <script src="/nav.js"></script> в конце body. */
(function () {
  // иконка вкладки «HQ» для всех страниц Штаба (ставится здесь, чтобы не править каждую страницу)
  if (!document.querySelector('link[rel="icon"]')) {
    var h = document.head;
    [["icon", "/favicon.ico", "", "any"], ["icon", "/favicon-32.png", "image/png", "32x32"], ["apple-touch-icon", "/apple-touch-icon.png", "", ""]].forEach(function (x) {
      var l = document.createElement("link"); l.rel = x[0]; l.href = x[1]; if (x[2]) l.type = x[2]; if (x[3]) l.setAttribute("sizes", x[3]); h.appendChild(l);
    });
  }
  var I = {
    hub: '<svg viewBox="0 0 20 20"><path d="M3 3h6v6H3V3zM11 3h6v4h-6V3zM11 9h6v8h-6V9zM3 11h6v6H3v-6z" stroke-linejoin="round"/></svg>',
    sales: '<svg viewBox="0 0 20 20"><path d="M3 16l4-6 3 3 3-5 4 2" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 4v12h14" stroke-linecap="round"/></svg>',
    mkt: '<svg viewBox="0 0 20 20"><path d="M3 8v4h3l6 4V4L6 8H3z" stroke-linejoin="round"/><path d="M15 7a4 4 0 010 6" stroke-linecap="round"/></svg>',
    help: '<svg viewBox="0 0 20 20"><path d="M4 4h5a2 2 0 012 2v10a2 2 0 00-2-2H4V4zM16 4h-5a2 2 0 00-2 2v10a2 2 0 012-2h5V4z" stroke-linejoin="round"/></svg>',
    db: '<svg viewBox="0 0 20 20"><ellipse cx="10" cy="5" rx="6" ry="2.4"/><path d="M4 5v10c0 1.3 2.7 2.4 6 2.4s6-1.1 6-2.4V5M4 10c0 1.3 2.7 2.4 6 2.4s6-1.1 6-2.4"/></svg>',
    gear: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="2.6"/><path d="M10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2M4.7 4.7l1.6 1.6M13.7 13.7l1.6 1.6M4.7 15.3l1.6-1.6M13.7 6.3l1.6-1.6" stroke-linecap="round"/></svg>',
    coin: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7"/><path d="M10 6v8M7.8 8.2c0-.9.9-1.5 2.2-1.5s2.2.6 2.2 1.5c0 1.9-4.4 1.1-4.4 3.1 0 .9.9 1.5 2.2 1.5s2.2-.6 2.2-1.5" stroke-linecap="round"/></svg>',
    tag: '<svg viewBox="0 0 20 20"><path d="M3 4h6l8 8-6 6-8-8z" stroke-linejoin="round"/><circle cx="7" cy="8" r="1.2"/></svg>',
    org: '<svg viewBox="0 0 20 20"><rect x="7.5" y="2.5" width="5" height="4" rx="1"/><rect x="2.5" y="13.5" width="5" height="4" rx="1"/><rect x="12.5" y="13.5" width="5" height="4" rx="1"/><path d="M10 6.5v3.5M5 13.5V10h10v3.5" stroke-linejoin="round"/></svg>',
    users: '<svg viewBox="0 0 20 20"><circle cx="10" cy="7" r="3.2"/><path d="M4 17c.8-3.2 3.2-4.8 6-4.8s5.2 1.6 6 4.8" stroke-linecap="round"/></svg>',
    task: '<svg viewBox="0 0 20 20"><rect x="3.5" y="3.5" width="13" height="13" rx="3"/><path d="M7 10l2.2 2.2L13.5 8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chev: '<svg class="chev" viewBox="0 0 20 20"><path d="M7 8l3 3 3-3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };
  // дерево разделов; href — чистые адреса (Cloudflare Pages убирает .html)
  var TREE = [
    { name: "Общий экран", href: "/", icon: I.hub, sec: "hub" },
    { name: "Задачи", href: "/tasks/", icon: I.task, sec: "tasks" },
    { id: "sales", name: "Отдел продаж", icon: I.sales, href: "/sales/", sec: "sales", children: [
      { name: "Сводка отдела", href: "/sales/", sec: "sales" },
      { name: "Первая линия", href: "/sales/l1/", sec: "sales.l1", children: [
        { name: "Менеджеры", href: "/sales/l1/managers", sec: "sales.l1" },
        { name: "Окна на день", href: "/sales/l1/okno/", sec: "sales.l1" },
        { name: "Проверка связи", href: "/sales/l1/svyaz/", sec: "sales.l1" }
      ] },
      { name: "Вторая линия", href: "/sales/l2/", sec: "sales.l2", children: [
        { name: "Встречи", href: "/sales/l2/meetings", sec: "sales.l2.okk" },
        { name: "Менеджеры", href: "/sales/l2/managers", sec: "sales.l2.okk" },
        { name: "Сверка", href: "/sales/l2/compare", sec: "sales.l2.okk" },
        { name: "Коуч по диагностикам", href: "/sales/l2/coach", sec: "sales.l2.okk" },
        { name: "Подготовка к встрече", href: "/sales/l2/prep/", sec: "sales.l2" },
        { name: "Разбор встречи", href: "/sales/l2/debrief/", sec: "sales.l2" },
        { name: "Пинги", href: "/sales/l2/pings/", sec: "sales.l2" }
      ] }
    ] },
    { id: "mkt", name: "Маркетинг", icon: I.mkt, href: "/marketing/", sec: "marketing", children: [
      { name: "Сводка по источникам", href: "/marketing/", sec: "marketing" },
      { name: "Instagram SMM", href: "/marketing/instagram/", sec: "marketing.instagram", children: [
        { name: "Каналы", href: "/marketing/instagram/channels/", sec: "marketing.instagram" }
      ] },
      { name: "Телеграм-канал", href: "/marketing/telegram/", sec: "marketing.telegram", children: [
        { name: "Боты и база", href: "/marketing/telegram/bots/", sec: "marketing.telegram" },
        { name: "Сценарии", href: "/marketing/telegram/scenarios/", sec: "marketing.telegram" },
        { name: "Материалы и опросы", href: "/marketing/telegram/materials/", sec: "marketing.telegram.materials" },
        { name: "Рассылки", href: "/marketing/telegram/broadcasts/", sec: "marketing.telegram" },
        { name: "Аналитика материалов", href: "/marketing/telegram/analytics/", sec: "marketing.telegram.analytics" },
        { name: "Шаблоны для amo", href: "/marketing/telegram/amo-templates/", sec: "marketing.telegram", admin: true }
      ] },
      { name: "Инфлюенс", href: "/marketing/influence/", sec: "marketing.influence", children: [
        { name: "Менеджеры", href: "/marketing/influence/managers/", sec: "marketing.influence" },
        { name: "Генератор ссылок", href: "/marketing/influence/links/", sec: "marketing.influence" }
      ] },
      { name: "YouTube", href: "/marketing/youtube/", sec: "marketing.youtube", children: [
        { name: "Генератор ссылок", href: "/marketing/youtube/links/", sec: "marketing.youtube" },
        { name: "Сделки и выручка", href: "/marketing/youtube/deals/", sec: "marketing.youtube.deals" }
      ] },
      { name: "Реклама FB", href: "/marketing/fb/", sec: "marketing.fb" },
      { name: "Чат на сайте", href: "/marketing/sitechat/", sec: "marketing.sitechat" },
      { name: "Сайт", href: "/marketing/site/", sec: "marketing.site", children: [
        { name: "Сводка по сайтам", href: "/marketing/site/svodka/", sec: "marketing.site" },
        { name: "Сайт gitelman.team", href: "/marketing/site/main/", sec: "marketing.site" },
        { name: "Журнал", href: "/marketing/site/journal/", sec: "marketing.site" }
      ] }
    ] },
    { id: "hr", name: "HR", icon: I.org, sec: "hr", children: [
      { name: "Структура компании", href: "/hr/structure/", sec: "hr.structure" },
      { name: "Праздники", href: "/hr/events/", sec: "hr.events" },
      { name: "Отпуска", href: "/hr/leave/", sec: "hr.leave" },
      { name: "Для HR", href: "/hr/team/", sec: "hr.team" }
    ] },
    { id: "help", name: "Справка", icon: I.help, children: [
      { name: "Гайд и вопросы", href: "/guide", icon: I.help, sec: "guide" },
      { name: "Воронки amoCRM", href: "/guide/voronki", icon: I.sales, sec: "guide" },
      { name: "Витрина", href: "/status", icon: I.db, sec: "status" }
    ] },
    { id: "settings", name: "Настройки", icon: I.gear, admin: true, children: [
      { name: "Пользователи", href: "/users", icon: I.users, admin: true, sec: "users" },
      { name: "Теги", href: "/tags", icon: I.tag, admin: true, sec: "tags" },
      { name: "Бюджет и расходы", href: "/budget", icon: I.coin, admin: true, sec: "budget" },
      { name: "Дашборд проектов", href: "/settings/dashboard/", icon: I.hub, admin: true, sec: "dashboard" },
      { name: "Журнал проверок АТС", href: "/settings/pbx-log/", icon: I.db, admin: true, sec: "users" },
      { name: "Журнал триггеров amo", href: "/settings/amo-watch/", icon: I.db, admin: true, sec: "users" }
    ] }
  ];

  var css = ".side{width:224px;flex:none;background:var(--card);border-right:1px solid var(--line);display:flex;flex-direction:column;gap:2px;padding:16px 10px 14px;overflow:hidden auto;transition:width .16s ease;position:sticky;top:0;height:100vh}"
    + ":root[data-menu=mini] .side{width:64px}"
    + ".side .brand{display:flex;align-items:center;gap:11px;padding:4px 8px 14px;min-width:0;text-decoration:none;color:inherit}"
    + ".side .mark{width:30px;height:30px;flex:none;display:grid;place-items:center;border-radius:9px;background:var(--gold-soft);color:var(--gold);font-weight:700;font-size:12px}"
    + ".side .brand b{display:block;font-size:13.5px;font-weight:600;white-space:nowrap}.side .brand span{display:block;font-size:11.5px;color:var(--faint);white-space:nowrap}"
    + ".side nav{display:flex;flex-direction:column;gap:2px}"
    + ".side .it{display:flex;align-items:center;gap:11px;padding:8px 10px;border-radius:9px;color:var(--dim);text-decoration:none;font-size:13.5px;white-space:nowrap;cursor:pointer;border:0;background:none;font-family:inherit;width:100%;text-align:left}"
    + ".side .it:hover{background:var(--soft);color:var(--ink)}.side .it.on{background:var(--gold-soft);color:var(--gold);font-weight:600}"
    + ".side .it svg{flex:none;width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.6}"
    + ".side .it .chev{margin-left:auto;width:14px;height:14px;transition:transform .16s}.side .grp[aria-expanded=false] .chev{transform:rotate(-90deg)}"
    + ".side .grp{font-weight:600;color:var(--ink)}.side .grp.cur{color:var(--gold)}"
    + ".side nav .row[hidden],.side nav a[hidden],.side nav button[hidden]{display:none!important}"
    + ".side .sub{display:flex;flex-direction:column;gap:1px}.side .sub[hidden]{display:none}"
    + ".side .l1{padding-left:26px;font-size:13px}.side .l2{padding-left:44px;font-size:12.5px}.side .it.l1 span,.side .it.l2 span{white-space:normal;line-height:1.25;min-width:0}"
    + ".side .row{display:flex;align-items:center}.side .row a{flex:1;min-width:0}.side .tg{flex:none;width:30px;height:30px;border:0;background:none;color:var(--faint);cursor:pointer;display:grid;place-items:center;border-radius:8px}.side .tg:hover{background:var(--soft);color:var(--ink)}"
    + ".side .tg svg{width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.6;transition:transform .16s}.side .tg[aria-expanded=false] svg{transform:rotate(-90deg)}"
    + ".side .l1 i,.side .l2 i{width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.5;flex:none;margin:0 5px}"
    + ".side .grow{flex:1}.side .nav-pend{margin-left:auto;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--bad);color:#fff;font-size:11px;font-weight:600;display:inline-grid;place-items:center;font-style:normal}.side .nav-pend+.chev{margin-left:6px}"
    + ".side .collapse{display:flex;align-items:center;gap:11px;padding:10px;border-radius:9px;background:none;border:0;color:var(--faint);font-family:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap;width:100%;text-align:left}"
    + ".side .collapse svg{flex:none;width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.6;transition:transform .16s}:root[data-menu=mini] .side .collapse svg{transform:rotate(180deg)}"
    + ":root[data-menu=mini] .side .brand b,:root[data-menu=mini] .side .brand span,:root[data-menu=mini] .side .it span,:root[data-menu=mini] .side .chev,:root[data-menu=mini] .side .sub,:root[data-menu=mini] .side .collapse span{display:none}"
    + ":root[data-menu=mini] .side .it{justify-content:center;padding:11px 0}"
    + "@media (max-width:760px){.side{position:fixed;left:0;top:0;bottom:0;width:272px;height:100vh;z-index:60;transform:translateX(-100%);transition:none;box-shadow:none}:root[data-nav-anim] .side{transition:transform .18s ease}"
    + ":root[data-nav=open] .side{transform:none;box-shadow:0 12px 40px rgba(0,0,0,.35)}.side .collapse{display:none}"
    + ".nav-burger{position:fixed;left:10px;top:10px;z-index:59;width:40px;height:40px;border-radius:11px;border:1px solid var(--line-2);background:var(--card);color:var(--ink);display:grid;place-items:center;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.08)}"
    + ".nav-burger svg{width:20px;height:20px;stroke:currentColor;fill:none;stroke-width:1.8}.nav-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:58;display:none}:root[data-nav=open] .nav-backdrop{display:block}"
    + "header{padding-left:62px}.pane header .crumbs{padding-left:0}"
    + ".side nav .grp,.side nav .it{display:flex!important;justify-content:flex-start!important;padding:9px 10px!important}.side nav .it.l1{padding-left:26px!important}.side nav .it.l2{padding-left:44px!important}.side .tg{display:grid!important}.side nav .it span,.side .it span,.side .txt{display:inline!important}.side .brand .txt,.side .brand b,.side .brand span{display:block!important}.side .chev{display:inline-block!important}.side .sub{display:flex!important}.side .sub[hidden],.side [data-admin][hidden],.side a[hidden],.side button[hidden]{display:none!important}}"
    + "@media (min-width:761px){.nav-burger,.nav-backdrop{display:none}}"
    + ".acct{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dim);margin-left:8px;white-space:nowrap}.acct b{color:var(--ink);font-weight:600}.acct a{color:var(--gold);text-decoration:none;padding:4px 9px;border-radius:7px;background:var(--gold-soft);font-weight:600}"
    + "@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;scrollbar-color:rgba(140,140,140,.35) transparent}*:hover{scrollbar-color:rgba(140,140,140,.55) transparent}}"
    + "::-webkit-scrollbar{width:8px;height:8px;background:transparent}::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}::-webkit-scrollbar-button{display:none;width:0;height:0}"
    + "::-webkit-scrollbar-thumb{background:rgba(140,140,140,.35);border-radius:8px;border:2px solid transparent;background-clip:padding-box}::-webkit-scrollbar-thumb:hover{background-color:rgba(140,140,140,.6)}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function norm(p) { p = p.replace(/\.html$/, "").replace(/\/index$/, "/"); if (p === "/index") p = "/"; return p; }
  var here = norm(location.pathname);
  function isHere(href) { return href && norm(href) === here; }
  function contains(node) { if (isHere(node.href)) return true; return (node.children || []).some(contains); }

  var KEY = "shtab-nav";
  function stored() { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) { return {}; } }
  function store(o) { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) {} }

  function item(node, level) {
    var cls = "it" + (level === 1 ? " l1" : level === 2 ? " l2" : "") + (isHere(node.href) ? " on" : "");
    var ic = level ? "<i></i>" : (node.icon || "");
    var h = '<a class="' + cls + '" href="' + esc(node.href) + '"' + (node.admin ? ' data-admin hidden' : '') + (node.sec ? ' data-sec="' + node.sec + '"' : '') + '>' + ic + '<span>' + esc(node.name) + '</span></a>';
    if (node.children) {
      var open = contains(node) || stored()["n:" + node.href] === true;
      h = '<div class="row">' + h + '<button type="button" class="tg" data-tg="' + esc(node.href) + '" aria-expanded="' + open + '" aria-label="Подразделы">' + I.chev + '</button></div>'
        + '<div class="sub" data-nsub="' + esc(node.href) + '"' + (open ? "" : " hidden") + '>' + node.children.map(function (c) { return item(c, level + 1); }).join("") + '</div>';
    }
    return h;
  }
  function group(node) {
    // аккордеон: раскрыт текущий отдел или тот, что открыли руками
    var open = contains(node) || stored()[node.id] === true;
    var h = '<button type="button" class="it grp' + (contains(node) ? " cur" : "") + '" data-grp="' + node.id + '"' + (node.sec ? ' data-sec="' + node.sec + '"' : '') + ' aria-expanded="' + open + '">' + (node.icon || "") + '<span>' + esc(node.name) + '</span>' + I.chev + '</button>';
    h += '<div class="sub" data-sub="' + node.id + '"' + (open ? "" : " hidden") + '>' + node.children.map(function (c) { return item(c, 1); }).join("") + '</div>';
    return node.admin ? '<div data-admin hidden>' + h + '</div>' : h;
  }

  var side = document.getElementById("side");
  if (side) {
    side.innerHTML = '<a class="brand" href="/"><div class="mark">12</div><div><b>Штаб</b><span>центр компании</span></div></a><nav>'
      + TREE.map(function (n) { return n.children && n.id ? group(n) : item(n, 0); }).join("")
      + '</nav><div class="grow"></div><button type="button" class="collapse" id="menu-toggle"><svg viewBox="0 0 20 20"><path d="M12 5l-5 5 5 5" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Свернуть меню</span></button>';
    side.addEventListener("click", function (e) {
      var tg = e.target.closest("button[data-tg]");
      if (tg) {
        var ns = side.querySelector('[data-nsub="' + tg.getAttribute("data-tg") + '"]'), o = tg.getAttribute("aria-expanded") !== "true";
        tg.setAttribute("aria-expanded", o); if (ns) ns.hidden = !o;
        var st = stored(); st["n:" + tg.getAttribute("data-tg")] = o; store(st);
        return;
      }
      var g = e.target.closest("button[data-grp]");
      if (g) {
        var id = g.getAttribute("data-grp"), sub = side.querySelector('[data-sub="' + id + '"]');
        var open = g.getAttribute("aria-expanded") !== "true";
        g.setAttribute("aria-expanded", open); sub.hidden = !open;
        var s = stored(); s[id] = open; store(s);
        if (document.documentElement.getAttribute("data-menu") === "mini") { document.documentElement.setAttribute("data-menu", "full"); try { localStorage.setItem("okk-menu", "full"); } catch (x) {} }
      }
    });
  }
  // мобильный экран: кнопка-бургер и выезжающее меню; узкий режим (mini) на телефоне не используется
  var mobile = window.matchMedia("(max-width:760px)");
  if (side) {
    var burger = document.createElement("button"); burger.type = "button"; burger.className = "nav-burger"; burger.setAttribute("aria-label", "Меню");
    burger.innerHTML = '<svg viewBox="0 0 20 20"><path d="M3 5h14M3 10h14M3 15h14" stroke-linecap="round"/></svg>';
    var back = document.createElement("div"); back.className = "nav-backdrop";
    document.body.appendChild(burger); document.body.appendChild(back);
    var setOpen = function (o) { if (o) document.documentElement.setAttribute("data-nav", "open"); else document.documentElement.removeAttribute("data-nav"); };
    burger.addEventListener("click", function () { document.documentElement.setAttribute("data-nav-anim", "1"); setOpen(document.documentElement.getAttribute("data-nav") !== "open"); });
    back.addEventListener("click", function () { setOpen(false); });
    // тап по ссылке: панель не сворачиваем — страница сменится сама, без анимации закрытия
  }
  // свёрнутое меню — общий ключ с прежними страницами
  (function () { var m = null; try { m = localStorage.getItem("okk-menu"); } catch (e) {} document.documentElement.setAttribute("data-menu", mobile.matches ? "full" : (m || "full"));
    mobile.addEventListener && mobile.addEventListener("change", function (ev) { if (ev.matches) document.documentElement.setAttribute("data-menu", "full"); });
    var b = document.getElementById("menu-toggle"); if (b) b.addEventListener("click", function () { var n = document.documentElement.getAttribute("data-menu") === "mini" ? "full" : "mini"; try { localStorage.setItem("okk-menu", n); } catch (e) {} document.documentElement.setAttribute("data-menu", n); }); })();

  // кто вошёл: пункты для админа и виджет в шапке
  fetch("/api/me", { credentials: "same-origin" }).then(function (r) { return r.json(); }).then(function (m) {
    var u = m && m.ok && m.user;
    if (u && u.role === "admin") document.querySelectorAll("[data-admin]").forEach(function (a) { a.hidden = false; });
    // заявки на доступ: бейдж у пункта «Пользователи» и у группы «Настройки», чтобы не пропустить, если бот молчит
    if (u && u.role === "admin" && m.pending > 0) {
      var badge = '<b class="nav-pend" title="заявки на доступ ждут подтверждения">' + m.pending + '</b>';
      side.querySelectorAll('a[href="/users"]').forEach(function (a) { a.insertAdjacentHTML("beforeend", badge); });
      var g = side.querySelector('button[data-grp="settings"] .chev'); if (g) g.insertAdjacentHTML("beforebegin", badge);
    }
    // закрытые разделы убираем из меню (уровень 0); группа без единого открытого пункта тоже прячется
    var P = (u && u.perms) || {};
    document.querySelectorAll("[data-sec]").forEach(function (el) { var s = el.getAttribute("data-sec"); if (P[s] === 0) el.hidden = true; });
    // Подраздел может быть открыт отдельно. Родительская ссылка тогда ведёт
    // к первому разрешённому пункту, а стрелка раскрывает список как обычно.
    if (side) side.querySelectorAll("[data-nsub]").forEach(function (sub) {
      var row = sub.previousElementSibling;
      var parent = row.querySelector("a");
      var first = sub.querySelector("a:not([hidden])");
      if (!first) {
        row.querySelector("button").hidden = true;
        if (parent.hidden) row.hidden = true;
        sub.hidden = true;
      } else if (parent.hidden) {
        parent.href = first.href;
        parent.hidden = false;
      }
    });
    if (side) side.querySelectorAll("button[data-grp]").forEach(function (g) {
      var sub = side.querySelector('[data-sub="' + g.getAttribute("data-grp") + '"]');
      if (!sub) return;
      g.hidden = !sub.querySelector("a:not([hidden])");
      if (g.hidden) sub.hidden = true;
    });
    var h = document.querySelector("header"); if (!h || document.querySelector(".acct")) return;
    var R = { admin: "администратор", head: "руководитель", member: "сотрудник", viewer: "Только просмотр" };
    var d = document.createElement("div"); d.className = "acct";
    d.innerHTML = (u && u.personal) ? "<span><b>" + esc(u.name || u.login) + "</b> · " + esc(R[u.role] || u.role) + "</span><a href=\"/__logout\">Выйти</a>"
      : "<span>общий вход</span><a href=\"/__logout\">Войти под своим именем</a>";
    h.appendChild(d);
    // свои уведомления в Telegram: клик по имени открывает галочки (PATCH /api/me)
    var T = (m && m.topics) || {};
    if (!(u && u.personal) || u.role === "viewer" || !Object.keys(T).length) return;
    var nm = d.querySelector("span"); nm.style.cursor = "pointer"; nm.title = "Мои уведомления в Telegram";
    nm.insertAdjacentHTML("beforeend", " 🔔");
    var pop = document.createElement("div"); pop.hidden = true; d.style.position = "relative";
    pop.style.cssText = "position:absolute;right:0;top:calc(100% + 6px);z-index:70;min-width:250px;padding:12px;border-radius:11px;border:1px solid var(--line-2);background:var(--card);box-shadow:0 8px 28px rgba(0,0,0,.18);white-space:normal;font-size:12.5px;color:var(--ink)";
    var on = "," + (u.notify || "") + ",";
    pop.innerHTML = "<b>Уведомления в Telegram</b>" + Object.keys(T).map(function (k) {
      return '<label style="display:flex;gap:8px;align-items:center;margin-top:8px;cursor:pointer"><input type="checkbox" data-mynotify="' + esc(k) + '"' + (on.indexOf("," + k + ",") >= 0 ? " checked" : "") + (u.tg ? "" : " disabled") + "> " + esc(T[k]) + "</label>";
    }).join("") + '<div data-mymsg style="margin-top:8px;color:var(--dim)">' + (u.tg ? "" : "Сначала войдите в Штаб через кнопку Telegram, тогда бот сможет писать вам.") + "</div>";
    d.appendChild(pop);
    nm.addEventListener("click", function () { pop.hidden = !pop.hidden; });
    document.addEventListener("click", function (e) { if (!pop.hidden && !d.contains(e.target)) pop.hidden = true; });
    pop.addEventListener("change", function () {
      var list = [].filter.call(pop.querySelectorAll("[data-mynotify]"), function (c) { return c.checked; }).map(function (c) { return c.getAttribute("data-mynotify"); });
      var msg = pop.querySelector("[data-mymsg]"); msg.style.color = "var(--dim)"; msg.textContent = "сохраняю…";
      fetch("/api/me", { method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ notify: list }) })
        .then(function (r) { return r.json(); }).then(function (x) { msg.style.color = x.ok ? "var(--dim)" : "var(--bad)"; msg.textContent = x.ok ? "сохранено" : (x.error || "не сохранилось"); })
        .catch(function () { msg.style.color = "var(--bad)"; msg.textContent = "не сохранилось: нет связи"; });
    });
  }).catch(function () {});
})();

// Предупреждение о неполной загрузке рядом с показателями, без раскрытия закрытых источников.
(function(){
  var path=location.pathname, ids=path==="/" || path==="/shtab" ? ["deals","participants","plans"] :
    path.startsWith("/sales/l1") ? ["deals","activity"] : path.startsWith("/sales/l2") ? ["deals","participants"] :
    path.startsWith("/marketing/site/") ? ["deals","metrika","ads","articles","gsc","webmaster"] :
    path.startsWith("/marketing/") ? ["deals"] : [];
  var host=document.querySelector("main");if(!ids.length || !host)return;
  fetch("/api/source-status",{credentials:"same-origin"}).then(function(r){if(!r.ok)throw Error();return r.json();}).then(function(data){
    var problems=(data.sources||[]).filter(function(s){return ids.includes(s.source) && (s.stale || s.state==="failed" || s.state==="partial");});
    if(!problems.length)return;
    var note=document.createElement("p");note.className="note";note.setAttribute("role","status");
    note.textContent=problems.map(function(s){return s.name+" — данные неполны. Последняя подтверждённая дата: "+(s.last_period || "нет данных")+".";}).join(" ");
    host.prepend(note);
  }).catch(function(){/* основная страница остаётся доступной */});
})();
