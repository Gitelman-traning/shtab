#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Сборщик витрины Штаба из выгрузок сделок.

Читает лист с выгрузкой сделок и лист с участниками по потокам, считает по дням
те же цифры, что идут в ежедневный отчёт, и отправляет точки в витрину (/api/ingest).

Никаких названий таблиц и колонок в коде: раскладка приходит в LAYOUT_JSON
(см. документацию проекта). Переменные окружения:
  GOOGLE_SERVICE_ACCOUNT_JSON — ключ сервисного аккаунта
  LAYOUT_JSON                 — раскладка листов и колонок
  SHTAB_URL                   — адрес сайта (без завершающего /)
  SHTAB_TOKEN                 — токен сборщика
  FROM / TO                   — период по дням, YYYY-MM-DD (по умолчанию: 14 дней до вчера)
  SYNC_METRICS                — 1: заодно обновить реестр из metrics.json
"""

import datetime as dt
import calendar
import io
import json
import os
import re
import sys
import time


SA_JSON = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "").strip()
SA_FILE = os.environ.get("GOOGLE_SA_FILE", "").strip()
LAYOUT = json.loads(os.environ.get("LAYOUT_JSON") or "{}")
URL = os.environ.get("SHTAB_URL", "").rstrip("/")
TOKEN = os.environ.get("SHTAB_TOKEN", "").strip()
SYNC_METRICS = os.environ.get("SYNC_METRICS", "").strip() in ("1", "true", "yes")

MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август",
          "сентябрь", "октябрь", "ноябрь", "декабрь"]


def log(*a):
    print(*a, flush=True)


def col_index(letter):
    n = 0
    for ch in letter.upper():
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def parse_date(s):
    """'13.04.25', '17.04.2025 10:58:15' → date; служебные 31.12.99 и пустые → None."""
    s = (s or "").strip()
    m = re.match(r"^(\d{1,2})\.(\d{1,2})\.(\d{2,4})", s)
    if not m:
        return None
    d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if y < 100:
        y += 2000
    if y < 2020 or y > 2035:
        return None
    try:
        return dt.date(y, mo, d)
    except ValueError:
        return None


def sheet_credentials():
    from google.oauth2.service_account import Credentials
    scopes = ["https://www.googleapis.com/auth/spreadsheets.readonly", "https://www.googleapis.com/auth/drive.metadata.readonly"]
    creds = (Credentials.from_service_account_file(SA_FILE, scopes=scopes) if SA_FILE
             else Credentials.from_service_account_info(json.loads(SA_JSON), scopes=scopes))
    return creds


def google_service(name, version, credentials):
    from googleapiclient.discovery import build
    return build(name, version, credentials=credentials, cache_discovery=False)


class CoverageError(ValueError):
    pass


def monthly_report(service, credentials, day_to):
    """Choose the matching monthly report and verify the exporter's own coverage marker."""
    base_id = LAYOUT["sheet_id"]
    def title(file_id):
        return service.get(spreadsheetId=file_id, fields="properties/title").execute()["properties"]["title"]
    base_title = title(base_id)
    if not re.match(r"^\d{2}\.\d{2}\b", base_title):
        raise CoverageError("В названии базового отчёта нет месяца; публикация остановлена")
    expected = day_to.strftime("%m.%y") + base_title[5:]
    selected = os.environ.get("REPORT_SHEET_ID") or base_id
    current_title = base_title if selected == base_id else title(selected)
    if current_title != expected:
        drive = google_service("drive", "v3", credentials)
        escaped = expected.replace("\\", "\\\\").replace("'", "\\'")
        matches = drive.files().list(q="trashed = false and mimeType = 'application/vnd.google-apps.spreadsheet' and name = '" + escaped + "'", fields="nextPageToken,files(id)", pageSize=2, includeItemsFromAllDrives=True, supportsAllDrives=True).execute()
        if matches.get("nextPageToken") or len(matches.get("files", [])) != 1:
            raise CoverageError("Не найден единственный отчёт за " + day_to.strftime("%m.%Y") + "; проверьте REPORT_SHEET_ID")
        selected = matches["files"][0]["id"]
    marker_range = os.environ.get("REPORT_STAMP_RANGE")
    if not marker_range:
        raise CoverageError("Не задан REPORT_STAMP_RANGE с отметкой export_date исходной выгрузки")
    marker = read(service.values(), selected, marker_range)
    dates = [parse_date(r[1]) for r in marker if len(r) >= 2 and r[0] == 'export_date']
    if len(dates) != 1 or dates[0] is None or dates[0] < day_to:
        raise CoverageError("Выгрузка не подтверждает данные по " + day_to.isoformat() + "; публикация остановлена")
    log("месячный отчёт %s, выгрузка по %s" % (day_to.strftime("%m.%Y"), dates[0]))
    return selected


def read(values, sheet_id, rng):
    for attempt in range(4):
        try:
            return values.get(spreadsheetId=sheet_id, range=rng).execute().get("values", [])
        except Exception as e:
            if attempt == 3:
                raise
            log("повтор чтения (%s)" % type(e).__name__)
            time.sleep(5)


def cell(row, idx):
    return row[idx].strip() if idx < len(row) else ""


# ---------- сделки → точки по дням ----------

def combined_start():
    value = os.environ.get("COMBINED_DEALS_FROM", "").strip()
    return dt.date.fromisoformat(value) if value else dt.date.max


def deal_points(values, day_from, day_to, sheet_id=None, months=None):
    L = LAYOUT
    c = {k: col_index(v) for k, v in L["cols"].items()}
    ref = None
    if day_to >= combined_start():
        from combined_deals import combined_rows
        try:
            rows, L, c, ref = combined_rows(read, values, sheet_id or L["sheet_id"], L,
                                           day_to, combined_start(), parse_date, months)
        except Exception as exc:
            raise CoverageError("Сверка двух CRM за %s не подтверждена. Публикация сделок остановлена."
                                % day_to.strftime("%m.%Y")) from exc
        log("Подтверждена сверка сделок двух CRM за %s" % day_to.strftime("%m.%Y"))
    else:
        rows = read(values, sheet_id or L["sheet_id"], "'%s'!A%d:%s" % (L["export_tab"], L["first_row"], L.get("last_col", "AZ")))
    log("строк выгрузки: %d" % len(rows))
    lead_funnel = L["lead_funnel"]
    prefix = L["first_line_prefix"]
    if not any(cell(r, c['funnel']) == lead_funnel and parse_date(cell(r, c['lead_date'])) for r in rows):
        raise CoverageError("Нет распознаваемых сделок целевой воронки; публикация остановлена")

    def in_range(d):
        return d is not None and day_from <= d <= day_to

    counts = {}   # (metric, day, dim) → n

    def add(metric, d, dim=""):
        key = (metric, d.isoformat(), dim)
        counts[key] = counts.get(key, 0) + 1

    # срезы источника по тегам и UTM: когорта по месяцу лида, все ступени сделки; последние 4 месяца
    seg = {}      # (metric, month, dim) → n
    seg_from = (day_to.replace(day=1) - dt.timedelta(days=95)).replace(day=1)
    SEG_COLS = [("t", "tags"), ("s", "utm_source"), ("m", "utm_medium"), ("c", "utm_campaign")]
    have_seg = all(k in c for _, k in SEG_COLS)

    def add_seg(r, source, lead_d):
        month = lead_d.strftime("%Y-%m")
        flags = [("seg.leads", True),
                 ("seg.answered", parse_date(cell(r, c["answered_date"])) is not None if "answered_date" in c else False),
                 ("seg.q3", parse_date(cell(r, c["q3_date"])) is not None if "q3_date" in c else False),
                 ("seg.qual", (parse_date(cell(r, c["qual_date"])) is not None if "qual_date" in c else False) or (parse_date(cell(r, c["qual2_date"])) is not None if "qual2_date" in c else False)),
                 ("seg.booked", parse_date(cell(r, c["booked_date"])) is not None),
                 ("seg.held", (parse_date(cell(r, c["held1_date"])) is not None if "held1_date" in c else False) or parse_date(cell(r, c["held_date"])) is not None),
                 ("seg.sales", parse_date(cell(r, c["sale_date"])) is not None)]
        dims = []
        tags = [x.strip() for x in cell(r, c["tags"]).split(",") if x.strip()] or ["без тега"]
        for x in tags:
            dims.append(source + "|t|" + x)
        for code, key in SEG_COLS[1:]:
            dims.append(source + "|" + code + "|" + (cell(r, c[key]) or "не задан"))
        for metric, ok in flags:
            if not ok:
                continue
            for dim in dims:
                k = (metric, month, dim)
                seg[k] = seg.get(k, 0) + 1

    for r in rows:
        funnel = cell(r, c["funnel"])
        if not funnel:
            continue
        first_line = funnel.startswith(prefix)
        lead_d = parse_date(cell(r, c["lead_date"]))
        manager1 = cell(r, c["manager"]) or "без ответственного"
        if first_line and in_range(lead_d):
            add("l1.leads", lead_d)
            add("l1m.leads", lead_d, manager1)
            if funnel == lead_funnel:
                add("mkt.leads", lead_d)
                add("mkt.leads", lead_d, cell(r, c["source"]) or "без источника")
                if "tags" in c:
                    # лиды площадок сайта: тег «tilda» = основной сайт, «журнал» = журнал (список в раскладке lead_tags)
                    row_tags = [x.strip() for x in cell(r, c["tags"]).split(",") if x.strip()]
                    for tg in L.get("lead_tags", []):
                        if tg in row_tags:
                            add("mkt.leads", lead_d, "tag:" + tg)
                if "utm_source" in c:
                    # лиды площадок по utm_source: поток ставит utm_source=potok на кнопку диагностики (список в раскладке lead_utm)
                    utm = cell(r, c["utm_source"]).strip().lower()
                    if utm and utm in L.get("lead_utm", ["potok"]):
                        add("mkt.leads", lead_d, "utm:" + utm)
        if first_line:
            # по менеджеру Первой линии: назначено и проведено в той же сделке (колонка «встреча проведена»)
            b1 = parse_date(cell(r, c["booked_date"]))
            if in_range(b1):
                add("l1m.booked", b1, manager1)
            if "held1_date" in c:
                h1 = parse_date(cell(r, c["held1_date"]))
                if in_range(h1):
                    add("l1m.held", h1, manager1)
        source = cell(r, c["source"]) or "без источника"
        if funnel == lead_funnel and have_seg and lead_d is not None and lead_d >= seg_from and lead_d <= day_to:
            add_seg(r, source, lead_d)
        if funnel == lead_funnel:
            booked_d = parse_date(cell(r, c["booked_date"]))
            if in_range(booked_d):
                add("l1.booked", booked_d)
                add("l1.booked", booked_d, "src:" + source)
            # квалифицирован ЦА/УЦА: «не назначили» или «прогрев», по дате квалификации
            qual_d = parse_date(cell(r, c["qual_date"])) if "qual_date" in c else None
            if qual_d is None and "qual2_date" in c:
                qual_d = parse_date(cell(r, c["qual2_date"]))
            if in_range(qual_d):
                add("mkt.qual", qual_d)
                add("mkt.qual", qual_d, "src:" + source)
        if not first_line:
            manager = cell(r, c["manager"]) or "без ответственного"
            held_d = parse_date(cell(r, c["held_date"]))
            if in_range(held_d):
                add("l2.held", held_d)
                add("l2.held", held_d, manager)
                add("l2.held", held_d, "src:" + source)
            sale_d = parse_date(cell(r, c["sale_date"]))
            if in_range(sale_d):
                add("l2.sales", sale_d)
                add("l2.sales", sale_d, manager)
                add("l2.sales", sale_d, "src:" + source)

    if ref and day_to.isoformat() == ref["date"]:
        for period, begin in (("day",day_to),("month",day_to.replace(day=1))):
            if begin < max(day_from, combined_start()):
                continue
            expected = {"l1.leads": ref[period]["leads"], "mkt.leads": ref[period]["leads"],
                        "l1.booked": ref[period]["bookings"]}
            if period == "month" and "diagnostics" in ref:
                expected.update({"l2.held":ref["diagnostics"]["month"]["held"],
                                 "l2.sales":ref["diagnostics"]["month"]["sales"]})
            for metric, value in expected.items():
                actual = sum(n for (m,day,dim),n in counts.items() if m == metric and not dim and day >= begin.isoformat())
                if actual != value:
                    raise CoverageError("Итоги Штаба расходятся с отчётом по " + metric)
    # дни без событий тоже пишем нулём — иначе на графике дыра выглядит как «нет данных»
    points = []
    day = day_from
    while day <= day_to:
        for metric in ("mkt.leads", "mkt.qual", "l1.leads", "l1.booked", "l2.held", "l2.sales"):
            counts.setdefault((metric, day.isoformat(), ""), 0)
            if metric != 'l1.leads':
                for source in ("Инстаграм smm", "Телеграм канал", "Интеграции", "YouTube", "Реклама FB", "GitelmanSiteChat", "Сайт"):
                    dim = source if metric == 'mkt.leads' else 'src:' + source
                    counts.setdefault((metric, day.isoformat(), dim), 0)
        day += dt.timedelta(days=1)
    for (metric, period, dim), n in counts.items():
        points.append({"metric": metric, "ptype": "day", "period": period, "dim": dim, "value": n})
    for (metric, period, dim), n in seg.items():
        points.append({"metric": metric, "ptype": "month", "period": period, "dim": dim, "asof": "", "value": n})
    log("срезов по тегам/UTM: %d точек (с %s)" % (len(seg), seg_from))
    return points


# ---------- активность менеджеров: события amoCRM и звонки АТС ----------

def parse_any_date(s):
    """'08.09.2026 19:31' или '2026-04-10T07:15:23Z' (UTC → МСК) → date."""
    s = (s or "").strip()
    d = parse_date(s)
    if d:
        return d
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})", s)
    if m:
        try:
            utc = dt.datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4)), int(m.group(5)))
            return (utc + dt.timedelta(hours=3)).date()
        except ValueError:
            return None
    return None


def activity_points(values, day_from, day_to, sheet_id=None):
    sheet_id = sheet_id or LAYOUT["sheet_id"]
    points = []
    ev = LAYOUT.get("events")
    if ev:
        c = {k: col_index(v) for k, v in ev["cols"].items()}
        rows = read(values, sheet_id, "'%s'!A%d:%s" % (ev["tab"], ev.get("first_row", 2), ev.get("last_col", "K")))
        counts = {}
        for r in rows:
            d = parse_any_date(cell(r, c["date"]))
            who = cell(r, c["author"])
            if not who or d is None or not (day_from <= d <= day_to):
                continue
            key = (d.isoformat(), who)
            counts[key] = counts.get(key, 0) + 1
        for (period, who), n in counts.items():
            points.append({"metric": "l1m.events", "ptype": "day", "period": period, "dim": who, "value": n})
        log("событий amo по менеджерам: %d точек" % len(counts))
    ca = LAYOUT.get("calls")
    if ca:
        # выгрузка АТС: у исходящих внутренний номер в «Кто», у входящих — в «Кому»; дата «[hh:mm:ss] YYYY-MM-DD», «Время разговора» в секундах
        c = {k: col_index(v) for k, v in ca["cols"].items()}
        ext_map = ca.get("ext_map") or {}
        rows = read(values, ca.get("sheet_id") or sheet_id, "'%s'!A%d:%s" % (ca["tab"], ca.get("first_row", 2), ca.get("last_col", "I")))
        calls, talk = {}, {}
        for r in rows:
            raw = cell(r, c["date"])
            m = re.search(r"(\d{4})-(\d{2})-(\d{2})", raw)
            if not m:
                continue
            d = dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
            if not (day_from <= d <= day_to):
                continue
            who = cell(r, c["who"])
            to = cell(r, c["to"]) if "to" in c else ""
            name = ext_map.get(who) or ext_map.get(to)
            if not name:
                # ни один из номеров не менеджер: служебные очереди (11, 6100) и незнакомые номера пропускаем
                continue
            try:
                sec = float(cell(r, c["talk"]).replace(",", ".") or 0)
            except ValueError:
                sec = 0
            if sec <= 0:
                continue        # неотвеченные не считаем
            key = (d.isoformat(), name)
            calls[key] = calls.get(key, 0) + 1
            talk[key] = talk.get(key, 0) + sec / 60.0
        for (period, who), n in calls.items():
            points.append({"metric": "l1m.calls", "ptype": "day", "period": period, "dim": who, "value": n})
            points.append({"metric": "l1m.talk", "ptype": "day", "period": period, "dim": who, "value": round(talk[(period, who)], 1)})
        log("звонков по менеджерам: %d точек" % len(calls))
    tc = LAYOUT.get("touches")
    if tc:
        # «Работа с базой» → «активность 1 линия»: контакт, менеджер, дата последнего касания
        c = {k: col_index(v) for k, v in tc["cols"].items()}
        rows = read(values, tc.get("sheet_id") or sheet_id, "'%s'!A%d:%s" % (tc["tab"], tc.get("first_row", 2), tc.get("last_col", "E")))
        counts = {}
        for r in rows:
            d = parse_date(cell(r, c["date"]))
            who = cell(r, c["manager"])
            if not who or d is None or not (day_from <= d <= day_to):
                continue
            key = (d.isoformat(), who)
            counts[key] = counts.get(key, 0) + 1
        for (period, who), n in counts.items():
            points.append({"metric": "l1m.touches", "ptype": "day", "period": period, "dim": who, "value": n})
        log("касаний базы по менеджерам: %d точек" % len(counts))
    return points


# ---------- участники по потокам → снимок на сегодня ----------

def participants_points(values, today):
    L = LAYOUT.get("clients")
    if not L:
        return []
    c = {k: col_index(v) for k, v in L["cols"].items()}
    rows = read(values, LAYOUT["sheet_id"], "'%s'!A%d:%s%d" % (L["tab"], L["first_row"], L.get("last_col", "AL"), L["last_row"]))
    year = None
    points = []
    asof = today.isoformat()

    def num(s):
        try:
            return float(str(s).replace("\xa0", "").replace(" ", "").replace(",", "."))
        except ValueError:
            return 0.0

    for r in rows:
        label = cell(r, c["month"]).lower()
        if re.fullmatch(r"20\d\d", label):
            year = int(label)
            continue
        if label == "шортлист":
            period = "shortlist"
        elif label in MONTHS and year:
            period = "%d-%02d" % (year, MONTHS.index(label) + 1)
        else:
            continue
        full, pre = num(cell(r, c["full"])), num(cell(r, c["prepaid"]))
        vals = {"pay.full": full, "pay.prepaid": pre, "pay.bloggers": num(cell(r, c["bloggers"])),
                "pay.participants": full + pre, "pay.receipts": num(cell(r, c["receipt"]))}
        for metric, v in vals.items():
            points.append({"metric": metric, "ptype": "potok", "period": period, "dim": "", "asof": asof, "value": v})
    return points


# ---------- воронка план/факт: лист «Общ экран» (план на месяц и факт по ступеням) ----------

def norm_label(s):
    s = re.sub(r"\s+", " ", (s or "").strip().lower())
    return s.replace("\u0441v", "cv").replace("\u0441\u0475", "cv")   # «СV» с кириллической С


def num(s):
    s = (s or "").replace("\xa0", "").replace(" ", "").replace(",", ".").rstrip("%")
    try:
        return float(s)
    except ValueError:
        return None


def plan_points(values, today):
    """Возвращает (points, plans): факт ступеней воронки как месячный снимок, план — в таблицу планов."""
    pl = LAYOUT.get("plan")
    if not pl:
        return [], []
    sheet = pl.get("sheet_id") or LAYOUT["sheet_id"]
    rows = read(values, sheet, "'%s'!A%d:%s" % (pl["tab"], pl.get("first_row", 1), pl.get("last_col", "H")))
    c_plan, c_fact, c_label = col_index(pl["plan_col"]), col_index(pl["fact_col"]), col_index(pl.get("label_col", "A"))
    c_fb = col_index(pl["plan_fallback_col"]) if pl.get("plan_fallback_col") else None
    # месяц: ячейка с датой начала (например G2 «01.09.26»)
    m = None
    mc = pl.get("month_cell")
    if mc:
        mm = re.match(r"([A-Z]+)(\d+)", mc)
        r_i, c_i = int(mm.group(2)) - pl.get("first_row", 1), col_index(mm.group(1))
        d = parse_date(cell(rows[r_i], c_i)) if 0 <= r_i < len(rows) else None
        if d:
            m = d.strftime("%Y-%m")
    if not m:
        m = today.strftime("%Y-%m")
    wanted = {k: v for k, v in pl["rows"].items()}   # "1|кол-во лидов" → metric
    line, points, plans, asof = "", [], [], today.isoformat()
    for r in rows:
        lab = cell(r, c_label)
        ml = re.match(r"^(\d)\s*лини", lab.strip().lower())
        if ml:
            line = ml.group(1)
            continue
        metric = wanted.get(line + "|" + norm_label(lab))
        if not metric:
            continue
        f, pv = num(cell(r, c_fact)), num(cell(r, c_plan))
        if pv is None and c_fb is not None:
            pv = num(cell(r, c_fb))      # план не задан → средняя за год
        if f is not None:
            points.append({"metric": metric, "ptype": "month", "period": m, "dim": "", "asof": asof, "value": f})
        if pv is not None:
            plans.append({"metric": metric, "ptype": "month", "period": m, "dim": "", "value": pv})
    log("воронка план/факт за %s: факт %d, план %d ступеней" % (m, len(points), len(plans)))
    return points, plans


# ---------- отправка ----------

def post(path, body):
    import requests
    r = requests.post(URL + path, headers={"Authorization": "Bearer " + TOKEN}, json=body, timeout=120)
    if r.status_code >= 400:
        raise RuntimeError("%s → %s %s" % (path, r.status_code, r.text[:200]))
    return r.json()


def send(points, note, plans=None):
    started = dt.datetime.utcnow().isoformat() + "Z"
    total = len(points)
    for i in range(0, max(total, 1), 500):
        chunk = points[i:i + 500]
        last = i + 500 >= total
        body = {"collector": "amo-sheet", "points": chunk}
        if last:
            body.update({"finalize": True, "started": started, "total_points": total, "run_note": note, "plans": plans or []})
        res = post("/api/ingest", body)
        log("отправлено %d/%d (записано %s)" % (min(i + 500, total), total, res.get("written")))


def existing_points(keys, kind, start, end):
    import requests
    response = requests.get(URL + '/api/points', headers={'Authorization': 'Bearer ' + TOKEN},
                            params={'metric': ','.join(sorted(keys)), 'ptype': kind,
                                    'from': start, 'to': end}, timeout=120)
    response.raise_for_status()
    result = response.json()
    if not result.get('ok') or result.get('has_more') or result.get('truncated'):
        raise RuntimeError('Витрина не подтвердила показатели')
    return result['rows']


def reset_obsolete(points, first, last):
    """The ingest API upserts. Zero obsolete breakdowns only inside a verified period."""
    days = [p for p in points if p['ptype'] == 'day' and first <= p['period'] <= last]
    metrics = {p['metric'] for p in days} | {'l1m.leads', 'l1m.booked', 'l1m.held'}
    groups = [('day', first, last, metrics)]
    months = {p['period'] for p in points if p['ptype'] == 'month' and first[:7] <= p['period'] <= last[:7]}
    for month in sorted(months):
        groups.append(('month', month, month, {'seg.' + k for k in ('leads','answered','q3','qual','booked','held','sales')}))
    seen = {(p['ptype'], p['period'], p['metric'], p['dim']) for p in points}
    for kind, start, end, keys in groups:
        for row in existing_points(keys, kind, start, end):
            key = (kind, row['period'], row['metric'], row['dim'])
            if not (row['metric'] in keys and start <= row['period'] <= end and not row.get('asof')):
                raise CoverageError('Получены показатели вне периода сверки')
            if row['dim'] and row['value'] and key not in seen:
                points.append(dict(ptype=kind, metric=row['metric'], period=row['period'], dim=row['dim'], value=0))
                seen.add(key)
    return points


def verify_deal_points(points, period):
    """Успех — только после чтения записанных дневных цифр обратно из витрины."""
    first = period.isoformat()
    if period >= combined_start():
        first = max(combined_start().isoformat(), min(p['period'] for p in points if p['ptype'] == 'day'))
    expected = {(p['period'], p['metric'], p.get('dim', '')): p['value'] for p in points
                if p['ptype'] == 'day' and first <= p['period'] <= period.isoformat()}
    if not expected:
        raise ValueError('Нет дневных показателей для проверки')
    rows = existing_points({m for _, m, _ in expected}, 'day', first, period.isoformat())
    actual = {(p.get('period', first), p['metric'], p['dim']): p['value'] for p in rows}
    if any(actual.get(key) != value for key, value in expected.items()):
        raise RuntimeError('Дневные показатели записались не полностью')
    log('проверено чтением из Штаба: %d дневных показателей по %s' % (len(expected), period))


def run_feed(source, period, producer, report, publish, verify=None):
    """Публикуем только проверенный источник. Последняя успешная дата переживает частичный сбой."""
    issues = []
    report(source, 'running', '')
    try:
        points, plans = producer(issues.append)
    except Exception as exc:
        report(source, 'failed', str(exc) if isinstance(exc, CoverageError) else 'Ошибка чтения: ' + type(exc).__name__)
        return 'failed'
    if points or plans:
        try:
            publish(points, '%s · %s' % (source, period), plans)
            if verify:
                verify(points, period)
        except Exception as exc:
            report(source, 'partial', 'Ошибка записи: ' + type(exc).__name__)
            return 'partial'
    if 'partial' in issues or 'failed' in issues:
        state = 'partial' if points or plans else 'failed'
        report(source, state, 'Часть данных источника не получена')
    elif 'skipped' in issues:
        state = 'skipped'
        report(source, state, 'Источник не настроен')
    elif not points and not plans:
        state = 'empty'
        report(source, state, 'Источник не вернул показателей')
    else:
        state = 'success'
        report(source, state, '')
    return state


def monthly_points(day_from, day_to, sheet_for, collect, repair=False):
    points = []
    start = day_from
    while start <= day_to:
        end = min(day_to, start.replace(day=calendar.monthrange(start.year, start.month)[1]))
        for p in collect(start, end, sheet_for(end)):
            # Дневные значения принадлежат своему отчёту. Историю когорт обновляет последний снимок.
            if p['ptype'] == 'month' and end >= combined_start():
                # A new monthly workbook has no authoritative history for past CRMika cohorts.
                if p['period'] == end.strftime('%Y-%m'):
                    points.append(p)
            elif p['ptype'] == 'day' or (end == day_to and not repair) or (repair and p['period'] == end.strftime('%Y-%m')):
                points.append(p)
        start = end + dt.timedelta(days=1)
    return points


def main():
    missing = [n for n, v in [("LAYOUT_JSON", LAYOUT), ("SHTAB_URL", URL), ("SHTAB_TOKEN", TOKEN)] if not v]
    if missing or not (SA_JSON or SA_FILE):
        log("ОШИБКА: не заданы " + ", ".join(missing + ([] if (SA_JSON or SA_FILE) else ["GOOGLE_SERVICE_ACCOUNT_JSON"])))
        sys.exit(1)
    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=3))).date()
    day_to = dt.date.fromisoformat(os.environ["TO"]) if os.environ.get("TO") else today - dt.timedelta(days=1)
    day_from = dt.date.fromisoformat(os.environ["FROM"]) if os.environ.get("FROM") else day_to - dt.timedelta(days=13)
    log("период: %s — %s" % (day_from, day_to))

    if day_from > day_to or day_to >= today:
        raise ValueError("Нужен законченный период до вчерашнего дня включительно")
    attempt = dt.datetime.now(dt.timezone.utc).isoformat()
    historical = day_to < today - dt.timedelta(days=1)
    def report(source, state, detail):
        log('%s: %s %s' % (source, state, detail))
        if source == 'deals' and state in ('failed', 'partial') and day_to >= combined_start():
            try:
                warning = post('/api/youtube-month', {'alert': day_to.isoformat(), 'state': state})
                log('Оповещение о сверке: ' + str(warning.get('status')))
            except Exception as exc:
                log('Не удалось передать оповещение: ' + type(exc).__name__)
        if not historical:
            post('/api/source-status', dict(source=source, state=state, detail=detail, period=day_to.isoformat(), attempt=attempt))

    values, sheet_error = None, None
    try:
        credentials = sheet_credentials()
        service = google_service("sheets", "v4", credentials).spreadsheets()
        LAYOUT['sheet_id'] = monthly_report(service, credentials, day_to)
        values = service.values()
    except Exception as exc:
        sheet_error = exc
    def verified_sheet():
        if sheet_error is not None:
            raise sheet_error
        return values
    if SYNC_METRICS:
        here = os.path.dirname(os.path.abspath(__file__))
        reg = json.load(io.open(os.path.join(here, "metrics.json"), encoding="utf-8"))
        log("реестр: %s" % post("/api/metrics", reg))
    only = os.environ.get('DEALS_ONLY') == '1'
    sheets = {day_to: LAYOUT.get('sheet_id')}
    def sheet_for(end):
        verified_sheet()
        if end not in sheets:
            sheets[end] = monthly_report(service, credentials, end)
        return sheets[end]
    def per_month(producer):
        return monthly_points(day_from, day_to, sheet_for, lambda start,end,sheet: producer(values,start,end,sheet), repair=only)
    months = []
    def verify_reports(points, period):
        verify_deal_points(points, period)
        from youtube_month import verify_month
        for pack in months:
            verify_month(pack, post, log)
    def deals(issue):
        if day_to < combined_start():
            return per_month(deal_points), []
        first = day_from if os.environ.get('FROM') else min(day_from, max(combined_start(), day_to.replace(day=1)))
        points = monthly_points(first, day_to, sheet_for,
                                lambda a,b,s: deal_points(values,a,b,s,months), repair=only)
        if not historical and not any(p["through"] == day_to.isoformat() for p in months):
            raise CoverageError("Нет подтверждённого снимка YouTube за последний день")
        return reset_obsolete(points, max(first, combined_start()).isoformat(), day_to.isoformat()), []
    feeds = [('deals', deals)]
    if not only:
        from metrika import metrika_points
        from gads import gads_points
        from articles import articles_points
        from serp import gsc_points, webmaster_points
        feeds.extend([
            ('participants', lambda issue: (participants_points(verified_sheet(), today), [])),
            ('activity', lambda issue: (per_month(activity_points), [])),
            ('plans', lambda issue: plan_points(verified_sheet(), today)),
            ('metrika', lambda issue: (metrika_points(day_from,day_to,log,on_issue=issue), [])),
            ('ads', lambda issue: (gads_points(day_from,day_to,log,on_issue=issue), [])),
            ('articles', lambda issue: (articles_points(day_to,log,on_issue=issue), [])),
            ('gsc', lambda issue: (gsc_points(day_from,day_to,log,on_issue=issue), [])),
            ('webmaster', lambda issue: (webmaster_points(day_from,day_to,log,on_issue=issue), [])),
        ])
    states=[run_feed(name,day_to,producer,report,send,verify_reports if name == 'deals' else None) for name,producer in feeds]
    if any(state in ('partial','failed') for state in states):
        raise SystemExit('Часть источников не собрана. Подробности на странице статуса Штаба.')
    log("ГОТОВО")


if __name__ == "__main__":
    main()
