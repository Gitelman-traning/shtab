import datetime as dt
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "collector"))
import combined_deals as merge
import collect


class RawTablesTests(unittest.TestCase):
    def test_numeric_dates_both_sheets_and_trailing_formulas(self):
        fields = dict(id="A", manager="F", funnel="H", tags="N", source="AK", utm_source="IE",
                      utm_medium="IC", utm_campaign="ID", lead_date="ED", booked_date="EN",
                      held1_date="ET", held_date="FB", sale_date="FR", answered_date="EH",
                      q3_date="AJ", qual_date="EJ", qual2_date="EL")
        layout = dict(tabs=[["A",15],["B",3]], fields=fields, prefix="L",funnel="L1")
        stamp = dt.date(2026,12,21)
        n = (stamp - dt.date(1899,12,30)).days
        values = Mock()
        columns = [dict(values=[[23]]) if k == "id" else
                   dict(values=[[n+0.8],[n+1]]) if k.endswith("_date") else {} for k in fields]
        data = dict(valueRanges=columns+[dict(values=[[n]])])
        values.batchGet.return_value.execute.return_value = data
        (a,b),cols = merge.raw_tables(values,"book",dict(layout=layout),stamp)
        self.assertEqual(a,b)
        self.assertEqual(len(a),1)
        self.assertEqual(a[0][cols["lead_date"]],"21.12.2026")
        self.assertEqual(values.batchGet.call_args.kwargs["ranges"][0],"'B'!A3:A")
        data["valueRanges"][-1] = dict(values=[[n-1]])
        with self.assertRaises(ValueError):
            merge.raw_tables(values,"book",dict(layout=layout),stamp)


class CombinedDealsTests(unittest.TestCase):
    def setUp(self):
        self.day = dt.date(2026, 12, 22)
        self.layout = dict(sheet_id="book", first_row=15, export_tab="report",
                           lead_funnel="L1", first_line_prefix="L1",
                           cols=dict(id="A", funnel="B", manager="C", source="D", lead_date="E",
                                     booked_date="F", held_date="G", sale_date="H", held1_date="I",
                                     qual_date="J", qual2_date="K", tags="L", utm_source="M",
                                     utm_medium="N", utm_campaign="O"))
        self.amo = [["1","L1","Old","FB","22.12.26","22.12.26"],
                    ["2","L2","Old","FB","","","22.12.26","22.12.26"],
                    ["3","L1","Old","repeat","22.12.26","22.12.26"]]
        self.crm = [["1","L1","Temp","social","22.12.26","","","","","","","tag"],
                    ["2","L2","Temp","social","","22.12.26"],
                    ["3","L2","Temp","FB","","22.12.26","22.12.26","22.12.26"]]
        self.summary = dict(date=self.day.isoformat(), sources={"social":1,"FB":1},
                            day=dict(leads=2,bookings=3), month=dict(leads=2,bookings=3),
                            diagnostics=dict(month=dict(held=2,sales=1)))
        self.plan = dict(date=self.day.isoformat(), owners=["Owner"], legacy=["legacy"],
                         amo=[3,merge.digest("1,2,3"),[[1,0,22,22,0,0,0,0],[2,0,0,0,22,22,0,0]]],
                         crm=[3,merge.digest("1,2,3"),[[1,1,22,22,0,0,22,22],[2,1,0,0,22,0,0,0],
                                                      [-1,1,0,22,0,0,0,0]]])
        self.wrap()
        for p in [patch.dict(os.environ,COMBINED_DEALS_FROM="2026-12-01"),
                  patch.object(collect,"LAYOUT",self.layout),patch.object(collect,"read",self.read)]:
            p.start()
            self.addCleanup(p.stop)
        with_cols = patch.object(merge, "raw_tables", side_effect=lambda *a:
            ([self.amo,self.crm], {k:collect.col_index(v) for k,v in self.layout['cols'].items()}))
        with_cols.start()
        self.addCleanup(with_cols.stop)

    def wrap(self):
        self.plan["layout"] = dict(funnel="L1", prefix="L1")
        text = json.dumps(self.summary)
        self.control = [["crmika-first-line-v1",self.day.isoformat()],[merge.digest(text),text]]
        self.plan["report"] = merge.digest(text)
        data = json.dumps(self.plan)
        self.parts = [[merge.VERSION,self.day.isoformat()],[merge.digest(data),"1"],["0",data]]

    def read(self, values, book, rng):
        if rng == merge.CONTROL:
            return self.control
        if rng == merge.PROJECTION:
            return self.parts
        if rng.endswith("KP2"):
            return [["22.12.26"]]
        return self.crm if "crmika" in rng else self.amo

    def points(self):
        return collect.deal_points(None, self.day, self.day)

    def test_canonical_counts_and_breakdowns(self):
        rows = self.points()
        result = {(p["metric"],p["dim"]):p["value"] for p in rows}
        for key, expected in {"l1.leads":2, "mkt.leads":2,"l1.booked":3,"l2.held":2,"l2.sales":1}.items():
            self.assertEqual(result[key,""],expected)
        self.assertEqual(result["l1m.booked","Owner"],2)
        self.assertEqual(result["l1m.held","Owner"],1)
        self.assertEqual(result["l2.held","Owner"],1)
        self.assertEqual(result["mkt.qual","src:social"],1)
        self.assertEqual(result["seg.booked","social|t|tag"],1)
        self.assertNotIn(("mkt.leads","repeat"),result)
        self.assertEqual(self.points(),rows)
        self.assertEqual(self.crm[0][2],"Temp")

    def test_export_order_and_version_and_dates_are_bound(self):
        self.amo.reverse()
        with self.assertRaises(collect.CoverageError):
            self.points()
        self.amo.reverse()
        self.parts[2][1] += " "
        with self.assertRaises(collect.CoverageError):
            self.points()
        self.wrap()
        self.control[0][1] = "2026-12-21"
        with self.assertRaises(collect.CoverageError):
            self.points()

    def test_missing_stage_or_incorrect_source_stops_feed(self):
        self.crm[0][3] = "other"
        with self.assertRaises(collect.CoverageError):
            self.points()
        self.crm[0][3] = "social"
        self.plan["crm"][2].pop()
        self.wrap()
        with self.assertRaises(collect.CoverageError):
            self.points()

    def test_zero_only_stale_dimensions_in_recalculated_period(self):
        points = [dict(ptype="day",period="2026-12-22",dim="",metric="l1.leads",value=1)]
        stale = dict(period="2026-12-22", metric="l1m.leads",dim="Old",value=2,asof="")
        with patch.object(collect,"existing_points",return_value=[stale]):
            collect.reset_obsolete(points,"2026-12-22","2026-12-22")
            collect.reset_obsolete(points,"2026-12-22","2026-12-22")
            self.assertEqual([p["value"] for p in points],[1,0])
            with self.assertRaises(collect.CoverageError):
                collect.reset_obsolete(points,"2026-12-23","2026-12-23")

    def test_previous_month_cohorts_not_overwritten(self):
        def read(a,b,s):
            return [dict(ptype="month",period=m,value=b.month) for m in ("2026-12","2027-01")]
        result = collect.monthly_points(self.day, dt.date(2027,1,1),lambda d:"book",read)
        self.assertEqual([p["value"] for p in result],[12,1])
