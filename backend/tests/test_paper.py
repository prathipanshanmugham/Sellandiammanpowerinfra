"""What leaves the app: PDFs, Excel and CSV. Dates in words, money that can be added up, no internal costs, no formulas from strangers."""
import io
from datetime import date

import pytest
from openpyxl import load_workbook

import pdf
from tests.test_rules import a_project, new


@pytest.fixture()
def boss(as_role):
    return as_role("director")


@pytest.fixture()
def paper(monkeypatch):
    """Everything written on the next PDFs, as (kind, content)."""
    seen = []
    for name in ("table", "meta", "totals", "h", "p"):
        real = getattr(pdf.Letterhead, name)

        def spy(self, *a, _real=real, _name=name, **kw):
            seen.append((_name, a))
            return _real(self, *a, **kw)
        monkeypatch.setattr(pdf.Letterhead, name, spy)
    return seen


def test_values_are_printed_the_way_people_write_them():
    said = {"2026-12-26": "26 Dec 2026", "2026-12-26T09:00": "26 Dec 2026, 9:00 am", "2026-12-26T12:35:00+00:00": "26 Dec 2026, 6:05 pm",
            "calibrated until 2026-12-14.": "calibrated until 14 Dec 2026.", "INV/2026-12-26": "INV/2026-12-26", 108.0: "108", 560000: "5,60,000", 0.05: "0.05",
            True: "Yes", None: "", "₹1,200 at ₹8/kWh": "Rs. 1,200 at Rs. 8/kWh", "₹/kWh": "Rs./kWh"}
    for v, want in said.items():
        assert pdf.said(v).replace("\xa0", " ") == want


def test_no_column_breaks_a_number():
    L = pdf.Letterhead("x")
    heads = ["Item", "Description", "Qty", "Rate", "Amount"]
    rows = [["Panel", "LT PCC panel 1600 A with ACB incomer, Form 3b, tested at works " * 3, "1", "12,85,000.00", "12,85,000.00"]]
    need, _ = L._sizes(heads, rows)
    for given in (None, [5, 80, 5, 5, 5]):
        w = L._widths(heads, rows, given)
        assert sum(w) == pytest.approx(L.pagesize[0] - 30 * pdf.mm)
        assert all(a >= b - 0.01 for a, b in zip(w, need))
    wide = [[f"{10 ** 7 + i:,}.00" for i in range(14)]]
    L.fit(["Column"] * 14, wide)
    assert L.pagesize[0] > L.pagesize[1]  # on its side


def test_an_estimate_on_paper_never_shows_our_cost(boss, paper):
    b = new(boss, "boqs", title="Printed estimate", notes="We can go down 4%", discount_pct=10,
            lines=[{"section": "supply", "description": "Panel", "qty": 2, "unit": "nos", "rate": 1000, "cost_rate": 640, "gst_rate": "18"}])
    r = boss.get(f"/e/boqs/{b['id']}/pdf")
    assert r.status_code == 200 and r.content[:4] == b"%PDF"
    heads = next(a[0] for n, a in paper if n == "table")
    assert "Rate" in heads and not [h for h in heads if "cost" in h.lower() or "margin" in h.lower()]
    everything = str(paper)
    assert "640" not in everything and "go down" not in everything
    sums = next(a[0] for n, a in paper if n == "totals")
    assert sums == [("Subtotal", 2000.0), ("Less discount", 200.0), ("Without GST", 1800.0), ("GST", 324.0), ("Total", 2124.0)]


def test_a_running_bill_adds_up_on_paper(boss, paper):
    p = a_project(boss, retention_pct=5)
    b = new(boss, "ra_bills", project_id=p["id"], period_to="2026-10-20", advance_recovery=500, tds_pct=2, retention_pct=5,
            lines=[{"description": "Cable laying", "unit": "m", "this_qty": 100, "rate": 100}])
    assert boss.get(f"/e/ra_bills/{b['id']}/pdf").status_code == 200
    sums = next(a[0] for n, a in paper if n == "totals")
    assert sums == [("Work done in this bill", 10000.0), ("Less retention", 500.0), ("Less advance recovered", 500.0), ("Less TDS", 200.0), ("GST", 1800.0), ("Net payable", 10600.0)]


def test_excel_gets_numbers_and_dates(boss):
    new(boss, "leads", name="=HYPERLINK(\"http://x\")", phone="9876500011", town="Erode")
    ws = load_workbook(io.BytesIO(boss.get("/e/leads/export/xlsx?cols=name,phone,created_at").content)).active
    risky = next(c for c in ws["A"] if str(c.value).startswith("=HYPERLINK"))
    assert risky.data_type == "s"  # a name typed on the website is text, not a formula
    assert isinstance(ws["C2"].value, date)
    text = boss.get("/e/leads/export/csv?cols=name,phone").content.decode("utf-8-sig")
    assert "'=HYPERLINK" in text and "'+9198" not in text  # a phone number stays as it is
    ws = load_workbook(io.BytesIO(boss.get("/reports/po_register?fmt=xlsx").content)).active
    heads = [c.value for c in ws[1]]
    total = heads.index("Total") + 1
    values = [ws.cell(n, total).value for n in range(2, ws.max_row + 1)]
    assert values and all(isinstance(v, (int, float)) for v in values)
    assert values[-1] == pytest.approx(sum(values[:-1]))  # the last row is the total


def test_calculator_report_says_money_once(app):
    import routes_public as RP
    from calc import engine as CALC
    assert RP.fmt_val({"value": 953711.0, "unit": "₹", "fmt": "inr"}) == "₹9,53,711"
    assert RP.fmt_val({"value": 9.28, "unit": "₹/kWh", "fmt": "2dp"}) == "₹9.28/kWh"
    assert RP.fmt_val({"value": 12000.0, "unit": "kWh"}) == "12,000 kWh"
    assert RP.calc_pdf(CALC.run("transformer-losses", {}), {})[:4] == b"%PDF"
