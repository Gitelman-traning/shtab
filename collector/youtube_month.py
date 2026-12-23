"""Authoritative lead cohort and CRMika stage events. No contact fields leave the export."""
from collections import Counter


def build_month(stamp, plan, tables, cols):
    from combined_deals import require
    days = [Counter() for _ in range(stamp.day)]
    leads, crm = [], []
    def field(row, key):
        i = cols[key]
        return row[i].strip() if i < len(row) else ""
    def tags(row):
        return {k: field(row, k)[:120] for k in ("utm_source", "utm_medium", "utm_campaign")}
    def source(row):
        return field(row, "source") or "Источник не указан"

    for system, raw in zip(("amo", "crm"), tables):
        for pos, _, d, *_ in plan[system][2]:
            if not d:
                continue
            require(1 <= pos <= len(raw))
            row = raw[pos-1]
            src = source(row)
            days[d-1][src] += 1
            if src == "YouTube":
                key = int(row[0]) * (1 if system == "amo" else -1)
                leads.append(dict(id=key, d=d, **tags(row)))

    amo, raw = tables
    for pos, line, group, created, closed, receipt, price, matched, status in plan["youtube"]:
        require(line in (1, 2) and 1 <= pos <= len(raw) and 1 <= group <= len(raw))
        require(all(1 <= i <= len(amo) for i in matched))
        row = raw[pos-1]
        utm = tags(row)
        src = source(row)
        if src.casefold() not in ("youtube", "shorts youtube"):
            src = next((k for k in ("utm_source", "utm_medium") if "youtube" in utm[k].lower()), "")
        if not src and not (line == 2 and closed):
            continue
        crm.append(dict(id=-int(row[0]), group=-int(raw[group-1][0]), via=[int(amo[i-1][0]) for i in matched],
                        created_at=created, closed_at=closed, receipt=receipt, price=price, src=src,
                        status_id=status, pipeline_id=8733326 if line == 1 else 9701010, **utm))
    require(len(set(r["id"] for r in leads)) == len(leads))
    require(len(set(r["id"] for r in crm)) == len(crm))
    first_line = {x["id"] for x in crm if x["pipeline_id"] == 8733326}
    require(all(r["id"] > 0 or r["id"] in first_line for r in leads))
    return dict(through=stamp.isoformat(), days=days, leads=leads, crm=crm)


def verify_month(pack, post, log):
    expected = [counts.get("YouTube", 0) for counts in pack["days"]]
    reply = post("/api/youtube-month", {"report": pack})
    if not reply.get("ok") or reply.get("daily") != expected or reply.get("total", {}).get("leads") != sum(expected):
        raise ValueError("YouTube and marketing source counts disagree")
    log("Сверка Штаба по %s, дней %d, лидов %d, YouTube по дням %s. Итоги %s" %
        (pack["through"], len(expected), sum(sum(row.values()) for row in pack["days"]), expected, reply["total"]))
    log("Оповещения о расхождениях настроены: %s" % reply.get("alerts"))
