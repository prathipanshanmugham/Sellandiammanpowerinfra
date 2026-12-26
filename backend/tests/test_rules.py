"""Business rules and money: every test here is a mistake the app once made, or a control it must keep.

Today is fixed at 24 Oct 2026 (conftest). Records are made fresh in each test, so the sample data can change freely."""
import re
from datetime import date, timedelta

import pytest

T = "2026-10-24"


# ------------------------------------------------------------------ small builders
def ok(r, code=200):
    assert r.status_code == code, f"{r.status_code}: {r.text[:400]}"
    return r.json()


def new(c, key, **body):
    return ok(c.post(f"/e/{key}", body))


def act(c, key, rid, action, **body):
    return ok(c.post(f"/e/{key}/{rid}/action/{action}", body))


def get(c, key, rid):
    return ok(c.get(f"/e/{key}/{rid}"))


@pytest.fixture()
def boss(as_role):
    return as_role("director")


@pytest.fixture()
def acc(as_role):
    return as_role("accounts")


def client_of(boss, **kw):
    return new(boss, "accounts", name=kw.pop("name", "Rule test client"), **kw)


def supplier(boss, **kw):
    return new(boss, "vendors", name=kw.pop("name", "Rule test vendor"), **kw)


def an_item(boss, **kw):
    return new(boss, "items", **{"name": "Rule test cable", "unit": "m", "cost_rate": 100, "std_rate": 150, **kw})


def a_store(boss, **kw):
    return new(boss, "stores", name=kw.pop("name", "Rule test store"), **kw)


def a_project(boss, account=None, **kw):
    return new(boss, "projects", **{"name": "Rule test project", "account_id": (account or client_of(boss))["id"], "contract_value": 1000000, "start_date": "2026-09-01", "end_date": "2027-03-01", **kw})


def approve_as(asker, decider, key, rid):
    r = act(asker, key, rid, "submit")
    if r.get("status") == "approved":
        return r
    a = next(x for x in ok(decider.get("/approvals/inbox"))["to_decide"] if x["doc_id"] == rid)
    ok(decider.post(f"/approvals/{a['id']}/decide", {"decision": "approve"}))
    return get(asker, key, rid)


def invoice(acc, account, rate=100000, issue=True, **kw):
    inv = new(acc, "invoices", account_id=account["id"], date=kw.pop("date", "2026-10-01"), lines=[{"description": "Work", "qty": 1, "rate": rate, "gst_rate": "18"}], **kw)
    return act(acc, "invoices", inv["id"], "issue") if issue else inv


# ====================================================================== approvals
def test_amount_above_every_limit_still_needs_approval(as_role, boss, db, run):
    """The highest rule must catch amounts above every limit. Before, they were approved automatically."""
    from core import clear_settings_cache
    s = run(db.settings.find_one({"id": "company"}, {"_id": 0, "approval_rules": 1})) or {}
    run(db.settings.update_one({"id": "company"}, {"$set": {"approval_rules": [{"doc": "purchase_orders", "up_to": 500000, "roles": ["director"]},
                                                                               {"doc": "purchase_orders", "up_to": 100000, "roles": ["branch_manager"]}]}}))
    clear_settings_cache()
    try:
        p = as_role("purchase")
        v = supplier(boss)
        big = new(p, "purchase_orders", vendor_id=v["id"], date=T, lines=[{"description": "Panel", "qty": 1, "rate": 2000000}])
        assert act(p, "purchase_orders", big["id"], "submit")["status"] == "pending_approval"
        small = new(p, "purchase_orders", vendor_id=v["id"], date=T, lines=[{"description": "Lugs", "qty": 1, "rate": 5000}])
        a = act(p, "purchase_orders", small["id"], "submit")
        assert get(boss, "purchase_orders", a["id"])["_approval"]["approver_roles"] == ["branch_manager"]  # lowest limit first, whatever the order
    finally:
        run(db.settings.update_one({"id": "company"}, {"$set": {"approval_rules": s.get("approval_rules")}}))
        clear_settings_cache()


def test_changing_an_approved_amount_needs_a_new_approval(as_role, boss):
    p = as_role("purchase")
    v = supplier(boss)
    po = new(p, "purchase_orders", vendor_id=v["id"], date=T, lines=[{"description": "Cable tray", "qty": 10, "rate": 900}])
    assert approve_as(p, boss, "purchase_orders", po["id"])["status"] == "approved"
    # delivery date can still change
    assert ok(p.patch(f"/e/purchase_orders/{po['id']}", {"delivery_by": "2026-11-10"}))["status"] == "approved"
    # quantity or price goes back for approval
    changed = ok(p.patch(f"/e/purchase_orders/{po['id']}", {"lines": [{"description": "Cable tray", "qty": 1000, "rate": 900}]}))
    assert changed["status"] == "draft" and changed["total"] > 1000000
    approve_as(p, boss, "purchase_orders", po["id"])
    act(p, "purchase_orders", po["id"], "send")
    r = p.patch(f"/e/purchase_orders/{po['id']}", {"lines": [{"description": "Cable tray", "qty": 5000, "rate": 900}]})
    assert r.status_code == 409  # already with the vendor
    assert p.patch(f"/e/purchase_orders/{po['id']}", {"terms": "Unload at gate 2"}).status_code == 200


def test_cannot_submit_an_empty_document(as_role, boss):
    p = as_role("purchase")
    po = new(p, "purchase_orders", vendor_id=supplier(boss)["id"], date=T)
    assert p.post(f"/e/purchase_orders/{po['id']}/action/submit", {}).status_code == 422


def test_super_admin_sees_what_waits_for_approval(as_role, boss):
    p = as_role("purchase")
    po = new(p, "purchase_orders", vendor_id=supplier(boss)["id"], date=T, lines=[{"description": "Panel", "qty": 1, "rate": 400000}])
    act(p, "purchase_orders", po["id"], "submit")
    admin = as_role("admin")
    assert ok(admin.get("/dashboard"))["approvals"], "the number on the menu and the list on the dashboard must agree"


# ====================================================================== lists, exports, permissions
def test_exports_and_reports_are_not_cut_at_500_rows(boss, db, run):
    from core import new_id, now_iso
    run(db.tasks.insert_many([{"id": new_id(), "title": f"Bulk {n}", "status": "open", "created_at": now_iso(), "deleted": False} for n in range(620)]))
    try:
        r = boss.get("/e/tasks/export/csv", params={"q": "Bulk"})
        assert r.status_code == 200 and len(r.text.strip().splitlines()) == 621
    finally:
        run(db.tasks.delete_many({"title": {"$regex": "^Bulk "}}))


def test_site_engineer_sees_own_material_requests_but_cannot_order(as_role, boss):
    c = as_role("site")
    pid = ok(c.get("/e/projects"))["items"][0]["id"]
    pr = new(c, "purchase_requests", project_id=pid, required_by="2026-11-01", lines=[{"description": "Lugs", "qty": 4}])
    assert get(c, "purchase_requests", pr["id"])["code"] == pr["code"]
    assert any(x["id"] == pr["id"] for x in ok(c.get("/e/purchase_requests"))["items"])
    assert c.post("/e/purchase_orders", {"vendor_id": supplier(boss)["id"], "date": T}).status_code == 403
    assert c.post("/e/vendors", {"name": "Not allowed"}).status_code == 403
    assert "purchase_orders" not in ok(c.get("/meta"))["entities"]


def test_technician_can_write_and_open_a_test_report(as_role):
    c = as_role("technician")
    ins = ok(c.get("/lookup/instruments"))
    assert ins, "the instrument picker must work for a technician"
    tr = new(c, "test_reports", test_type="ir", equipment="Transformer T1", instrument_id=ins[0]["id"], date=T)
    assert get(c, "test_reports", tr["id"])["equipment"] == "Transformer T1"


@pytest.mark.parametrize("who,refs", [("store", ["items", "vendors", "projects", "stores", "cable_drums", "purchase_orders"]), ("site", ["projects", "items", "workers"]),
                                      ("purchase", ["items", "vendors", "projects", "stores"]), ("technician", ["accounts", "installed_assets", "items"]),
                                      ("service", ["accounts", "items", "projects"]), ("accounts", ["accounts", "vendors", "projects", "sc_bills"]), ("sales", ["accounts", "partners", "campaigns"]),
                                      ("safety", ["projects", "workers"]), ("qaqc", ["projects", "instruments"]), ("hr", ["employees", "projects"])])
def test_every_picker_works_for_the_people_who_need_it(as_role, who, refs):
    c = as_role(who)
    for ref in refs:
        r = c.get(f"/lookup/{ref}")
        assert r.status_code == 200, f"{who} can't pick from {ref}: {r.text}"
        assert all(set(x) <= {"id", "title", "sub", "fill"} for x in r.json())


def test_lookup_is_only_for_lists_the_role_can_use(as_role):
    assert as_role("sales").get("/lookup/employees").status_code == 403
    assert as_role("store").get("/lookup/leads").status_code == 403
    assert as_role("client", portal=True).get("/lookup/items").status_code == 403
    # cost prices stay hidden from roles that may not see them
    assert all("cost" not in (x.get("fill") or {}) for x in ok(as_role("site").get("/lookup/items")))


def test_director_cannot_take_over_the_super_admin_login(as_role, boss):
    admin = ok(as_role("admin").get("/auth/me"))["user"]
    assert boss.post(f"/users/{admin['id']}/link").status_code == 403
    assert boss.post(f"/users/{admin['id']}/reset-mfa").status_code == 403


def test_cover_while_on_leave_is_remembered(as_role, boss):
    me = ok(boss.get("/auth/me"))["user"]
    other = next(u for u in ok(boss.get("/users/lookup")) if u["id"] != me["id"])
    ok(boss.req("PUT", "/me/preferences", json={"notify_prefs": {"email": False}, "delegate_to": other["id"], "delegate_until": "2026-11-05"}))
    u = ok(boss.get("/auth/me"))["user"]
    assert u["delegate_to"] == other["id"] and u["delegate_until"] == "2026-11-05" and u["notify_prefs"]["email"] is False
    ok(boss.req("PUT", "/me/preferences", json={"notify_prefs": {"email": True}, "delegate_to": None, "delegate_until": None}))


# ====================================================================== dates, amounts, formats
@pytest.mark.parametrize("key,body", [
    ("leaves", {"from_date": "2026-11-10", "to_date": "2026-11-08"}), ("amc_contracts", {"title": "x", "price": 1, "start": "2026-11-10", "end": "2026-11-01"}),
    ("transfers", {"amount": -5, "date": T}), ("receipts", {"amount": 0, "date": T}), ("expenses", {"amount": -100, "date": T, "category": "fuel", "description": "x"})])
def test_wrong_dates_and_amounts_are_refused(boss, key, body):
    if key == "leaves":
        body["employee_id"] = ok(boss.get("/e/employees"))["items"][0]["id"]
    if key in ("amc_contracts", "receipts"):
        body["account_id"] = client_of(boss)["id"]
    if key == "transfers":
        a = ok(boss.get("/e/bank_accounts"))["items"]
        body.update(from_account=a[0]["id"], to_account=a[1]["id"])
    r = boss.post(f"/e/{key}", body)
    assert r.status_code == 422, r.text


def test_gstin_pan_and_percent_are_checked(boss):
    assert boss.post("/e/accounts", {"name": "Bad GSTIN", "gstin": "33AAACK1000A1Z0"}).status_code == 422
    assert ok(boss.post("/e/accounts", {"name": "Good GSTIN", "gstin": " 27aapfu0939f1zv "}))["gstin"] == "27AAPFU0939F1ZV"
    assert boss.post("/e/vendors", {"name": "Bad PAN", "pan": "12345"}).status_code == 422
    assert boss.post("/e/boqs", {"title": "x", "discount_pct": 140}).status_code == 422


def test_paise_are_not_lost_to_binary_rounding():
    from expr import round_half_up
    assert round_half_up(3.35 * 1.5, 2) == 5.03  # 5.025 exactly
    assert round_half_up(1.005, 2) == 1.01 and round_half_up(2.675, 2) == 2.68 and round_half_up(-2.675, 2) == -2.68


# ====================================================================== invoices, receipts, credit notes
def test_tax_invoice_number_fits_the_gst_rule(boss, acc, db, run):
    """CGST Rule 46: at most 16 characters, one running series. The number is given when the invoice is issued, so a deleted draft leaves no gap."""
    a = client_of(boss)
    d1 = invoice(acc, a, issue=False)
    assert d1["code"].startswith("DRAFT-")
    d2 = invoice(acc, a, issue=False)
    first = act(acc, "invoices", d2["id"], "issue")
    second = act(acc, "invoices", d1["id"], "issue")
    for x in (first, second):
        assert len(x["code"]) <= 16 and re.fullmatch(r"[A-Z1-9][A-Z0-9/-]{0,15}", x["code"]), x["code"]
    assert int(second["code"][-4:]) == int(first["code"][-4:]) + 1
    pro = invoice(acc, a, itype="proforma")
    assert "PI" in pro["code"]  # a proforma is not a tax invoice and does not use up its numbers
    third = invoice(acc, a)
    assert int(third["code"][-4:]) == int(second["code"][-4:]) + 1
    cn = new(acc, "credit_notes", invoice_id=third["id"], date=T, amount=1180, reason="Rate difference")
    assert len(cn["code"]) <= 16 and cn["code"] != third["code"]


def test_zero_credit_days_means_due_today(boss, acc):
    a = client_of(boss, credit_days=0)
    assert invoice(acc, a, date="2026-10-05")["due_date"] == "2026-10-05"
    assert invoice(acc, client_of(boss, credit_days=45), date="2026-10-05")["due_date"] == "2026-11-19"


def test_credit_note_reduces_what_the_client_owes(boss, acc):
    a = client_of(boss)
    inv = invoice(acc, a, 100000)  # 1,18,000
    cn = new(acc, "credit_notes", invoice_id=inv["id"], date=T, amount=11800, reason="Short supply")
    assert cn["account_id"] == a["id"] and cn["gst"] == 1800  # GST share worked out from the invoice
    after = get(acc, "invoices", inv["id"])
    assert after["credited"] == 11800 and after["balance"] == 106200 and after["status"] == "part_paid"
    assert acc.post("/e/credit_notes", {"invoice_id": inv["id"], "date": T, "amount": 106201, "reason": "Too much"}).status_code == 422
    row = next(r for r in ok(acc.get("/finance/receivables"))["rows"] if r["account_id"] == a["id"])
    assert row["total"] == 106200


def test_gst_summary_uses_credit_notes_and_only_checked_bills(boss, acc):
    before = ok(acc.get("/finance/gst", params={"month": "2026-08"}))["gstr3b"]
    inv = invoice(acc, client_of(boss), 100000, date="2026-08-10")
    new(acc, "credit_notes", invoice_id=inv["id"], date="2026-08-20", amount=11800, reason="Rate difference")
    v = supplier(boss)
    vb = new(acc, "vendor_bills", vendor_id=v["id"], bill_no="A-1", bill_date="2026-08-12", lines=[{"description": "Cable", "qty": 1, "rate": 10000, "gst_rate": "18"}])
    mid = ok(acc.get("/finance/gst", params={"month": "2026-08"}))
    assert round(mid["gstr3b"]["output_tax"] - before["output_tax"], 2) == 16200
    assert mid["gstr3b"]["itc_purchases"] == before["itc_purchases"]  # the bill is not checked yet
    assert mid["gstr3b"]["itc_waiting"] >= 1800 and mid["credit_notes"]
    act(acc, "vendor_bills", vb["id"], "verify")
    after = ok(acc.get("/finance/gst", params={"month": "2026-08"}))["gstr3b"]
    assert round(after["itc_purchases"] - before["itc_purchases"], 2) == 1800
    assert after["net_payable"] == round(after["output_tax"] - after["itc_purchases"] - after["itc_expenses"], 2)


def test_receipt_with_tds_is_counted_once(boss, acc):
    """TDS already left out of the amount to collect must not pay the next bill as well."""
    a = client_of(boss)
    first = invoice(acc, a, 100000, tds_expected=2000, date="2026-10-01")  # 1,16,000 to collect
    second = invoice(acc, a, 50000, date="2026-10-02")
    r = new(acc, "receipts", account_id=a["id"], date=T, amount=116000, tds=2000)
    assert get(acc, "invoices", first["id"])["balance"] == 0 and get(acc, "invoices", first["id"])["status"] == "paid"
    assert get(acc, "invoices", second["id"])["balance"] == 59000
    assert r["unapplied"] == 0
    # TDS the invoice did not expect does count as payment
    r2 = new(acc, "receipts", account_id=a["id"], date=T, amount=58000, tds=1000)
    assert get(acc, "invoices", second["id"])["status"] == "paid" and r2["unapplied"] == 0


def test_receipt_matching_is_checked_and_the_rest_stays_as_advance(boss, acc):
    a, other = client_of(boss), client_of(boss, name="Someone else")
    inv, theirs = invoice(acc, a, 10000), invoice(acc, other, 10000)
    base = {"account_id": a["id"], "date": T}
    assert acc.post("/e/receipts", {**base, "amount": 5000, "allocations": [{"invoice_id": inv["id"], "amount": 6000}]}).status_code == 422  # more than received
    assert acc.post("/e/receipts", {**base, "amount": 90000, "allocations": [{"invoice_id": inv["id"], "amount": 20000}]}).status_code == 422  # more than the bill
    assert acc.post("/e/receipts", {**base, "amount": 5000, "allocations": [{"invoice_id": theirs["id"], "amount": 5000}]}).status_code == 422  # another client's bill
    r = new(acc, "receipts", **base, amount=20000)
    assert r["applied"] == 11800 and r["unapplied"] == 8200
    row = [x for x in ok(acc.get("/finance/receivables"))["advances"] if x["account_id"] == a["id"]]
    assert row and row[0]["amount"] == 8200
    later = invoice(acc, a, 5000)
    m = act(acc, "receipts", r["id"], "match")
    assert get(acc, "invoices", later["id"])["status"] == "paid" and m["unapplied"] == 2300


def test_proforma_is_not_money_owed(boss, acc):
    a = client_of(boss)
    invoice(acc, a, 700000, itype="proforma")
    assert all(r["account_id"] != a["id"] for r in ok(acc.get("/finance/receivables"))["rows"])
    r = new(acc, "receipts", account_id=a["id"], date=T, amount=1000)
    assert r["unapplied"] == 1000


def test_ra_invoice_follows_the_certified_amount(as_role, boss, acc):
    """Retention, TDS and advance recovery are worked out on what the client certified, and all three come off the amount to collect."""
    p = a_project(boss, retention_pct=5, mobilisation_advance=100000, advance_recovery_pct=10)
    ra = new(boss, "ra_bills", project_id=p["id"], period_to=T, lines=[{"description": "Erection", "unit": "ls", "this_qty": 1, "rate": 400000}])
    assert ra["retention"] == 20000 and ra["advance_recovery"] == 40000 and ra["tds"] == 8000
    pm = as_role("admin")
    approve_as(boss, pm, "ra_bills", ra["id"])
    act(boss, "ra_bills", ra["id"], "submit_client")
    act(boss, "ra_bills", ra["id"], "certify", certified_amount=300000, certified_on=T)
    inv = new(acc, "invoices", account_id=p["account_id"], date=T, ra_bill_id=ra["id"])
    assert inv["subtotal"] == 300000 and inv["gst"] == 54000 and inv["retention"] == 15000 and inv["tds_expected"] == 6000 and inv["advance_adjusted"] == 40000
    assert inv["receivable"] == 354000 - 15000 - 6000 - 40000
    assert acc.post("/e/invoices", {"account_id": p["account_id"], "date": T, "ra_bill_id": ra["id"]}).status_code == 409  # billed once only
    inv = act(acc, "invoices", inv["id"], "issue")
    assert get(boss, "ra_bills", ra["id"])["status"] == "invoiced"
    act(boss, "invoices", inv["id"], "cancel", reason="Wrong date")
    back = get(boss, "ra_bills", ra["id"])
    assert back["status"] == "certified" and not back.get("invoice_id")


def test_retention_can_be_collected_later(boss, acc):
    a = client_of(boss)
    held0 = ok(acc.get("/finance/receivables"))["retention_held"]
    inv = invoice(acc, a, 100000, retention=5000)
    assert ok(acc.get("/finance/receivables"))["retention_held"] == round(held0 + 5000, 2)
    new(acc, "receipts", account_id=a["id"], date=T, amount=113000)
    paid = get(acc, "invoices", inv["id"])
    assert paid["status"] == "paid" and paid["balance"] == 0
    assert "release_retention" in [x["key"] for x in paid["_actions"]]
    due = act(acc, "invoices", inv["id"], "release_retention", due_date="2026-11-30")
    assert due["status"] == "part_paid" and due["balance"] == 5000 and due["due_date"] == "2026-11-30"
    assert ok(acc.get("/finance/receivables"))["retention_held"] == held0
    new(acc, "receipts", account_id=a["id"], date=T, amount=5000)
    done = get(acc, "invoices", inv["id"])
    assert done["status"] == "paid" and "release_retention" not in [x["key"] for x in done["_actions"]]


# ====================================================================== vendor bills and payments
def bill_for(acc, v, amount=100000, **kw):
    vb = new(acc, "vendor_bills", vendor_id=v["id"], bill_no=kw.pop("bill_no", f"B{abs(hash((v['id'], amount))) % 10 ** 8}"), bill_date="2026-10-02",
             lines=[{"description": "Goods", "qty": 1, "rate": amount, "gst_rate": "18"}], **kw)
    return act(acc, "vendor_bills", vb["id"], "verify")


def pay(acc, boss, **kw):
    p = new(acc, "vendor_payments", date=T, mode="neft", **kw)
    approve_as(acc, boss, "vendor_payments", p["id"])
    bank = ok(acc.get("/e/bank_accounts"))["items"][0]["id"]
    return act(acc, "vendor_payments", p["id"], "pay", reference="UTR1", bank_account_id=bank)


def test_tds_deducted_at_payment_clears_the_vendor_bill(boss, acc):
    v = supplier(boss)
    vb = bill_for(acc, v)
    pay(acc, boss, vendor_id=v["id"], vendor_bill_id=vb["id"], amount=116000, tds=2000)
    done = get(acc, "vendor_bills", vb["id"])
    assert done["status"] == "paid" and done["balance"] == 0


def test_tds_already_on_the_bill_is_not_counted_again(boss, acc):
    v = supplier(boss, name="Sub with TDS")
    vb = bill_for(acc, v, tds_pct=2)  # payable 1,16,000
    assert vb["payable"] == 116000
    pay(acc, boss, vendor_id=v["id"], vendor_bill_id=vb["id"], amount=100000, tds=2000)
    part = get(acc, "vendor_bills", vb["id"])
    assert part["status"] == "part_paid" and part["balance"] == 16000


def test_cannot_pay_more_than_the_bill(boss, acc):
    v = supplier(boss)
    vb = bill_for(acc, v, 10000)
    body = {"vendor_id": v["id"], "vendor_bill_id": vb["id"], "date": T}
    assert acc.post("/e/vendor_payments", {**body, "amount": 12000}).status_code == 422
    first = new(acc, "vendor_payments", **body, amount=8000)
    act(acc, "vendor_payments", first["id"], "submit")
    assert acc.post("/e/vendor_payments", {**body, "amount": 8000}).status_code == 422  # the first one is still on its way
    assert acc.post("/e/vendor_payments", {**body, "vendor_id": supplier(boss, name="Other")["id"], "amount": 100}).status_code == 422


def test_the_same_vendor_bill_cannot_be_entered_twice(boss, acc):
    v = supplier(boss)
    bill_for(acc, v, 5000, bill_no="INV/77")
    r = acc.post("/e/vendor_bills", {"vendor_id": v["id"], "bill_no": " inv/77", "bill_date": "2026-10-20", "lines": []})
    assert r.status_code == 409 and "already" in r.text
    assert acc.post("/e/vendor_bills", {"vendor_id": supplier(boss, name="Another")["id"], "bill_no": "INV/77", "bill_date": "2026-10-20"}).status_code == 200


def received_po(boss, store_c, item, qty=100, rate=100, grn_qty=None):
    v = supplier(boss)
    st = a_store(boss)
    po = new(boss, "purchase_orders", vendor_id=v["id"], date=T, store_id=st["id"], lines=[{"item_id": item["id"], "description": item["name"], "qty": qty, "rate": rate}])
    return v, st, po


def send_po(boss, admin, po):
    approve_as(boss, admin, "purchase_orders", po["id"])
    return act(boss, "purchase_orders", po["id"], "send")


def test_part_bills_match_the_purchase_order(as_role, boss, acc):
    store, admin = as_role("store"), as_role("admin")
    it = an_item(boss)
    v, st, po = received_po(boss, store, it)
    send_po(boss, admin, po)
    g = new(store, "grns", po_id=po["id"], vendor_id=v["id"], store_id=st["id"], date=T, lines=[{"item_id": it["id"], "received_qty": 100, "accepted_qty": 100}])
    act(store, "grns", g["id"], "post")
    line = lambda q, r=100: [{"description": it["name"], "qty": q, "rate": r}]  # noqa: E731
    one = new(acc, "vendor_bills", vendor_id=v["id"], po_id=po["id"], bill_no="P1", bill_date=T, lines=line(60))
    two = new(acc, "vendor_bills", vendor_id=v["id"], po_id=po["id"], bill_no="P2", bill_date=T, lines=line(40))
    three = new(acc, "vendor_bills", vendor_id=v["id"], po_id=po["id"], bill_no="P3", bill_date=T, lines=line(1))
    assert [one["match_status"], two["match_status"], three["match_status"]] == ["matched", "matched", "qty_mismatch"]
    dear = new(acc, "vendor_bills", vendor_id=v["id"], po_id=po["id"], bill_no="P4", bill_date=T, lines=line(0, 130))
    assert dear["match_status"] == "rate_mismatch"


def test_rate_is_compared_with_its_own_line(as_role, boss, acc):
    store, admin = as_role("store"), as_role("admin")
    a, b = an_item(boss, name="Cheap lug", unit="nos"), an_item(boss, name="Costly panel", unit="nos")
    v, st = supplier(boss), a_store(boss)
    po = new(boss, "purchase_orders", vendor_id=v["id"], date=T, store_id=st["id"], lines=[{"item_id": a["id"], "description": "Cheap lug", "qty": 10, "rate": 5}, {"item_id": b["id"], "description": "Costly panel", "qty": 1, "rate": 90000}])
    send_po(boss, admin, po)
    g = new(store, "grns", po_id=po["id"], vendor_id=v["id"], store_id=st["id"], date=T, lines=[{"item_id": a["id"], "received_qty": 10}, {"item_id": b["id"], "received_qty": 1}])
    act(store, "grns", g["id"], "post")
    vb = new(acc, "vendor_bills", vendor_id=v["id"], po_id=po["id"], bill_no="R1", bill_date=T, lines=[{"description": "Cheap lug", "qty": 10, "rate": 50}, {"description": "Costly panel", "qty": 1, "rate": 90000}])
    assert vb["match_status"] == "rate_mismatch"  # Rs 50 for a Rs 5 lug, though below the dearest line


def test_tds_report_has_every_deduction_once(boss, acc):
    q = {"frm": "2026-07-01", "to": "2026-07-31"}
    v = supplier(boss, name="Thangam Labour", pan="ABCPT1234K")  # individual: 1%
    vb = new(acc, "vendor_bills", vendor_id=v["id"], bill_no="T1", bill_date="2026-07-10", tds_pct=1, lines=[{"description": "Labour", "qty": 1, "rate": 100000}])
    assert all(r["vendor"] != "Thangam Labour" for r in ok(acc.get("/finance/tds", params=q))["deducted_by_us"])  # not checked yet
    act(acc, "vendor_bills", vb["id"], "verify")
    rows = [r for r in ok(acc.get("/finance/tds", params=q))["deducted_by_us"] if r["vendor"] == "Thangam Labour"]
    assert len(rows) == 1 and rows[0]["tds"] == 1000 and rows[0]["paid"] == 100000
    assert rows[0]["section"] == "393(1), code 1023" and rows[0]["deposit_by"] == "2026-08-07"


# ====================================================================== stores
def stocked(boss, qty=100, **kw):
    it, st = an_item(boss, **kw), a_store(boss)
    mm = new(boss, "material_moves", mtype="adjustment", from_store_id=st["id"], date="2026-10-01", lines=[{"item_id": it["id"], "qty": qty}])
    act(boss, "material_moves", mm["id"], "post")
    return it, st


def on_hand(c, it, st):
    return sum(r["qty"] for r in ok(c.get("/stores/stock", params={"item_id": it["id"]}))["rows"] if r["store_id"] == st["id"])


def test_two_lines_cannot_take_more_than_the_stock(boss):
    it, st = stocked(boss, 100)
    p = a_project(boss)
    mm = new(boss, "material_moves", mtype="issue", from_store_id=st["id"], project_id=p["id"], date=T, lines=[{"item_id": it["id"], "qty": 70}, {"item_id": it["id"], "qty": 70}])
    assert boss.post(f"/e/material_moves/{mm['id']}/action/post", {}).status_code == 422
    assert on_hand(boss, it, st) == 100  # nothing half-posted


def test_quantity_must_be_positive_and_returns_need_an_issue(boss):
    it, st = stocked(boss, 100)
    p = a_project(boss)
    base = {"project_id": p["id"], "date": T}
    neg = new(boss, "material_moves", mtype="issue", from_store_id=st["id"], **base, lines=[{"item_id": it["id"], "qty": -50}])
    assert boss.post(f"/e/material_moves/{neg['id']}/action/post", {}).status_code == 422
    back = new(boss, "material_moves", mtype="return", to_store_id=st["id"], **base, lines=[{"item_id": it["id"], "qty": 5}])
    assert boss.post(f"/e/material_moves/{back['id']}/action/post", {}).status_code == 422  # nothing was issued to this project
    out = new(boss, "material_moves", mtype="issue", from_store_id=st["id"], **base, lines=[{"item_id": it["id"], "qty": 20}])
    act(boss, "material_moves", out["id"], "post")
    act(boss, "material_moves", back["id"], "post")
    assert on_hand(boss, it, st) == 85
    minus = new(boss, "material_moves", mtype="adjustment", from_store_id=st["id"], date=T, lines=[{"item_id": it["id"], "qty": -500}])
    assert boss.post(f"/e/material_moves/{minus['id']}/action/post", {}).status_code == 422


def test_short_drum_does_not_half_post(as_role, boss, db, run):
    it, st = stocked(boss, 100)
    p = a_project(boss)
    dr = new(boss, "cable_drums", drum_no="DR-RULE", item_id=it["id"], initial_length=30, store_id=st["id"])
    mm = new(boss, "material_moves", mtype="issue", from_store_id=st["id"], project_id=p["id"], date=T, lines=[{"item_id": it["id"], "qty": 10}, {"item_id": it["id"], "qty": 50, "drum_id": dr["id"]}])
    assert boss.post(f"/e/material_moves/{mm['id']}/action/post", {}).status_code == 422
    assert on_hand(boss, it, st) == 100 and get(boss, "cable_drums", dr["id"])["remaining_length"] == 30


def test_no_over_receipt_by_splitting_lines_or_drafts(as_role, boss):
    store, admin = as_role("store"), as_role("admin")
    it = an_item(boss)
    v, st, po = received_po(boss, store, it, qty=100)
    send_po(boss, admin, po)
    base = {"po_id": po["id"], "vendor_id": v["id"], "store_id": st["id"], "date": T}
    assert store.post("/e/grns", {**base, "lines": [{"item_id": it["id"], "received_qty": 60}, {"item_id": it["id"], "received_qty": 60}]}).status_code == 422
    a = new(store, "grns", **base, lines=[{"item_id": it["id"], "received_qty": 100}])
    b = new(store, "grns", **base, lines=[{"item_id": it["id"], "received_qty": 100}])
    act(store, "grns", a["id"], "post")
    assert store.post(f"/e/grns/{b['id']}/action/post", {}).status_code == 422
    assert on_hand(boss, it, st) == 100
    assert get(boss, "purchase_orders", po["id"])["status"] == "received"


def test_items_that_ran_out_are_on_the_reorder_list(boss):
    it, st = stocked(boss, 10, name="Ran out lug", min_stock=5)
    mm = new(boss, "material_moves", mtype="scrap", from_store_id=st["id"], date=T, lines=[{"item_id": it["id"], "qty": 10}])
    act(boss, "material_moves", mm["id"], "post")
    never = an_item(boss, name="Never bought gland", min_stock=20)
    rows = ok(boss.get("/stores/stock", params={"low": True}))["rows"]
    names = {r["item"]: r["qty"] for r in rows}
    assert names.get("Ran out lug") == 0 and names.get("Never bought gland") == 0, never["id"]


# ====================================================================== buying
def test_part_quote_is_not_the_lowest_and_award_keeps_quantities(boss):
    a, b = supplier(boss, name="Full quote"), supplier(boss, name="Half quote")
    rfq = new(boss, "rfqs", vendor_ids=[a["id"], b["id"]], lines=[{"description": "Cable", "qty": 100, "unit": "m"}, {"description": "Panel", "qty": 1, "unit": "nos"}])
    act(boss, "rfqs", rfq["id"], "send")
    full = new(boss, "vendor_quotes", rfq_id=rfq["id"], vendor_id=a["id"], lines=[{"description": "Cable", "qty": 100, "rate": 200}, {"description": "Panel", "qty": 1, "rate": 50000}])
    new(boss, "vendor_quotes", rfq_id=rfq["id"], vendor_id=b["id"], lines=[{"description": "Cable", "rate": 190}, {"description": "Panel"}])
    cmp_ = ok(boss.get(f"/rfqs/{rfq['id']}/comparison"))
    ranks = {t["vendor"]: (t["rank"], t["missing"], t["total"]) for t in cmp_["totals"]}
    assert ranks["Full quote"] == ("L1", 0, 70000) and ranks["Half quote"][0] is None and ranks["Half quote"][1] == 1 and ranks["Half quote"][2] == 19000
    po = ok(boss.post(f"/rfqs/{rfq['id']}/award", {"quote_id": full["id"]}))
    assert [(x["qty"], x["unit"]) for x in po["lines"]] == [(100, "m"), (1, "nos")] and po["subtotal"] == 70000
    assert boss.post(f"/rfqs/{rfq['id']}/award", {"quote_id": full["id"]}).status_code == 409


# ====================================================================== projects
def test_defects_liability_ends_on_the_real_last_day(boss):
    p = a_project(boss, start_date="2026-01-05", end_date="2026-06-01", actual_end="2026-06-30", dlp_months=12)
    assert p["dlp_until"] == "2027-06-30"
    assert a_project(boss, start_date="2026-01-05", end_date="2026-06-01", actual_end="2026-08-31", dlp_months=6)["dlp_until"] == "2027-02-28"


def test_project_value_and_billing(as_role, boss, acc):
    p = a_project(boss, contract_value=1000000)
    ms = new(boss, "milestones", project_id=p["id"], name="All work", weight_pct=100, planned_start="2026-09-01", planned_end="2026-12-30", percent=50)
    vo = new(boss, "variations", project_id=p["id"], title="Extra earth pits", lines=[{"description": "Pit", "qty": 10, "rate": 20000}])
    approve_as(boss, as_role("admin"), "variations", vo["id"])
    act(boss, "variations", vo["id"], "send")
    n = ok(boss.get(f"/projects/{p['id']}/hub"))["numbers"]
    assert n["contract_value"] == 1000000 and n["approved_variations"] == 0
    act(boss, "variations", vo["id"], "client_approve")
    invoice(acc, {"id": p["account_id"]}, 300000, project_id=p["id"])  # billed directly, without an RA bill
    invoice(acc, {"id": p["account_id"]}, 900000, project_id=p["id"], itype="proforma")
    n = ok(boss.get(f"/projects/{p['id']}/hub"))["numbers"]
    assert n["contract_value"] == 1200000 and n["approved_variations"] == 200000
    assert n["earned_value"] == 600000 and n["billed"] == 300000 and n["over_under_billed"] == -300000
    ok(boss.req("DELETE", f"/e/milestones/{ms['id']}", params={"reason": "Wrong plan"}))
    assert get(boss, "projects", p["id"])["percent_complete"] == 0


def test_labour_is_counted_once(as_role, boss):
    p = a_project(boss)
    con = supplier(boss, name="Labour contractor", vtype="labour_contractor")
    own = new(boss, "workers", name="Own man", daily_wage=800)
    theirs = new(boss, "workers", name="Their man", daily_wage=900, contractor_id=con["id"])
    base = {"project_id": p["id"], "date": "2026-10-20"}
    new(boss, "labour_attendance", **base, worker_id=own["id"], present="present", ot_hours=2)
    new(boss, "labour_attendance", **base, worker_id=theirs["id"], present="present")
    assert boss.post("/e/labour_attendance", {**base, "worker_id": own["id"], "present": "present"}).status_code == 409  # one full day only
    n = ok(boss.get(f"/projects/{p['id']}/hub"))["numbers"]
    assert n["cost_breakup"]["labour"] == 800 + 2 * 100 * 2  # overtime at twice the hourly wage; the contractor's man is paid through his bill


def test_deleting_a_running_bill_frees_its_measurements(boss):
    p = a_project(boss)
    mb = new(boss, "mb_entries", project_id=p["id"], date="2026-10-10", description="Cable laying", nos=1, length=40, unit="m", rate=100)
    act(boss, "mb_entries", mb["id"], "check")
    ra = ok(boss.post(f"/projects/{p['id']}/ra-from-mb", {}))
    assert get(boss, "mb_entries", mb["id"])["ra_bill_id"] == ra["id"]
    ok(boss.req("DELETE", f"/e/ra_bills/{ra['id']}", params={"reason": "Wrong period"}))
    assert not get(boss, "mb_entries", mb["id"]).get("ra_bill_id")
    again = ok(boss.post(f"/projects/{p['id']}/ra-from-mb", {}))
    assert again["gross"] == 4000


def test_running_bill_numbers_never_repeat(boss):
    p = a_project(boss)
    mk = lambda: new(boss, "ra_bills", project_id=p["id"], period_to=T, lines=[{"description": "Work", "this_qty": 1, "rate": 10}])  # noqa: E731
    one, two, three = mk(), mk(), mk()
    ok(boss.req("DELETE", f"/e/ra_bills/{one['id']}", params={"reason": "Mistake"}))
    assert [two["bill_no"], three["bill_no"], mk()["bill_no"]] == [2, 3, 4]


def test_subcontract_bill_stays_within_the_work_order(as_role, boss):
    v = supplier(boss, name="Sub", vtype="subcontractor")
    p = a_project(boss)
    wo = new(boss, "work_orders", vendor_id=v["id"], project_id=p["id"], scope="Laying", retention_pct=10, tds_pct=2, lines=[{"description": "Cable laying", "unit": "m", "qty": 100, "rate": 50}])
    mk = lambda q: boss.post("/e/sc_bills", {"work_order_id": wo["id"], "vendor_id": v["id"], "period_to": T, "lines": [{"description": "Cable laying", "unit": "m", "this_qty": q, "rate": 50}]})  # noqa: E731
    b = ok(mk(70))
    assert b["retention_pct"] == 10 and b["tds_pct"] == 2 and b["net"] == 3500 - 350 - 70  # terms come from the work order
    assert mk(40).status_code == 422
    assert ok(mk(30))["lines"][0]["prev_qty"] == 70


# ====================================================================== service
@pytest.mark.parametrize("start,end,visits", [("2026-11-01", "2027-10-31", 4), ("2026-11-01", "2027-04-30", 2), ("2026-11-01", "2028-04-30", 6)])
def test_amc_visits_follow_the_length_of_the_contract(boss, db, run, start, end, visits):
    amc = new(boss, "amc_contracts", account_id=client_of(boss)["id"], title="AMC", price=50000, visits_per_year=4, start=start, end=end)
    act(boss, "amc_contracts", amc["id"], "activate")
    days = sorted(j["scheduled_on"] for j in run(db.pm_jobs.find({"amc_id": amc["id"]}, {"_id": 0}).to_list(50)))
    assert len(days) == visits and days[0] >= start and days[-1] <= end


def test_amc_renewal_makes_next_years_draft(boss, db, run):
    amc = new(boss, "amc_contracts", account_id=client_of(boss)["id"], title="AMC to renew", price=50000, visits_per_year=2, start="2025-11-01", end="2026-10-31")
    act(boss, "amc_contracts", amc["id"], "activate")
    act(boss, "amc_contracts", amc["id"], "renew")
    nxt = run(db.amc_contracts.find_one({"renewed_from": amc["id"]}, {"_id": 0}))
    assert nxt["status"] == "draft" and nxt["start"] == "2026-11-01" and nxt["end"] == "2027-10-31" and nxt["price"] == 50000


def test_a_late_reply_stays_late(boss, db, run):
    from core import now
    t = new(boss, "tickets", account_id=client_of(boss)["id"], title="Trip on incomer", priority="urgent")
    run(db.tickets.update_one({"id": t["id"]}, {"$set": {"respond_by": (now() - timedelta(hours=3)).isoformat()}}))
    assert act(boss, "tickets", t["id"], "start")["sla_breached"] is True
    done = act(boss, "tickets", t["id"], "resolve", resolution="Reset")
    assert done["sla_breached"] is True


def test_time_waiting_for_the_customer_is_not_held_against_us(boss, db, run):
    from core import now
    t = new(boss, "tickets", account_id=client_of(boss)["id"], title="Need shutdown", priority="urgent")
    act(boss, "tickets", t["id"], "start")
    before = get(boss, "tickets", t["id"])["restore_by"]
    act(boss, "tickets", t["id"], "wait")
    run(db.tickets.update_one({"id": t["id"]}, {"$set": {"waiting_since": (now() - timedelta(hours=30)).isoformat()}}))
    after = act(boss, "tickets", t["id"], "start")
    from datetime import datetime
    moved = (datetime.fromisoformat(after["restore_by"]) - datetime.fromisoformat(before)).total_seconds() / 3600
    assert 29.9 < moved < 30.1 and after["sla_breached"] is False


# ====================================================================== sales
def test_first_response_deadline_is_stored_in_utc(boss):
    ld = new(boss, "leads", name="Deadline", phone="9876511111")
    assert ld["response_due_at"].endswith("+00:00"), ld["response_due_at"]


def test_won_date_is_the_day_it_was_won(boss, db, run):
    ld = new(boss, "leads", name="Winner", phone="9876522222")
    won = ok(boss.patch(f"/e/leads/{ld['id']}", {"stage": "won"}))
    assert won["won_at"]
    run(db.leads.update_one({"id": ld["id"]}, {"$set": {"won_at": "2026-05-10T05:00:00+00:00"}}))
    ok(boss.patch(f"/e/leads/{ld['id']}", {"message": "A later note"}))
    assert get(boss, "leads", ld["id"])["won_at"] == "2026-05-10T05:00:00+00:00"


def test_converted_lead_counts_as_order_intake(boss, db, run):
    ld = new(boss, "leads", name="Convert me", phone="9876533333", company="Convert Mills", value=500000)
    out = ok(boss.post(f"/crm/leads/{ld['id']}/convert", {}))
    assert get(boss, "projects", out["project_id"])["wo_date"] == T


def test_day_filters_use_indian_time(boss, db, run):
    ld = new(boss, "leads", name="Early bird", phone="9876544444")
    run(db.leads.update_one({"id": ld["id"]}, {"$set": {"created_at": "2026-03-09T20:30:00+00:00"}}))  # 2 am on 10 March in India
    q = lambda d: [x["id"] for x in ok(boss.get("/e/leads", params={"from": d, "to": d, "date_field": "created_at"}))["items"]]  # noqa: E731
    assert ld["id"] in q("2026-03-10") and ld["id"] not in q("2026-03-09")


# ====================================================================== people and pay
def staffer(boss, **kw):
    return new(boss, "employees", **{"name": "Pay test", "joined_on": "2024-01-01", "monthly_ctc": 30000, "pf": True, "esi": True, "pt": True, **kw})


@pytest.fixture()
def payroll(boss, db, run):
    """Runs payroll for a month for the given people only, with PF, ESI and PT switched on."""
    from core import clear_settings_cache
    run(db.settings.update_one({"id": "company"}, {"$set": {"payroll_statutory": {"pf": True, "esi": True, "pt": True, "tds": True}}}))
    clear_settings_cache()
    made = []

    def go(month, people):
        ids = {p["id"] for p in people}
        r = ok(boss.post("/hr/payroll/generate", {"month": month, "employee_ids": sorted(ids)}))
        made.append(r["id"])
        return r, {ln["employee_id"]: ln for ln in r["lines"]}
    yield go
    run(db.payroll_runs.delete_many({"id": {"$in": made}}))
    run(db.settings.update_one({"id": "company"}, {"$set": {"payroll_statutory": {"pf": False, "esi": False, "pt": False, "tds": False}}}))
    clear_settings_cache()


def test_pf_ceiling_follows_the_date(boss, payroll):
    e = staffer(boss, monthly_ctc=60000, basic=30000)
    assert payroll("2026-08", [e])[1][e["id"]]["pf"] == 1800  # 12% of 15,000
    assert payroll("2026-09", [e])[1][e["id"]]["pf"] == 2360  # 16 days at 15,000 and 14 days at 25,000
    assert payroll("2026-10", [e])[1][e["id"]]["pf"] == 3000  # 12% of 25,000 from 17 Sep 2026


def test_professional_tax_is_on_half_yearly_income(boss, payroll):
    low, mid = staffer(boss, monthly_ctc=3000), staffer(boss, monthly_ctc=15000)
    lines = payroll("2026-10", [low, mid])[1]
    assert lines[low["id"]]["pt"] == 0 and lines[mid["id"]]["pt"] == 208  # 90,000 in six months is in the top band
    assert payroll("2026-09", [mid])[1][mid["id"]]["pt"] == 210  # the odd rupees come in September: 1,250 in all


def test_unpaid_leave_basic_and_esi(boss, payroll, db, run):
    e = staffer(boss, monthly_ctc=31000)  # no basic given: half of the salary
    f = staffer(boss, monthly_ctc=22000)
    from core import new_id, now_iso
    leave = lambda emp, a, b: run(db.leaves.insert_one({"id": new_id(), "employee_id": emp["id"], "ltype": "unpaid", "from_date": a, "to_date": b, "days": 99, "status": "approved", "created_at": now_iso(), "deleted": False}))  # noqa: E731
    leave(e, "2026-07-27", "2026-08-05")  # ten days, five of them in August
    leave(f, "2026-08-03", "2026-08-07")
    lines = payroll("2026-08", [e, f])[1]
    a = lines[e["id"]]
    assert a["days_paid"] == 26 and a["gross"] == 26000
    assert a["pf"] == round(26000 / 2 * 0.12)  # half of what was earned, not cut twice
    assert lines[f["id"]]["esi"] == 0  # 22,000 a month is above the limit even when five unpaid days bring it to 18,452


def test_joiners_are_paid_from_the_day_they_join(boss, payroll):
    e = staffer(boss, monthly_ctc=31000, joined_on="2026-08-17")
    ln = payroll("2026-08", [e])[1][e["id"]]
    assert ln["days_paid"] == 15 and ln["gross"] == 15000


def test_salary_advance_is_recovered_and_closed(as_role, boss, payroll):
    admin = as_role("admin")
    e = staffer(boss, monthly_ctc=20000, pf=False, esi=False, pt=False)
    adv = new(boss, "advances", employee_id=e["id"], date="2026-07-20", amount=5000, monthly_recovery=3000)
    approve_as(boss, admin, "advances", adv["id"])

    def month(m):
        r, lines = payroll(m, [e])
        approve_as(boss, admin, "payroll_runs", r["id"])
        act(boss, "payroll_runs", r["id"], "pay", paid_from=ok(boss.get("/e/bank_accounts"))["items"][0]["id"])
        return lines[e["id"]]["advance"]
    assert month("2026-08") == 3000
    assert get(boss, "advances", adv["id"])["recovered"] == 3000
    assert month("2026-09") == 2000
    done = get(boss, "advances", adv["id"])
    assert done["recovered"] == 5000 and done["status"] == "closed"
    assert month("2026-10") == 0


def test_nobody_is_paid_twice_for_a_month(boss, payroll):
    e = staffer(boss)
    payroll("2026-08", [e])
    assert boss.post("/hr/payroll/generate", {"month": "2026-08", "employee_ids": [e["id"]]}).status_code == 409


def test_paid_salary_comes_out_of_the_bank(as_role, boss, payroll):
    admin = as_role("admin")
    bank = new(boss, "bank_accounts", name="Salary account", opening_balance=100000)
    e = staffer(boss, monthly_ctc=20000, pf=False, esi=False, pt=False)
    r, _ = payroll("2026-08", [e])
    approve_as(boss, admin, "payroll_runs", r["id"])
    act(boss, "payroll_runs", r["id"], "pay", paid_from=bank["id"])
    row = next(a for a in ok(boss.get("/finance/balances"))["accounts"] if a["id"] == bank["id"])
    assert row["balance"] == 80000


def test_payslip_is_private(as_role, boss, db, run):
    c = as_role("site")
    me = ok(c.get("/hr/me"))
    slip = me["payslips"][0]
    r = c.get(f"/hr/payslip/{slip['run_id']}")
    assert r.status_code == 200 and r.content[:4] == b"%PDF"
    other = run(db.employees.find_one({"id": {"$ne": me["employee"]["id"]}}, {"_id": 0}))
    assert c.get(f"/hr/payslip/{slip['run_id']}", params={"employee_id": other["id"]}).status_code == 403


def test_late_check_in_is_flagged_for_review(boss):
    e = staffer(boss)
    late = new(boss, "attendance", employee_id=e["id"], date="2026-10-20", check_in="2026-10-20T10:20:00+05:30", check_out="2026-10-20T18:30:00+05:30")
    fine = new(boss, "attendance", employee_id=e["id"], date="2026-10-21", check_in="2026-10-21T09:40:00+05:30", check_out="2026-10-21T18:30:00+05:30")
    assert late["flag"] == "late" and not fine["flag"]


# ====================================================================== owner's view
def test_ceo_view_by_branch_keeps_costs_and_safety(boss, acc, db, run):
    br = {b["code"]: b["id"] for b in ok(boss.get("/branches/all"))}
    p = a_project(boss, branch_id=br["ERD"])
    new(boss, "incidents", project_id=p["id"], occurred_at="2026-10-20T10:00", kind="lti", description="Fall from ladder")
    all_ = ok(boss.get("/ceo"))["safety"]["recordable"]
    erd = ok(boss.get("/ceo", params={"branch": br["ERD"]}))["safety"]["recordable"]
    cbe = ok(boss.get("/ceo", params={"branch": br["CBE"]}))["safety"]["recordable"]
    assert erd >= 1 and all_ >= erd and cbe == 0


def test_payables_in_the_ceo_view_include_subcontractors(boss, acc):
    ceo = {k["key"]: k["value"] for k in ok(boss.get("/ceo"))["kpis"]}
    assert ceo["payables"] == ok(boss.get("/finance/payables"))["total"]


def test_money_reports_follow_the_branch_picker(boss):
    br = {b["code"]: b["id"] for b in ok(boss.get("/branches/all"))}
    whole = ok(boss.get("/finance/pnl", params={"frm": "2026-04-01", "to": T}))["income"]
    parts = [ok(boss.get("/finance/pnl", params={"frm": "2026-04-01", "to": T}, headers={"X-Branch": b}))["income"] for b in br.values()]
    assert all(x <= whole for x in parts) and any(x < whole for x in parts)


def test_profit_leaves_out_gst_and_tax_payments(as_role, boss):
    q = {"frm": "2026-06-01", "to": "2026-06-30"}
    before = ok(boss.get("/finance/pnl", params=q))["costs"]["expenses"]
    for body in ({"category": "tools", "amount": 11800, "gst": 1800, "description": "Drill"}, {"category": "tax_payment", "amount": 50000, "description": "GST for May"}):
        e = new(boss, "expenses", date="2026-06-15", **body)
        approve_as(boss, as_role("admin"), "expenses", e["id"])
    assert round(ok(boss.get("/finance/pnl", params=q))["costs"]["expenses"] - before, 2) == 10000


def test_scheduler_marks_what_time_has_passed(boss, db, run):
    import scheduler
    a = client_of(boss)
    bg = new(boss, "bank_guarantees", kind="pbg", bank="SBI", bg_no="BG-OLD", amount=1000, valid_until="2026-10-01")  # no claim date given
    job = new(boss, "pm_jobs", account_id=a["id"], scheduled_on="2026-09-20")
    e = staffer(boss)
    att = new(boss, "attendance", employee_id=e["id"], date="2026-10-23", check_in="2026-10-23T09:30:00+05:30")
    run(db.attendance.update_one({"id": att["id"]}, {"$set": {"flag": ""}}))
    ld = new(boss, "leads", name="Back from hold", phone="9876555555")
    run(db.leads.update_one({"id": ld["id"]}, {"$set": {"stage": "on_hold", "hold_until": "2026-10-20", "probability": 5}}))
    run(scheduler.status_jobs())
    run(scheduler.lead_jobs())
    assert get(boss, "bank_guarantees", bg["id"])["status"] == "expired"
    assert get(boss, "pm_jobs", job["id"])["status"] == "missed"
    assert get(boss, "attendance", att["id"])["flag"] == "no_checkout"
    back = get(boss, "leads", ld["id"])
    assert back["stage"] == "contacted" and back["probability"] == 10


def test_the_apps_own_marks_stay_out_of_the_careers_list(boss, run, db):
    import migrate
    import scheduler
    before = ok(boss.get("/e/jobs"))["total"]
    run(db.jobs.insert_one({"_id": "expiry:2026-10-01", "at": "2026-10-01T03:00:00+00:00"}))  # where older versions kept them
    run(migrate.migrate())
    assert run(scheduler.ran_today("a test job")) is False and run(scheduler.ran_today("a test job")) is True
    assert ok(boss.get("/e/jobs"))["total"] == before
    assert run(db.run_marks.find_one({"_id": "expiry:2026-10-01"}))
