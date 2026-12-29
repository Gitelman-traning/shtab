// Генератор ссылок для блогеров (раздел Маркетинг → Инфлюенс → Генератор ссылок).
// Переехал сюда 05.10.2026 с chat.gitelman.team/go/ (проект amo-chat).
//
// Заказчик (Мари, Настя, Маша) заполняет одну заявку на блогера:
//   WhatsApp    — один тег на оба языка, отдельная фраза на каждый (wa и wa-en).
//                 Для сторис считаем длину полной ссылки после кодирования. Лимит 245 знаков.
//   TG-бот      — t.me/<бот>?start=git_influence_<имя латиницей><ДДММ>; бот на выбор (BOTS), по умолчанию запасной
//                 (метка для Salebot только латиницей). Выдаётся сразу. Обязательный выбор
//                 «кружок Паши в боте»: нужен → заявка ждёт, пока администратор добавит его в Salebot.
//   TG-входящее — ссылка Telegram Business с готовой фразой. Создать её может только
//                 администратор руками + блок в триггерах amo, поэтому это заявка:
//                 фраза проверяется по реестру (не совпадает и не вложена в другую),
//                 статус «ждёт: ссылку TG», администратор вставляет ссылку на странице.
// Заказчик определяется по входу в Штаб. Заявки с ожиданием уходят в Telegram
// (tgSend, чат GO_TG_CHAT_ID или TG_ADMIN_CHAT); когда ссылку выдали — сообщение
// уходит и самому заказчику, если его аккаунт Штаба привязан к Telegram.
//
// Реестр — Google Таблица «Ссылки для блогеров (WhatsApp)», лист «Заявки» (создаётся сам).
// Пишет сервис-аккаунт из GOOGLE_SERVICE_ACCOUNT_JSON (тот же, что у сборки Штаба;
// JSON или base64). Дополнительно читает «Реестр фраз входящих сообщений» из таблицы
// «Ссылки на все чаты Вотсап», если сервис-аккаунту дали доступ.
//
//   GET  /api/influence-links                      — настройки формы, заявки, кто я
//   POST /api/influence-links {action:"save", …}   — новая заявка (любой, кто видит раздел, кроме общего входа)
//   POST /api/influence-links {action:"check", phrase} — свободна ли фраза
//   POST /api/influence-links {action:"issue", row, link} | {action:"circle", row} — только администратор

import { json, bad, canRead, isAdmin, canView, audit, tgSend } from "./_lib.js";
import { crmPending, crmReady, markSync, syncInfluence } from "./_influence-crmika.js";

const SECTION = "marketing.influence";
const SHEET_ID = "1VqMEdiV7NroUIKNCRY3mnGuuTASzY7hbvgdOO86hghw";
const PHRASES_SHEET_ID = "1WmDh6tu0tSKipmylQlgamgjzNkYqAsKf5xewvf0gicw";
const PHRASES_TAB = "Реестер фраз входящих сообщений"; // так называется лист (с опечаткой)
const TAB = "Заявки";
const LIMIT = 245;
// Боты для ссылок. По умолчанию — запасной бот (наш, tg-reserve-bot): у Salebot
// с 14.10.2026 сломана связь с amo, сделки не создаются. Имя блогера генератор
// сам передаёт запасному боту (приветствие «{Имя} участник тренинга»).
const BOTS = [
  { key: "Pavel_Gitelman_Traning2_bot", title: "Запасной бот (работает, сделки в amo)", reserve: true },
  { key: "gitelmanteam_bot", title: "Salebot — gitelmanteam_bot (сделки сейчас НЕ создаются)" },
];
const BOT = BOTS[0].key;
const RESERVE_BOT_URL = "https://tg-reserve-bot.gitelmanteam.workers.dev";
const BOT_PREFIX = "git_influence_";
const PHONES = [{ value: "77010439135", label: "+7 701 043-91-35 — основной WhatsApp" }];
// Рабочие таблицы Никиты, которые генератор заполняет сам:
//   «Ссылки на все чаты Вотсап» → «Реестер фраз…»: A «=», B текст/фраза, C «интеграции», D тег, E номер, F ссылка WA;
//                                → «Лист1»: следующая строка после последней заполненной в F — тег (WA, TG-входящее)
//                                  или метка бота без префикса (TG-бот); для TG-входящего в той же строке C — ссылка;
//   «Интеграции» → «справочник»: колонка A сама тянет Лист1!F через IMPORTRANGE со сдвигом, в B ставим заказчика.
const WORK_SHEET_ID = PHRASES_SHEET_ID;
const LIST1 = "Лист1";
const DIR_SHEET_ID = "1iiYPyXb_xVDbE-ixMq1JBq9YlAqMLlXSt38euH2ePZI";
const DIR_TAB = "справочник";
let WS = WORK_SHEET_ID, DS = DIR_SHEET_ID;   // GO_WORK_SHEET_ID / GO_DIR_SHEET_ID — копии таблиц для проверки
function useSheets(env) { WS = env.GO_WORK_SHEET_ID || WORK_SHEET_ID; DS = env.GO_DIR_SHEET_ID || DIR_SHEET_ID; if (WS !== useSheets.last) { dirOffset = 0; phrasesCache.at = 0; useSheets.last = WS; } }
const CUSTOMERS = ["Маша Кишко", "Настя Богоявленская"]; // запасной список; основной — «справочник»!D2:D (выпадающий список в B)
const PLATFORMS = ["сторис Instagram", "пост Instagram", "Telegram-канал", "YouTube", "TikTok", "кружок / нативка", "другое"];
const WA_TEMPLATES = ["Я от {имя}, тренинг Команда", "Я от {имя}, детали тренинга Команда", "Привет! Я от {имя}, тренинг Команда"];
const WA_EN_TEMPLATE = 'Hi, I’m writing on the recommendation of {имя} regarding the "Team" training.';
const WA_EN_NAME = /^\p{Script=Latin}[\p{Script=Latin}\p{M} .’'–-]{0,59}$/u;
const TGIN_TEMPLATES = [
  "Здравствуйте 👋🏻 Я от {имя}, меня заинтересовал тренинг «Команда», поделитесь деталями",
  "Здравствуйте 👋🏻 Я от {имя}, хочу узнать детали тренинга «Команда» в Стамбуле",
  "Привет! Я от {имя}, расскажите про тренинг Команда",
];

// Порядок колонок менять нельзя — строки читаются по индексам. Новые — только в конец.
const HEADER = ["Дата", "Тег", "Заказчик", "Блогер и площадка", "Типы", "WA текст", "WA ссылка", "WA длина",
  "TG-бот ссылка", "TG-входящее фраза", "TG-входящее ссылка", "Статус", "Выдал", "Примечание", "Кружок", "Логин заказчика", "Рабочие таблицы", "amoCRM"];
const C = Object.fromEntries(HEADER.map((h, i) => [h, i]));
const LAST = String.fromCharCode(64 + HEADER.length);

// ---------- правила ----------
const TAG_RE = /^(0[1-9]|[12]\d|3[01])\.(0[1-9]|1[0-2])_[^\s]{2,60}$/u;
// «1.10_Анатолий_Пистол», «Ильнара_1.10», «16.09 Мухаммад» → «01.10_Анатолий_Пистол»
export function normalizeTag(raw) {
  const s = String(raw || "").trim().replace(/\s+/g, " ").replace(/\s*_\s*/g, "_").replace(/\s/g, "_").replace(/_+/g, "_");
  let m = s.match(/^(\d{1,2})[.,](\d{1,2})(?:[.,]\d{2,4})?_(.+)$/u);
  if (!m) { const m2 = s.match(/^(.+?)_(\d{1,2})[.,](\d{1,2})(?:[.,]\d{2,4})?$/u); if (m2) m = [null, m2[2], m2[3], m2[1]]; }
  if (!m) return "";
  const tag = `${m[1].padStart(2, "0")}.${m[2].padStart(2, "0")}_${m[3].replace(/^_+|_+$/g, "")}`;
  return TAG_RE.test(tag) ? tag : "";
}
const TRANSLIT = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya" };
export function botSlug(tag) {
  const m = tag.match(/^(\d{2})\.(\d{2})_(.+)$/u);
  if (!m) return "";
  // Фамилия (последнее слово тега), как Никита ставил метки руками: Golubev0110, Bakhtiyarych0110.
  const first = m[3].split("_").pop().toLowerCase();
  const lat = [...first].map((ch) => TRANSLIT[ch] !== undefined ? TRANSLIT[ch] : ch).join("").replace(/[^a-z0-9]/g, "");
  return lat ? `${lat}${m[1]}${m[2]}` : "";
}
const botLink = (slug, key = BOT) => `https://t.me/${key}?start=${BOT_PREFIX}${slug}`;
const waLink = (phone, text) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
const normPhrase = (s) => String(s || "").toLowerCase().replace(/[«»"'“”]/g, "").replace(/\s+/g, " ").trim();
const fmtMsk = (d) => new Date(d).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

// ---------- сервис-аккаунт Google (JWT RS256 на WebCrypto) ----------
function serviceAccount(env) {
  let raw = String(env.GOOGLE_SERVICE_ACCOUNT_JSON || "").trim();
  if (!raw) return { sa: null, error: "нет GOOGLE_SERVICE_ACCOUNT_JSON" };
  try {
    if (!raw.startsWith("{")) raw = new TextDecoder().decode(Uint8Array.from(atob(raw.replace(/\s+/g, "")), (c) => c.charCodeAt(0)));
    const sa = JSON.parse(raw);
    if (!sa.client_email || !sa.private_key) throw new Error("нет client_email/private_key");
    return { sa, error: "" };
  } catch (e) { return { sa: null, error: "GOOGLE_SERVICE_ACCOUNT_JSON не разобрать: " + e.message }; }
}
const te = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function pemToDer(pem) {
  const bin = atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
let tokenCache = { value: "", exp: 0, email: "" };
async function accessToken(sa) {
  if (tokenCache.value && tokenCache.email === sa.client_email && Date.now() < tokenCache.exp - 60000) return tokenCache.value;
  const now = Math.floor(Date.now() / 1000);
  const unsigned = b64url(te.encode(JSON.stringify({ alg: "RS256", typ: "JWT" }))) + "." + b64url(te.encode(JSON.stringify({
    iss: sa.client_email, scope: "https://www.googleapis.com/auth/spreadsheets", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })));
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(sa.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = b64url(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, te.encode(unsigned)));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: unsigned + "." + sig }) });
  const t = await r.json().catch(() => ({}));
  if (!t.access_token) throw new Error("Google не выдал токен: " + (t.error_description || t.error || r.status));
  tokenCache = { value: t.access_token, exp: Date.now() + (t.expires_in || 3600) * 1000, email: sa.client_email };
  return tokenCache.value;
}
async function sheets(sa, id, method, pathAndQuery, body) {
  const token = await accessToken(sa);
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}${pathAndQuery}`, { method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google Sheets ${r.status}: ${(d.error && d.error.message) || "ошибка"}`);
  return d;
}
const q = (s) => encodeURIComponent(`'${s.replace(/'/g, "''")}'`);

let tabReady = false;
async function ensureTab(sa) {
  if (tabReady) return;
  const meta = await sheets(sa, SHEET_ID, "GET", "?fields=sheets.properties(sheetId,title)");
  const has = (meta.sheets || []).find((s) => s.properties.title === TAB);
  if (!has) {
    const r = await sheets(sa, SHEET_ID, "POST", ":batchUpdate", { requests: [{ addSheet: { properties: { title: TAB, gridProperties: { frozenRowCount: 1 } } } }] });
    const sid = r.replies[0].addSheet.properties.sheetId;
    await sheets(sa, SHEET_ID, "PUT", `/values/${q(TAB)}!A1:${LAST}1?valueInputOption=RAW`, { values: [HEADER] });
    await sheets(sa, SHEET_ID, "POST", ":batchUpdate", { requests: [{ repeatCell: { range: { sheetId: sid, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: "userEnteredFormat.textFormat.bold" } }] });
  } else {
    const d = await sheets(sa, SHEET_ID, "GET", `/values/${q(TAB)}!A1:${LAST}1`);
    const cur = (d.values && d.values[0]) || [];
    if (HEADER.some((h, i) => cur[i] !== h)) await sheets(sa, SHEET_ID, "PUT", `/values/${q(TAB)}!A1:${LAST}1?valueInputOption=RAW`, { values: [HEADER] });
  }
  tabReady = true;
}
async function readRows(sa) {
  await ensureTab(sa);
  const d = await sheets(sa, SHEET_ID, "GET", `/values/${q(TAB)}!A2:${LAST}?majorDimension=ROWS`);
  return (d.values || []).map((r, i) => ({ row: i + 2, v: Object.assign(Array(HEADER.length).fill(""), r) })).filter((x) => x.v.some((c) => String(c).trim()));
}
function view(x) {
  const g = (h) => x.v[C[h]] || "";
  return { row: x.row, date: g("Дата"), tag: g("Тег"), by: g("Заказчик"), who: g("Блогер и площадка"), types: g("Типы"), waText: g("WA текст"), wa: g("WA ссылка"),
    waLen: g("WA длина"), bot: g("TG-бот ссылка"), phrase: g("TG-входящее фраза"), tgin: g("TG-входящее ссылка"), status: g("Статус"), issued: g("Выдал"),
    circle: g("Кружок"), login: g("Логин заказчика"), tables: g("Рабочие таблицы"), amo: g("amoCRM") };
}
async function updateCells(sa, row, patch) {
  const data = Object.entries(patch).map(([h, val]) => ({ range: `${TAB}!${String.fromCharCode(65 + C[h])}${row}`, values: [[val]] }));
  await sheets(sa, SHEET_ID, "POST", "/values:batchUpdate", { valueInputOption: "RAW", data });
}
let phrasesCache = { at: 0, list: [], error: "" };
async function externalPhrases(sa) {
  if (Date.now() - phrasesCache.at < 120000) return phrasesCache;
  try {
    const d = await sheets(sa, WS, "GET", `/values/${q(PHRASES_TAB)}!A2:D?majorDimension=ROWS`);
    phrasesCache = { at: Date.now(), list: (d.values || []).filter((r) => r[1]).map((r) => ({ phrase: r[1], source: r[2] || "", tag: r[3] || "" })), error: "" };
  } catch (e) { phrasesCache = { at: Date.now(), list: phrasesCache.list, error: String(e.message || e) }; }
  return phrasesCache;
}
async function phraseConflict(sa, phrase, rows) {
  const p = normPhrase(phrase);
  if (!p) return "";
  const own = rows.map(view).flatMap(r => [r.phrase, r.waText].filter(Boolean).map(phrase => ({ phrase, tag: r.tag, source: "заявки" })));
  for (const e of [...own, ...(await externalPhrases(sa)).list]) {
    const n = normPhrase(e.phrase);
    if (!n) continue;
    if (n === p) return `такая фраза уже есть (${e.tag || e.source})`;
    if (n.includes(p) || p.includes(n)) return `пересекается с фразой «${e.phrase}» (${e.tag || e.source}) — триггер «содержит» их не различит`;
  }
  return "";
}

// ---------- рабочие таблицы Никиты ----------
let dirOffset = 0;   // строка Лист1 − строка справочника (из формулы IMPORTRANGE в колонке A)
async function directoryOffset(sa) {
  if (dirOffset) return dirOffset;
  const d = await sheets(sa, DS, "GET", `/values/${q(DIR_TAB)}!A1:A400?valueRenderOption=FORMULA`);
  const rows = d.values || [];
  for (let i = 0; i < rows.length; i++) {
    const m = /IMPORTRANGE\([^)]*Лист1!\s*F(\d+)\s*:\s*F/i.exec(String(rows[i][0] || ""));
    if (m) { dirOffset = Number(m[1]) - (i + 1); return dirOffset; }
  }
  throw new Error("в «справочнике» не нашлась формула IMPORTRANGE на Лист1!F");
}
async function appendPhrase(sa, phrase, tag, phone, link) {
  const r = await sheets(sa, WS, "POST", `/values/${q(PHRASES_TAB)}!A1:F1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    { values: [["=", phrase, "интеграции", tag, phone || "", link || ""]] });
  const m = /!A(\d+)/.exec((r.updates && r.updates.updatedRange) || "");
  return m ? "фразы!A" + m[1] : "";
}
// Следующая строка после последней заполненной в F: F — тег/метка, C — ссылка (для TG-входящего); в справочнике — заказчик.
async function appendList1(sa, value, customer, linkC) {
  const d = await sheets(sa, WS, "GET", `/values/${q(LIST1)}!F1:F`);
  const row = (d.values || []).length + 1;
  const data = [{ range: `${LIST1}!F${row}`, values: [[value]] }];
  if (linkC) data.push({ range: `${LIST1}!C${row}`, values: [[linkC]] });
  await sheets(sa, WS, "POST", "/values:batchUpdate", { valueInputOption: "RAW", data });
  const dirRow = row - (await directoryOffset(sa));
  await sheets(sa, DS, "PUT", `/values/${q(DIR_TAB)}!B${dirRow}?valueInputOption=RAW`, { values: [[customer]] });
  return `Лист1!F${row}, справочник!B${dirRow}`;
}
// Заказчики — тот же список, что в выпадающем списке «справочника» (диапазон D2:D). Нет доступа — запасной список.
let customersCache = { at: 0, list: [] };
async function customers(sa) {
  if (Date.now() - customersCache.at < 300000 && customersCache.list.length) return customersCache.list;
  try {
    const d = await sheets(sa, DS, "GET", `/values/${q(DIR_TAB)}!D2:D`);
    const list = [...new Set((d.values || []).map((r) => String(r[0] || "").trim()).filter(Boolean))];
    if (list.length) customersCache = { at: Date.now(), list };
  } catch (e) { /* запасной список ниже */ }
  return customersCache.list.length ? customersCache.list : CUSTOMERS;
}
// Ошибка записи в рабочие таблицы не отменяет заявку: пишем причину в реестр и сообщаем администратору.
async function workTables(env, sa, steps) {
  const done = [], failed = [];
  for (const [name, fn] of steps) {
    try { const r = await fn(); done.push(r ? name + " (" + r + ")" : name); }
    catch (e) { failed.push(name + ": " + (e.message || e)); }
  }
  return { done, failed };
}

// ---------- уведомления ----------
// Канал «Ссылка Инфлюенсе», пишет бот авторизации Штаба (TG_BOT_TOKEN). GO_TG_CHAT_ID — переопределить.
const NOTIFY_CHAT = "-1004463070368";
const adminChat = (env) => env.GO_TG_CHAT_ID || NOTIFY_CHAT;
async function tgOfLogin(env, login) {
  if (!login) return null;
  const r = await env.DB.prepare("SELECT tg_id FROM users WHERE login = ?").bind(login).first();
  return r && r.tg_id ? r.tg_id : null;
}

// ---------- управление заявкой в канале: заведено в amo / пропустить / восстановить / удалить ----------
// Кнопки — callback «ia:<действие>:<строка реестра>:<8 hex sha256(тег|типы)>», старые «ia:<строка>:<хеш>» = «заведено».
// Действия: d — заведено в amo, s — пропустить, r — восстановить (снова «ждёт заведения»),
//           x — удалить? (спросить), xy — удалить точно, xn — отмена удаления.
// Нажатия приходят в вебхук бота Штаба /api/tgtask → handleAmoButton; отмечать может любой admin Штаба по tg_id.
const AMO_WAIT = "ждёт заведения";
async function amoHash(tag, types) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tag + "|" + types));
  return [...new Uint8Array(d)].slice(0, 4).map((x) => x.toString(16).padStart(2, "0")).join("");
}
async function tgCall(env, method, payload) {
  if (!env.TG_BOT_TOKEN) return null;
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    return await r.json();
  } catch (e) { return null; }
}
const tgButtons = (env, chat, text, keyboard) => chat ? tgCall(env, "sendMessage", { chat_id: chat, text, disable_web_page_preview: true, reply_markup: { inline_keyboard: keyboard } }) : null;
function amoKeyboard(state, row, hash) {
  const cb = (act) => "ia:" + act + ":" + row + ":" + hash;
  if (state === "wait") return [[{ text: "✅ Заведено в amo", callback_data: cb("d") }], [{ text: "⏭ Пропустить", callback_data: cb("s") }, { text: "🗑 Удалить", callback_data: cb("x") }]];
  if (state === "skip") return [[{ text: "↩ Восстановить", callback_data: cb("r") }, { text: "🗑 Удалить", callback_data: cb("x") }]];
  if (state === "done") return [[{ text: "↩ Восстановить", callback_data: cb("r") }]];
  if (state === "ask") return [[{ text: "Да, удалить заявку", callback_data: cb("xy") }, { text: "Отмена", callback_data: cb("xn") }]];
  return [];
}
const amoState = (amo) => !amo || amo === AMO_WAIT ? "wait" : /^пропущено/.test(amo) ? "skip" : /^заведено/.test(amo) ? "done" : "wait";
// Строку ищем по номеру и сверяем хеш; строки могли сдвинуться (удаление) — тогда ищем по хешу.
async function findRequest(sa, row, hash) {
  const rows = await readRows(sa);
  let x = rows.find((r) => r.row === row);
  if (x && hash && (await amoHash(view(x).tag, view(x).types)) !== hash) x = null;
  if (!x && hash) { for (const r of rows) if ((await amoHash(view(r).tag, view(r).types)) === hash) { x = r; break; } }
  return x;
}
// У двух языков разные фразы, но одна строка тега и заказчика. В старой
// комбинированной заявке может также быть отдельная строка для TG-бота.
function waDirectoryRef(r) {
  return r.wa && /Лист1 и справочник \((Лист1!F\d+, справочник!B\d+)\)/.exec(r.tables)?.[1];
}
// Удаление заявки: очищаем то, что она записала в рабочие таблицы (ячейки, не строки — иначе сдвинется
// связка Лист1!F ↔ справочник через IMPORTRANGE), и убираем строку из реестра «Заявки».
async function deleteRequest(env, sa, x) {
  const r = view(x), cleared = [];
  let locs = String(r.tables || "");
  const ref = waDirectoryRef(r);
  if (ref && (await readRows(sa)).map(view).some(other => other.row !== r.row && other.tag === r.tag && waDirectoryRef(other) === ref)) {
    locs = locs.replace(ref, "");
  }
  const ranges = { [WS]: [], [DS]: [] };
  for (const m of locs.matchAll(/Лист1!F(\d+)/g)) ranges[WS].push(`'${LIST1}'!C${m[1]}`, `'${LIST1}'!F${m[1]}`);
  for (const m of locs.matchAll(/справочник!B(\d+)/g)) ranges[DS].push(`'${DIR_TAB}'!B${m[1]}`);
  for (const m of locs.matchAll(/фразы!A(\d+)/g)) ranges[WS].push(`'${PHRASES_TAB}'!A${m[1]}:F${m[1]}`);
  // старые заявки не помнят строку в реестре фраз — ищем по тегу и тексту
  if (!/фразы!A/.test(locs) && (r.waText || r.phrase)) {
    const d = await sheets(sa, WS, "GET", `/values/${q(PHRASES_TAB)}!A1:D`);
    (d.values || []).forEach((v, i) => { if (v[3] === r.tag && v[1] && (v[1] === r.waText || v[1] === r.phrase)) ranges[WS].push(`'${PHRASES_TAB}'!A${i + 1}:F${i + 1}`); });
  }
  for (const [id, list] of Object.entries(ranges)) if (list.length) { await sheets(sa, id, "POST", "/values:batchClear", { ranges: list }); cleared.push(...list); }
  phrasesCache.at = 0;
  if ((r.waText || r.phrase) && !env.GO_WORK_SHEET_ID && !env.GO_DIR_SHEET_ID && !(await syncInfluence(env, r, "delete"))) {
    await updateCells(sa, x.row, { "Рабочие таблицы": markSync(r.tables, false) });
    throw new Error("Таблицы очищены. CRMika не подтвердила удаление. Повторите удаление заявки.");
  }
  const meta = await sheets(sa, SHEET_ID, "GET", "?fields=sheets.properties(sheetId,title)");
  const sid = meta.sheets.find((t) => t.properties.title === TAB).properties.sheetId;
  await sheets(sa, SHEET_ID, "POST", ":batchUpdate", { requests: [{ deleteDimension: { range: { sheetId: sid, dimension: "ROWS", startIndex: x.row - 1, endIndex: x.row } } }] });
  return cleared;
}
// Общая логика для канала и страницы. op: d | s | r | xy. Возвращает {ok, state, line, tag, error}.
async function amoAction(env, sa, row, hash, op, who) {
  const x = await findRequest(sa, row, hash);
  if (!x) return { ok: false, error: "заявка не найдена — возможно, уже удалена" };
  const r = view(x), when = fmtMsk(Date.now()) + (who ? ", " + who : "");
  if (op !== "xy" && r.wa && !r.phrase && r.tables.includes(crmReady)) return { ok: false, error: "Заявка уже подключена к CRMika" };
  if (op === "d") {
    if (amoState(r.amo) === "done") return { ok: true, already: true, state: "done", tag: r.tag, line: "✅ В amo " + r.amo };
    const mark = "заведено " + when; await updateCells(sa, x.row, { "amoCRM": mark });
    await audit(env, "tg", "influence.links.amo", r.tag, who); return { ok: true, state: "done", tag: r.tag, line: "✅ В amo " + mark, row: x.row };
  }
  if (op === "s") { const mark = "пропущено " + when; await updateCells(sa, x.row, { "amoCRM": mark }); await audit(env, "tg", "influence.links.skip", r.tag, who); return { ok: true, state: "skip", tag: r.tag, line: "⏭ Пропущено " + when, row: x.row }; }
  if (op === "r") { await updateCells(sa, x.row, { "amoCRM": AMO_WAIT }); await audit(env, "tg", "influence.links.restore", r.tag, who); return { ok: true, state: "wait", tag: r.tag, line: "", row: x.row }; }
  if (op === "xy") { const cleared = await deleteRequest(env, sa, x); await audit(env, "tg", "influence.links.delete", r.tag, who + " · " + cleared.join(" ")); return { ok: true, state: "deleted", tag: r.tag, line: "🗑 Заявка удалена " + when + (cleared.length ? ", записи в таблицах очищены" : "") }; }
  return { ok: false, error: "неизвестное действие" };
}
// Текст сообщения без прошлой строки статуса — чтобы строки не копились.
const STATUS_RE = /\n\n(✅ В amo|⏭ Пропущено|🗑 Заявка удалена)[^\n]*$/;
const baseText = (t) => String(t || "").replace(STATUS_RE, "");
// Нажатие кнопки в канале. Вызывается из /api/tgtask (вебхук бота Штаба).
export async function handleAmoButton(env, cq) {
  const answer = (text) => tgCall(env, "answerCallbackQuery", { callback_query_id: cq.id, text });
  const admin = cq.from && env.DB ? await env.DB.prepare("SELECT name, login FROM users WHERE tg_id = ? AND role = 'admin' AND active = 1").bind(cq.from.id).first() : null;
  if (!admin) return answer("Управлять может только администратор Штаба");
  useSheets(env);
  const { sa, error } = serviceAccount(env);
  if (!sa) return answer("Реестр не подключён: " + error);
  const m = /^ia:(?:(d|s|r|x|xy|xn):)?(\d+):([0-9a-f]{8})$/.exec(String(cq.data || ""));
  if (!m) return answer("Не понял кнопку");
  const op = m[1] || "d", row = Number(m[2]), hash = m[3], msg = cq.message;
  const edit = (text, keyboard) => msg ? tgCall(env, "editMessageText", { chat_id: msg.chat.id, message_id: msg.message_id, disable_web_page_preview: true, text, reply_markup: { inline_keyboard: keyboard } }) : null;
  if (op === "x" || op === "xn") {
    const x = await findRequest(sa, row, hash);
    if (!x) return answer("Заявка не найдена");
    const st = op === "x" ? "ask" : amoState(view(x).amo);
    if (msg) await tgCall(env, "editMessageReplyMarkup", { chat_id: msg.chat.id, message_id: msg.message_id, reply_markup: { inline_keyboard: amoKeyboard(st, x.row, hash) } });
    return answer(op === "x" ? "Удалить заявку? Подтвердите кнопкой" : "Отменено");
  }
  const r = await amoAction(env, sa, row, hash, op, admin.name || admin.login);
  if (!r.ok) return answer(r.error);
  await edit(baseText(msg && msg.text) + (r.line ? "\n\n" + r.line : ""), r.state === "deleted" ? [] : amoKeyboard(r.state, r.row || row, hash));
  return answer(r.already ? "Уже отмечено" : { done: "Заведено: ", skip: "Пропущено: ", wait: "Восстановлено: ", deleted: "Удалено: " }[r.state] + r.tag);
}

// ---------- маршруты ----------
async function gate(request, env) {
  const user = await canRead(request, env);
  if (!user || !canView(user, SECTION)) return { error: bad("нет доступа", 401) };
  return { user };
}

export async function onRequestGet({ request, env }) {
  useSheets(env);
  const { user, error } = await gate(request, env);
  if (error) return error;
  const { sa, error: saError } = serviceAccount(env);
  let rows = [], sheetError = saError, extError = "";
  if (sa) {
    try { rows = (await readRows(sa)).map(view); } catch (e) { sheetError = String(e.message || e); }
    extError = (await externalPhrases(sa)).error;
  }
  return json({
    ok: true,
    me: { name: user.name || user.login, login: user.login, admin: isAdmin(user), canCreate: user.role !== "viewer" && user.login !== "shared" && !!sa },
    config: { customers: sa ? await customers(sa) : CUSTOMERS, limit: LIMIT, bot: BOT, bots: BOTS, prefix: BOT_PREFIX, phones: PHONES, platforms: PLATFORMS, waTemplates: WA_TEMPLATES, waEnTemplate: WA_EN_TEMPLATE, waEnNamePattern: WA_EN_NAME.source, tgTemplates: TGIN_TEMPLATES, telegram: !!(env.TG_BOT_TOKEN && adminChat(env)) },
    sheetUrl: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`, tab: TAB,
    sheetError, extError, serviceAccount: sa ? sa.client_email : "",
    rows: rows.slice(-60).reverse(),
  });
}

export async function onRequestPost({ request, env }) {
  useSheets(env);
  const { user, error } = await gate(request, env);
  if (error) return error;
  const { sa, error: saError } = serviceAccount(env);
  if (!sa) return bad("реестр не подключён: " + saError, 503);
  let b;
  try { b = await request.json(); } catch (e) { return bad("тело не JSON"); }
  const action = String(b.action || "");

  if (action === "check") {
    return json({ ok: true, conflict: await phraseConflict(sa, String(b.phrase || ""), await readRows(sa)) });
  }

  if (action === "save") {
    if (user.login === "shared") return bad("заявку может оставить только именной пользователь Штаба", 403);
    const types = [].concat(b.types || []).filter((t) => ["wa", "bot", "tgin"].includes(t));
    const tag = normalizeTag(b.tag);
    if (!tag) return bad("Тег должен быть вида ДД.ММ_Имя, например 16.09_Мухаммад");
    const name = String(b.name || "").trim().slice(0, 80);
    if (!name) return bad("Укажите блогера");
    const platform = String(b.platform || "").trim().slice(0, 40);
    const who = [name, platform].filter(Boolean).join(", ");
    if (!types.length) return bad("Выберите хотя бы один тип ссылки");

    const waLang = b.waLang ?? "ru";
    let waText = "", wa = "", waLen = "", bot = "", phrase = "", circle = "", botDef = null;
    if (types.includes("wa")) {
      const phone = String(b.phone || "").replace(/\D/g, "");
      if (!PHONES.some((p) => p.value === phone)) return bad("Выберите номер WhatsApp из списка");
      if (waLang !== "ru" && waLang !== "en") return bad("Выберите язык сообщения WhatsApp");
      waText = String(b.text || "").trim().replace(/\s+/g, " ");
      if (!waText) return bad("Нужен текст сообщения для WhatsApp");
      if (waText.length > 200) return bad("Сократите сообщение WhatsApp до 200 знаков");
      if (waLang === "en") {
        const waName = String(b.waName || "").trim().replace(/\s+/g, " ");
        if (!WA_EN_NAME.test(waName)) return bad("Укажите имя блогера латиницей");
        if (waText !== WA_EN_TEMPLATE.replace("{имя}", waName)) return bad("Проверьте английский текст WhatsApp и имя блогера");
      } else if (!/я от/i.test(waText)) return bad("В тексте WhatsApp должно быть «Я от …» с именем блогера");
      wa = waLink(phone, waText); waLen = wa.length;
      if (waLang === "en" && waLen > LIMIT) return bad("WA-ссылка длиннее " + LIMIT + " знаков. Сократите имя блогера.");
      if (wa.length > LIMIT && !b.long) return bad(`WA-ссылка ${wa.length} знаков, предел ${LIMIT} для сторис — сократите текст или подтвердите`);
    }
    if (types.includes("bot")) {
      const s = botSlug(tag);
      if (!s) return bad("Не удалось собрать метку для бота из тега");
      botDef = BOTS.find((x) => x.key === b.botKey) || BOTS[0];
      bot = botLink(s, botDef.key);
      if (b.circle === "yes") {
        const note = String(b.circleNote || "").trim().slice(0, 200);
        if (!note) return bad("Укажите, где взять кружок для бота");
        circle = "нужен: " + note;
      } else if (b.circle === "no") circle = "нет";
      else return bad("Укажите, нужен ли кружок Паши в боте");
    }
    if (types.includes("tgin")) {
      phrase = String(b.phrase || "").trim().replace(/\s+/g, " ").slice(0, 300);
      if (!phrase) return bad("Нужна фраза для TG-входящего");
    }

    const rows = await readRows(sa);
    const views = rows.map(view);
    // Старые заявки остаются wa. Новый тип отличает английский вариант в реестре и кнопках администратора.
    const variants = types.map(t => t === "wa" && waLang === "en" ? "wa-en" : t);
    const storedTypes = variants.join(",");
    const TYPE_NAME = { wa: "WhatsApp", "wa-en": "WhatsApp на английском", bot: "TG-бот", tgin: "TG-входящее" };
    const sameTag = views.filter(r => r.tag.toLowerCase() === tag.toLowerCase());
    const dupTag = sameTag.find(r => variants.some(t => r.types.split(",").includes(t)));
    if (dupTag) {
      const t = variants.find(x => dupTag.types.split(",").includes(x));
      return bad(`${TYPE_NAME[t]} для тега ${tag} уже выдан ${dupTag.date} (${dupTag.by}) — возьмите другой день или имя`);
    }
    if (phrase) { const c = await phraseConflict(sa, phrase, rows); if (c) return bad("Фраза не подходит: " + c); }
    if (waText) { const c = await phraseConflict(sa, waText, rows); if (c) return bad("Текст WhatsApp не подходит: " + c); }
    if (bot) { const d = views.find((r) => r.bot === bot); if (d) return bad(`Ссылка на бота ${bot} уже выдана (${d.tag})`); }

    const customer = String(b.customer || "").trim();
    if (!(await customers(sa)).includes(customer)) return bad("Выберите заказчика из списка");
    const sibling = wa && sameTag.find(r => r.wa);
    const sharedRef = sibling && waDirectoryRef(sibling);
    if (sibling && (sibling.by !== customer || sibling.tag !== tag)) return bad("Для второго языка укажите тот же тег и заказчика: " + sibling.tag + ", " + sibling.by);
    if (sibling && !sharedRef) return bad("Сначала проверьте запись тега и заказчика в первой заявке WhatsApp");
    const by = customer;
    const waiting = [types.includes("tgin") ? "ссылку TG" : "", circle.startsWith("нужен") ? "кружок" : ""].filter(Boolean);
    const status = waiting.length ? "ждёт: " + waiting.join(", ") : "выдано";
    await ensureTab(sa);
    // Only the separate TG-incoming workflow still needs its original manual task.
    const needAmo = !!phrase;
    const ap = await sheets(sa, SHEET_ID, "POST", `/values/${q(TAB)}!A1:${LAST}1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { values: [[fmtMsk(Date.now()), tag, by, who, storedTypes, waText, wa, waLen, bot, phrase, "", status, waiting.length ? "" : by, "", circle, user.login, wa ? crmPending : "", needAmo ? AMO_WAIT : ""]] });
    const newRow = Number((/!A(\d+)/.exec((ap.updates && ap.updates.updatedRange) || "") || [])[1] || 0);
    await audit(env, user.login, "influence.links.save", tag, storedTypes);

    const steps = [];
    if (wa) steps.push(["реестр фраз", () => appendPhrase(sa, waText, tag, String(b.phone || "").replace(/\D/g, ""), wa)],
                       ["Лист1 и справочник", () => sharedRef || appendList1(sa, tag, customer)]);
    if (bot) steps.push(["Лист1 и справочник (бот)", () => appendList1(sa, botSlug(tag), customer)]);
    if (phrase) steps.push(["реестр фраз (TG-входящее)", () => appendPhrase(sa, phrase, tag)]);
    // Запасной бот: передаём имя блогера для приветствия.
    let reserveNote = "";
    if (bot && botDef && botDef.reserve) {
      try {
        const r = await fetch(RESERVE_BOT_URL + "/admin/blogger", { method: "POST",
          headers: { "x-setup-key": env.RESERVE_BOT_SETUP_KEY || "", "content-type": "application/json" },
          body: JSON.stringify({ key: botSlug(tag), name }) });
        const j = await r.json().catch(() => ({}));
        reserveNote = j.ok ? "Имя в приветствии бота: " + j.name : "⚠️ Имя блогера в бот не передано: " + (j.error || "HTTP " + r.status);
      } catch (e) { reserveNote = "⚠️ Имя блогера в бот не передано: " + e.message; }
    }
    const wt = await workTables(env, sa, steps);
    if (wa || phrase) phrasesCache.at = 0;
    const sync = (wa || phrase) ? await syncInfluence(env, { tag, wa, waText, phrase }) : null;
    const note = [wt.done.length && "записано: " + wt.done.join("; "), wt.failed.length && "ошибка: " + wt.failed.join("; ")].filter(Boolean).join(" · ");
    const after = (await readRows(sa)).map(view).filter((r) => r.tag === tag && r.types === storedTypes && r.waText === waText).pop();
    if (after) await updateCells(sa, after.row, { "Рабочие таблицы": wa ? markSync(note, sync) : note });
    if (wt.failed.length) await tgSend(env, adminChat(env), `Инфлюенс ${tag}: не удалось записать в рабочие таблицы — ${wt.failed.join("; ")}`);

    // Каждая заявка — в канал, в том же виде, как заказчики пишут в чат «Инфлюенс маркетинг».
    {
      const ADMIN = "@KaganovichNT";
      const parts = [];
      if (phrase) parts.push(ADMIN + " ссылку на входящее в тг\n\nТег: " + tag + "\n\nСообщение:\n" + phrase);
      if (circle.startsWith("нужен")) parts.push(ADMIN + " кружок Паши в бота\n\nТег: " + tag + "\nБот: " + bot + "\nГде взять кружок: " + circle.slice(7)
        + (botDef && botDef.reserve ? "\n\nКак привязать: перешлите кружок в @" + botDef.key + " и ответьте меткой " + botSlug(tag) : ""));
      if (reserveNote) parts.push(reserveNote);
      if (wa) parts.push("WhatsApp · " + (sync ? crmReady : "⚠️ " + crmPending + ". До подтверждения не публикуйте ссылку.") + "\n\nИсточник: Интеграции\nТег: " + tag + "\n\nСообщение:\n" + waText + "\n\n" + wa + " (" + waLen + " зн.)");
      if (bot && !circle.startsWith("нужен")) parts.push("Выдано: TG-бот\n\nТег: " + tag + "\n" + bot);
      const footer = "Блогер: " + who + "\nЗаказчик: " + customer + (user.name && user.name !== customer ? " (оформил " + user.name + ")" : "")
        + (waiting.length ? "\nВыдать: " + new URL(request.url).origin + "/marketing/influence/links/" : "");
      const amoText = needAmo ? "\n\nЗавести в amo: триггер «текст сообщения = " + (phrase || waText) + "» · воронка 08733326 · статус 70705174 → источник «интеграции», тег " + tag : "";
      const text = parts.join("\n\n———\n\n") + amoText + "\n\n" + footer;
      if (needAmo && newRow) await tgButtons(env, adminChat(env), text, amoKeyboard("wait", newRow, await amoHash(tag, storedTypes)));
      else await tgSend(env, adminChat(env), text);
    }
    return json({ ok: true, tag, wa, waLen, bot, waiting, crmika: wa ? sync : null, tables: wt.failed.length ? "ошибка" : "ok" });
  }

  if (action === "sync") {
    if (!isAdmin(user)) return bad("только для администратора", 403);
    const find = async () => (await readRows(sa)).map(view).find(r => r.waText && r.tag === b.tag && r.row === Number(b.row));
    const r = await find();
    if (!r) return bad("Заявка изменилась. Обновите список.", 409);
    if (!(await syncInfluence(env, r))) return bad("CRMika пока не подтвердила правило. Проверьте реестр фраз.", 503);
    const current = await find();
    if (!current || current.waText !== r.waText || current.wa !== r.wa || current.phrase !== r.phrase) return bad("Заявка изменилась", 409);
    const patch = { "Рабочие таблицы": markSync(current.tables, true) };
    if (!current.phrase && current.amo === AMO_WAIT) patch.amoCRM = "";
    await updateCells(sa, current.row, patch);
    await audit(env, user.login, "influence.links.sync", r.tag, "CRMika");
    return json({ ok: true, crmika: true });
  }

  if (action === "amo") {
    if (!isAdmin(user)) return bad("только для администратора", 403);
    const row = parseInt(String(b.row || ""), 10);
    const op = { done: "d", skip: "s", restore: "r", delete: "xy" }[String(b.op || "done")];
    if (!op) return bad("неизвестное действие");
    const x = (await readRows(sa)).find((r) => r.row === row);
    if (!x) return bad("заявка не найдена", 404);
    const r = await amoAction(env, sa, row, await amoHash(view(x).tag, view(x).types), op, user.name || user.login);
    return r.ok ? json({ ok: true, state: r.state }) : bad(r.error, 404);
  }

  if (action === "issue" || action === "circle") {
    if (!isAdmin(user)) return bad("только для администратора", 403);
    const row = parseInt(String(b.row || ""), 10);
    const x = (await readRows(sa)).find((r) => r.row === row);
    if (!x) return bad("заявка не найдена", 404);
    const r = view(x);
    let patch, msg;
    if (action === "issue") {
      const link = String(b.link || "").trim();
      if (!/^https?:\/\/(t\.me|telegram\.me)\/\S+$/i.test(link)) return bad("Ссылка должна вести на t.me");
      const still = r.circle.startsWith("нужен") ? "ждёт: кружок" : "выдано";
      patch = { "TG-входящее ссылка": link, "Статус": still, "Выдал": still === "выдано" ? (user.name || user.login) : "" };
      msg = `Готова ссылка на TG-входящее для ${r.tag}:\n${link}`;
    } else {
      const still = r.types.includes("tgin") && !r.tgin ? "ждёт: ссылку TG" : "выдано";
      patch = { "Кружок": "добавлен", "Статус": still, "Выдал": still === "выдано" ? (user.name || user.login) : "" };
      msg = `Кружок Паши добавлен в бота для ${r.tag}:\n${r.bot}`;
    }
    await updateCells(sa, row, patch);
    if (action === "issue") {
      const wt = await workTables(env, sa, [["Лист1 и справочник (TG-входящее)", () => appendList1(sa, r.tag, r.by, String(b.link || "").trim())]]);
      await updateCells(sa, row, { "Рабочие таблицы": (r.tables || "") + (wt.failed.length ? " · ошибка: " + wt.failed.join("; ") : " · записано: " + wt.done.join("; ")) });
      if (wt.failed.length) await tgSend(env, adminChat(env), `Инфлюенс ${r.tag}: не удалось записать в рабочие таблицы — ${wt.failed.join("; ")}`);
    }
    await audit(env, user.login, "influence.links." + action, r.tag);
    const tgId = await tgOfLogin(env, r.login);
    if (tgId) await tgSend(env, tgId, msg);
    return json({ ok: true, notified: !!tgId });
  }

  return bad("неизвестное действие");
}
