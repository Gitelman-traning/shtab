#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
YouTube-сделки из amo → Штаб (Маркетинг → YouTube → Сделки и выручка), таблицы yt_leads и yt_paid (schema38.sql).

YouTube-сделка — поле «Источник» (1439087) = YouTube или SHORTS Youtube, либо utm_source / utm_medium содержит youtube
(переход с YouTube на сайт и заявка там), сделка создана с 26.07.2025.
Учитываются только действующие Первая и Вторая линии; архивные и другие воронки исключены.
Фильтра по полю у amo v4 нет, поэтому листаем сделки и отбираем сами (только GET):
  MODE=inc  (ночью)   — сделки, изменённые за последние DAYS дней (по умолчанию 3): новые, сменившие этап или источник;
                        сделки, у которых источник больше не YouTube или воронка вне двух действующих линий, удаляются из витрины;
  MODE=full (вручную) — все сделки с 26.07.2025, витрина заливается заново (~70 тыс. сделок, ~25 минут).
Оплаты действующей Второй линии (9701010, статус 142) — каждый запуск целиком, любые источники:
страница считает «через контакт» — оплаты контактов, у которых есть хоть одна YouTube-сделка.
Чеки — первое попадание в этап «Клиент прислал чек» действующей Второй линии по журналу событий.

Переменные окружения:
  AMO_TOKEN_REPORTS (или AMO_TOKEN) — токен amo, только чтение
  SHTAB_URL, SHTAB_TOKEN            — адрес витрины и токен сборщика (без них — только файл youtube.local.json)
  MODE, DAYS                        — см. выше
"""

import datetime as dt
import json
import os
import re
import sys
import time

import requests

MSK = dt.timezone(dt.timedelta(hours=3))
AMO = "https://pavelgitelman.amocrm.ru/api/v4"
# Токен интеграции Team_Training_Reports (отчёты, только чтение); AMO_TOKEN — общий запасной вариант, см. DOPPLER.md.
TOKEN = (os.environ.get("AMO_TOKEN_REPORTS") or os.environ.get("AMO_TOKEN", "")).strip().lstrip("﻿")
if TOKEN[:7].lower() == "bearer ":
    TOKEN = TOKEN[7:].strip()
URL = os.environ.get("SHTAB_URL", "").rstrip("/")
STOKEN = os.environ.get("SHTAB_TOKEN", "").strip()
MODE = (os.environ.get("MODE") or "inc").strip().lower()
DAYS = int(os.environ.get("DAYS") or 3)

SINCE = int(dt.datetime(2025, 7, 26, tzinfo=MSK).timestamp())   # начало окна YouTube-дашборда
F_SRC = 1439087
YT_ENUMS = {1218221: "YouTube", 1229449: "SHORTS Youtube"}
F_UTM = {453161: "utm_source", 453157: "utm_medium", 453159: "utm_campaign", 453155: "utm_content"}
L1, L2 = 8733326, (9701010,)   # только действующие Первая и Вторая линии (Никита, 23.11.2026)
YT_PIPELINES = (L1, *L2)
WON = 142
RECEIPT_STAGE = (9701010, 77665974)
STAGES = {}   # (воронка, этап) → «Воронка / Этап», заполняется в main()
PHONE = re.compile(r"\+?\d[\d\s()\-]{7,}\d")


def clean(s):
    """название сделки или имя контакта без номеров телефонов"""
    return re.sub(r"\s{2,}", " ", PHONE.sub("…", str(s or ""))).strip()[:160]


def log(*a):
    print(*a, flush=True)


def get(path, params=None, tries=6):
    last = None
    for a in range(tries):
        try:
            r = requests.get(AMO + path, headers={"Authorization": "Bearer " + TOKEN}, params=params, timeout=90)
        except requests.RequestException as e:
            last = e
            time.sleep(3 + 3 * a)
            continue
        if r.status_code == 204:
            return {}
        if r.status_code == 200:
            return r.json()
        if r.status_code == 401:
            sys.exit("amo 401: токен не принят")
        last = "%s %s" % (r.status_code, r.text[:120])
        time.sleep(1.5 + 2 * a)
    raise RuntimeError("amo не ответил: %s %s (%s)" % (path, params, last))


def leads(params, label=""):
    """все страницы /leads с контактами; amo отдаёт по 250"""
    page, n = 1, 0
    while True:
        j = get("/leads", dict(params, limit=250, page=page, **{"with": "contacts"}))
        ls = (j.get("_embedded") or {}).get("leads") or []
        n += len(ls)
        yield from ls
        if page % 40 == 0:
            log("  %s: страниц %d, сделок %d" % (label, page, n))
        if len(ls) < 250 or not (j.get("_links") or {}).get("next"):
            break
        page += 1
        time.sleep(0.2)


def main_contact(l):
    cs = (l.get("_embedded") or {}).get("contacts") or []
    m = [c for c in cs if c.get("is_main")] or cs
    return m[0]["id"] if m else None


def yt_row(l):
    """сделка amo → строка yt_leads, или None, если источник/действующая линия не подходят"""
    if l.get("pipeline_id") not in YT_PIPELINES:
        return None
    cf = {c["field_id"]: c.get("values") or [] for c in l.get("custom_fields_values") or []}
    utm = {k: "; ".join(str(v.get("value") or "").strip() for v in cf.get(fid, []) if str(v.get("value") or "").strip())[:120]
           for fid, k in F_UTM.items()}
    src = next((YT_ENUMS[v.get("enum_id")] for v in cf.get(F_SRC, []) if v.get("enum_id") in YT_ENUMS), None)
    # переход с YouTube на сайт и заявка там — тоже YouTube (решение Никиты 26.10): utm_source или utm_medium = youtube
    if not src:
        src = next(("utm_" + k[4:] for k in ("utm_source", "utm_medium") if "youtube" in utm[k].lower()), None)
    if not src:
        return None
    r = {"id": l["id"], "created_at": l["created_at"], "closed_at": l.get("closed_at"), "pipeline_id": l["pipeline_id"],
         "status_id": l["status_id"], "price": int(l.get("price") or 0), "contact_id": main_contact(l), "src": src, **utm,
         "name": clean(l.get("name")), "stage": STAGES.get((l["pipeline_id"], l["status_id"]), "")}
    tags = [t.get("name") or "" for t in (l.get("_embedded") or {}).get("tags") or []]
    # номер канала Wazzup — номер компании, не клиента; телефонов клиентов в витрине нет
    r["channel"] = next((t for t in tags if t.startswith("WZ")), "")[:120]
    r["meeting"] = int(l["pipeline_id"] == L1 and l["status_id"] == WON)
    r["paid"] = int(l["pipeline_id"] in L2 and l["status_id"] == WON)
    return r


def paid_rows():
    params = {"filter[created_at][from]": SINCE}
    for i, p in enumerate(L2):
        params["filter[statuses][%d][pipeline_id]" % i] = p
        params["filter[statuses][%d][status_id]" % i] = WON
    return [{"id": l["id"], "contact_id": main_contact(l), "pipeline_id": l["pipeline_id"], "price": int(l.get("price") or 0),
             "created_at": l["created_at"], "closed_at": l.get("closed_at"), "name": clean(l.get("name"))}
            for l in leads(params, "оплаты Второй линии")]


def receipt_dates():
    """Первый переход каждой сделки в этап чека с начала отчёта."""
    pipeline, status = RECEIPT_STAGE
    params = {
        "filter[type]": "lead_status_changed",
        "filter[created_at][from]": SINCE,
        "filter[created_at][to]": int(time.time()),
        "filter[value_after][leads_statuses][0][pipeline_id]": pipeline,
        "filter[value_after][leads_statuses][0][status_id]": status,
        "limit": 100,
    }
    first = {}
    page = 1
    while True:
        data = get("/events", dict(params, page=page))
        for event in (data.get("_embedded") or {}).get("events") or []:
            if event.get("entity_type") != "lead":
                continue
            for value in event.get("value_after") or []:
                stage = value.get("lead_status") or {}
                if (stage.get("pipeline_id"), stage.get("id")) == RECEIPT_STAGE:
                    deal, at = int(event["entity_id"]), int(event["created_at"])
                    first[deal] = min(first.get(deal, at), at)
        if not (data.get("_links") or {}).get("next"):
            return first
        page += 1
        time.sleep(0.2)


def contact_names(ids):
    """id контакта → имя (без телефонов), пачками по 200"""
    out, ids = {}, sorted({int(x) for x in ids if x})
    for i in range(0, len(ids), 200):
        params = {"limit": 250}
        for k, x in enumerate(ids[i:i + 200]):
            params["filter[id][%d]" % k] = x
        for c in (get("/contacts", params).get("_embedded") or {}).get("contacts") or []:
            out[c["id"]] = clean(c.get("name"))
        time.sleep(0.2)
    return out


def send(body):
    if not (URL and STOKEN):
        return
    r = requests.post(URL + "/api/ingest", headers={"Authorization": "Bearer " + STOKEN}, json=body, timeout=180)
    if r.status_code != 200:
        raise RuntimeError("витрина ответила %s: %s" % (r.status_code, r.text[:200]))


def main():
    if not TOKEN:
        sys.exit("нет AMO_TOKEN_REPORTS")
    if MODE not in ("inc", "full"):
        sys.exit("MODE: inc | full")
    started = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    for p in (get("/leads/pipelines").get("_embedded") or {}).get("pipelines") or []:
        for s in (p.get("_embedded") or {}).get("statuses") or []:
            STAGES[(p["id"], s["id"])] = "%s / %s" % (p["name"], s["name"])
    params = {"filter[created_at][from]": SINCE}
    if MODE == "inc":
        params["filter[updated_at][from]"] = int(time.time()) - DAYS * 86400
    log("режим %s%s" % (MODE, " (изменённые за %d дн.)" % DAYS if MODE == "inc" else ""))
    rows, drop, seen = [], [], 0
    for l in leads(params, "сделки"):
        seen += 1
        r = yt_row(l)
        if r:
            rows.append(r)
        elif MODE == "inc":
            drop.append(l["id"])
    paid = paid_rows()
    receipts = receipt_dates()
    names = contact_names([r["contact_id"] for r in rows + paid])
    for r in rows + paid:
        r["contact_name"] = names.get(r["contact_id"], "")
    log("просмотрено сделок: %d, YouTube: %d (встреч %d, оплат %d), оплат Второй линии всего: %d"
        % (seen, len(rows), sum(r["meeting"] for r in rows), sum(r["paid"] for r in rows), len(paid)))
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "youtube.local.json"), "w", encoding="utf-8") as f:
        json.dump({"mode": MODE, "yt_leads": rows, "yt_paid": paid}, f, ensure_ascii=False)
    if not (URL and STOKEN):
        log("SHTAB_URL/SHTAB_TOKEN не заданы — записан только youtube.local.json")
        return
    publish(rows, paid, drop, started, receipts)
    check_dashboard(paid, receipts, rows)
    log("отправлено в витрину")


def check_dashboard(paid, receipts, changed):
    # The nightly amo import is independent of the Sheets job and can finish later.
    endpoint = URL + "/api/youtube-month"
    headers = {"Authorization": "Bearer " + STOKEN}
    audit = dict(payments=[[r["id"], r["price"], r["closed_at"] or 0] for r in paid],
                 receipts=list(receipts.items()),
                 changes=[[r["id"], r["meeting"], r["paid"], r["price"], r["closed_at"] or 0] for r in changed])
    for attempt in range(3):
        try:
            response = requests.post(endpoint, headers=headers, json={"check": True, "amo": audit}, timeout=90)
            response.raise_for_status()
            check = response.json()
            if check["ok"] and check["receipts"]:
                log("Сверка YouTube после обновления amoCRM по %s: %s" % (check["through"], check["total"]))
                return
        except (requests.RequestException, ValueError, KeyError):
            pass
        if attempt < 2:
            time.sleep(35)
    day = dt.datetime.now(MSK).date() - dt.timedelta(days=1)
    requests.post(endpoint, headers=headers, json={"alert": str(day), "state": "partial"}, timeout=30).raise_for_status()
    raise RuntimeError("Сверка YouTube с маркетингом после загрузки amoCRM не прошла")


def publish(rows, paid, drop, started, receipts=None):
    body = {"collector": "amo-youtube", "yt_paid": {"replace": True, "rows": paid}, "finalize": True, "started": started,
            "total_points": len(rows) + len(paid), "run_note": "%s: YouTube-сделок %d, оплат Второй линии %d" % (MODE, len(rows), len(paid))}
    if receipts is not None:
        body["yt_receipts"] = [{"id": deal, "at": at} for deal, at in receipts.items()]
        log("история чеков Второй линии: %d сделок" % len(receipts))
    if MODE == "full":
        # Весь снимок — одним запросом: прежние сделки и оплаты видны до общей транзакционной замены.
        body["yt_leads_replace"] = {"rows": rows}
    else:
        for i in range(0, len(rows), 500):
            send({"collector": "amo-youtube", "yt_leads": rows[i:i + 500]})
        for i in range(0, len(drop), 2000):
            send({"collector": "amo-youtube", "yt_drop": drop[i:i + 2000]})
    send(body)


if __name__ == "__main__":
    main()
