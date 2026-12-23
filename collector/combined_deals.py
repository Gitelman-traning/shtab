"""Project the verified monthly CRM rows into the existing dashboard layout.

The private report job resolves identities. Only one-based row positions,
event days and staff labels cross the reconciliation boundary.
"""
from collections import Counter
from datetime import date, timedelta
from hashlib import sha256
import json
import re

VERSION = "shtab-month-v1"
CONTROL = "tg_reports!G1:H2"
PROJECTION = "tg_reports!J1:K20"


def digest(text):
    return sha256(text.encode()).hexdigest()


def require(condition):
    if not condition:
        raise ValueError("Unverified monthly CRM projection")


def decode(summary, parts, through):
    require(summary[0][0] == "crmika-first-line-v1")
    stamp = date.fromisoformat(summary[0][1])
    require(stamp >= through and stamp.replace(day=1) == through.replace(day=1))
    require(digest(summary[1][1]) == summary[1][0])
    reference = json.loads(summary[1][1])
    require(parts[0] == [VERSION, stamp.isoformat()] and reference["date"] == stamp.isoformat())
    require(len(parts) == int(parts[1][1]) + 2 and 3 <= len(parts) <= 20)
    require(all(str(i) == str(row[0]) for i, row in enumerate(parts[2:])))
    payload = "".join(row[1] for row in parts[2:])
    require(digest(payload) == parts[1][0])
    plan = json.loads(payload)
    require(plan["date"] == stamp.isoformat() and plan["report"] == summary[1][0])
    return stamp, reference, plan


def apply(rows, crm, layout, cols, stamp, reference, plan, start, parse):
    """Clear unselected events in memory, never in the spreadsheet."""
    month = stamp.replace(day=1)
    require(start <= stamp)
    owners = plan["owners"]
    legacy = plan["legacy"]
    require(all(isinstance(v, str) for v in owners + legacy))
    total = Counter()
    sources = Counter()
    result = []
    def get(row, k):
        return row[cols[k]].strip() if k in cols and cols[k] < len(row) else ""

    def set_field(row, k, value):
        if k not in cols:
            return
        i = cols[k]
        if len(row) <= i:
            row.extend([""] * (i + 1 - len(row)))
        row[i] = value

    def replace(row, k, d):
        if d and stamp.replace(day=d) >= start:
            set_field(row, k, stamp.replace(day=d).strftime("%d.%m.%Y"))
        elif (parse(get(row, k)) or date.min) >= max(start, month):
            set_field(row, k, "")

    for system, raw in (("amo", rows), ("crm", crm)):
        count, checksum, events = plan[system]
        require(0 <= count <= len(raw) and not any(r and r[0] for r in raw[count:]))
        ids = [str(r[0]).strip() for r in raw[:count]]
        require(all(re.fullmatch("[1-9][0-9]*", v) for v in ids) and digest(",".join(ids)) == checksum)
        require(len(set(ids)) == count)
        chosen = {}
        for pos, owner, lead, booked, held, sale, held1, qual in events:
            require(type(pos) is int and pos not in chosen and (1 <= pos <= count or
                    (system == "crm" and -len(legacy) <= pos < 0)))
            require(type(owner) is int and 0 <= owner <= len(owners))
            require(all(type(d) is int and 0 <= d <= stamp.day for d in (lead, booked, held, sale, held1, qual)))
            chosen[pos] = (owner, lead, booked, held, sale, held1, qual)
        for pos in (list(range(1, count + 1)) + (list(range(-len(legacy), 0)) if system == "crm" else [])):
            if system == "crm" and pos not in chosen:
                continue
            row = list(raw[pos-1]) if pos > 0 else []
            if pos < 0:
                set_field(row, "funnel", layout["lead_funnel"])
                set_field(row, "source", legacy[-pos-1])
            owner, lead, booked, held, sale, held1, qual = chosen.get(pos, (0,) * 7)
            if owner:
                set_field(row, "manager", owners[owner-1])
            first = get(row, "funnel") == layout["lead_funnel"]
            if lead or booked or held1 or qual:
                require(first)
            if held or sale:
                require(get(row, "funnel") and not get(row, "funnel").startswith(layout["first_line_prefix"]))
            if first:
                if not get(row, "source") and (lead or booked):
                    set_field(row, "source", "Источник не указан")
                replace(row, "lead_date", lead)
                replace(row, "booked_date", booked)
                if system == "crm":
                    replace(row, "held1_date", held1)
                    replace(row, "qual_date", qual)
                    replace(row, "qual2_date", 0)
            elif not get(row, "funnel").startswith(layout["first_line_prefix"]):
                replace(row, "held_date", held)
                replace(row, "sale_date", sale)
            for k, d in (("leads", lead), ("bookings", booked), ("held", held), ("sales", sale)):
                if d:
                    total["month", k] += 1
                    if d == stamp.day:
                        total["day", k] += 1
            if lead == stamp.day:
                sources[get(row, "source")] += 1
            result.append(row)
    require(dict(sources) == reference["sources"])
    for period in ("day", "month"):
        for k in ("leads", "bookings"):
            require(total[period, k] == reference[period][k])
    if "diagnostics" in reference:
        for k in ("held", "sales"):
            require(total["month", k] == reference["diagnostics"]["month"][k])
    return result


def raw_tables(values, book, plan, stamp):
    # Only the selected analytical columns. Names, notes and contact details stay out of the feed.
    layout = plan["layout"]
    fields = layout["fields"]
    keys = list(fields)
    require(keys[0] == "id" and set(keys) == {
        "id", "funnel", "source", "manager", "tags", "utm_source", "utm_medium", "utm_campaign",
        "lead_date", "booked_date", "held_date", "sale_date", "held1_date", "qual_date",
        "qual2_date", "answered_date", "q3_date"})
    require(len(set(fields.values())) == len(keys) and len(layout["tabs"]) == 2)
    require(all(re.fullmatch("[A-Z]{1,3}", col) for col in fields.values()))
    require(layout["funnel"].startswith(layout["prefix"]) and layout["prefix"])
    tables = []
    for tab, first in layout["tabs"]:
        require(isinstance(tab, str) and 1 <= first <= 100)
        prefix = "'" + tab.replace("'", "''") + "'!"
        ranges = [prefix + col + str(first) + ":" + col for col in fields.values()] + [prefix + "KP2"]
        response = values.batchGet(spreadsheetId=book, ranges=ranges, valueRenderOption="UNFORMATTED_VALUE",
                                   dateTimeRenderOption="SERIAL_NUMBER").execute(num_retries=3)
        columns = [r.get("values", []) for r in response["valueRanges"]]
        epoch = date(1899, 12, 30)
        require(len(columns) == len(ranges) and columns.pop() == [[(stamp - epoch).days]])
        def cell(col, i, key):
            v = col[i][0] if i < len(col) and col[i] else ""
            if key.endswith("_date") and type(v) in (int, float):
                if not 36526 <= v < 109575:
                    return ""
                return (epoch + timedelta(days=int(v))).strftime("%d.%m.%Y")
            return str(v)
        # A formula may extend below the last ID. Do not turn those rows into deals.
        tables.append([[cell(col, i, k) for k, col in zip(keys, columns)] for i in range(len(columns[0]))])
    return tables, {k: i for i, k in enumerate(keys)}


def combined_rows(read, values, book, layout, through, start, parse, months=None):
    summary = read(values, book, CONTROL)
    stamp, reference, plan = decode(summary, read(values, book, PROJECTION), through)
    tables, cols = raw_tables(values, book, plan, stamp)
    layout = dict(layout, lead_funnel=plan["layout"]["funnel"], first_line_prefix=plan["layout"]["prefix"])
    require(summary == read(values, book, CONTROL))
    rows = apply(*tables, layout, cols, stamp, reference, plan, start, parse)
    if months is not None and stamp == through and "youtube" in plan:
        from youtube_month import build_month
        months.append(build_month(stamp, plan, tables, cols))
    return rows, layout, cols, reference
