"""What the simplified screens rely on: names and reasons on approvals, counts for the tabs, "only mine", choosers that fill
in the rest of a form, boxes that only matter for some choices, and payslips that follow corrected days."""
import pytest

from tests.test_rules import a_project, a_store, act, an_item, client_of, get, new, ok, supplier


@pytest.fixture()
def boss(as_role):
    return as_role("director")


def test_an_approval_says_what_it_is_for(boss, as_role):
    p = a_project(boss, name="Approval words project")
    r = new(boss, "purchase_requests", project_id=p["id"], required_by="2027-01-10", lines=[{"item_id": an_item(boss, name="Words cable")["id"], "description": "Words cable", "qty": 1250, "unit": "m"}, {"description": "Lugs", "qty": 4, "unit": "nos"}])
    act(boss, "purchase_requests", r["id"], "submit")
    a = next(x for x in ok(as_role("admin").get("/approvals/inbox"))["to_decide"] if x["doc_id"] == r["id"])
    assert a["name"] == "Approval words project" and a["code"] == r["code"]
    assert a["about"] == "1,250 m Words cable and 1 more, needed by 10 Jan 2027"
    # the buttons are on the record too: for the person who may decide, not for the one who asked
    assert get(as_role("admin"), "purchase_requests", r["id"])["_approval"]["can_decide"] is True
    assert get(boss, "purchase_requests", r["id"])["_approval"]["can_decide"] is False


def test_an_approver_never_reads_a_hidden_margin(boss, as_role, run, db):
    import engine as ENG
    e = ENG.ent("boqs")
    doc = {"id": "x", "margin_pct": 9.5, "lines": []}
    assert run(ENG.about(e, [doc], {"role": "director"}))["x"] == "Margin 9.5%"
    hidden = next((r for r in ("site_engineer", "storekeeper", "technician") if "cost" in ENG.hidden_tags({"role": r})), None)
    assert hidden and run(ENG.about(e, [doc], {"role": hidden}))["x"] == ""


def test_tabs_count_only_what_the_person_may_open(boss, as_role):
    p = a_project(boss)
    new(boss, "rfis", project_id=p["id"], subject="Where does the panel go?", question="Where?", to="client")
    n = ok(boss.get(f"/e/projects/{p['id']}/children"))
    assert n["rfis"] == 1 and not n.get("dprs")
    assert as_role("client", portal=True).get(f"/e/projects/{p['id']}/children").status_code in (403, 404)


def test_only_mine(boss):
    me = ok(boss.get("/auth/me"))
    me = me.get("user") or me
    t = new(boss, "tasks", title="Mine to do", assigned_to=me["id"])
    other = next(u for u in ok(boss.get("/lookup/users")) if u["id"] != me["id"])
    x = new(boss, "tasks", title="Not mine to do", assigned_to=other["id"])
    ids = [r["id"] for r in ok(boss.get("/e/tasks?mine=1&size=200"))["items"]]
    assert t["id"] in ids and x["id"] not in ids


def test_a_chosen_record_fills_in_the_form(boss):
    c, v, p = client_of(boss, name="Filling client"), supplier(boss), None
    p = a_project(boss, c)
    it, st = an_item(boss), a_store(boss)
    r = new(boss, "purchase_requests", project_id=p["id"], store_id=st["id"], required_by="2027-02-01", lines=[{"item_id": it["id"], "description": it["name"], "qty": 10, "unit": "m"}])
    # the list stays light; the chosen one brings what it knows, with the names to show
    assert "fill" not in next(x for x in ok(boss.get("/lookup/purchase_requests?for=rfqs")) or [{}])
    one = ok(boss.get(f"/lookup/purchase_requests?for=purchase_orders&id={r['id']}"))[0]["fill"]
    assert one["project_id"] == p["id"] and one["delivery_by"] == "2027-02-01" and one["_refs"]["projects"][p["id"]] == p["name"]
    assert one["lines"][0]["rate"] == 100 and one["lines"][0]["gst_rate"] == "18"
    assert v["id"] in [x["id"] for x in ok(boss.get("/lookup/vendors?q=Rule test"))]


def test_a_project_can_use_the_main_store_and_only_materials_are_offered(boss):
    p, main = a_project(boss), a_store(boss, name="Main store for all")
    mine = a_store(boss, name="Store of this site", project_id=p["id"])
    elsewhere = a_store(boss, name="Store of another site", project_id=a_project(boss)["id"])
    got = {x["id"] for x in ok(boss.get(f"/lookup/stores?project_id={p['id']}&q=store"))}
    assert {main["id"], mine["id"]} <= got and elsewhere["id"] not in got
    work = an_item(boss, name="Laying zz cable", category="labour")
    goods = an_item(boss, name="Copper zz cable")
    ids = [x["id"] for x in ok(boss.get("/lookup/items?q=zz cable&for=purchase_requests"))]
    assert goods["id"] in ids and work["id"] not in ids
    assert work["id"] in [x["id"] for x in ok(boss.get("/lookup/items?q=zz cable&for=boqs"))]


def test_boxes_that_do_not_apply_are_not_asked_for(boss):
    st, p, it = a_store(boss), a_project(boss), an_item(boss)
    line = [{"item_id": it["id"], "qty": 1}]
    bad = boss.post("/e/material_moves", {"mtype": "issue", "date": "2026-12-01", "from_store_id": st["id"], "lines": line})
    assert bad.status_code == 422 and "project" in bad.json()["detail"].lower()
    assert new(boss, "material_moves", mtype="adjustment", date="2026-12-01", from_store_id=st["id"], lines=line)["code"]
    assert new(boss, "material_moves", mtype="return", date="2026-12-01", to_store_id=st["id"], project_id=p["id"], lines=line)["code"]


def test_corrected_days_work_out_the_payslip_again(boss, db, run):
    e = new(boss, "employees", name="Days test", monthly_ctc=31000, joined_on="2020-01-01")
    pay = ok(boss.post("/hr/payroll/generate", {"month": "2026-08", "employee_ids": [e["id"]]}))
    ln = pay["lines"][0]
    assert (ln["days_paid"], ln["gross"]) == (31, 31000)
    fixed = ok(boss.patch(f"/e/payroll_runs/{pay['id']}", {"lines": [{**ln, "days_paid": 29.5}]}))["lines"][0]
    assert (fixed["days_paid"], fixed["gross"], fixed["net"]) == (29.5, 29500, 29500)
    # an amount typed by hand in the same edit is kept
    typed = ok(boss.patch(f"/e/payroll_runs/{pay['id']}", {"lines": [{**fixed, "days_paid": 30, "gross": 30500}]}))["lines"][0]
    assert typed["gross"] == 30500
    r = boss.patch(f"/e/payroll_runs/{pay['id']}", {"lines": [{**typed, "days_paid": 33}]})
    assert r.status_code == 422 and "31 days" in r.json()["detail"]
    run(db.payroll_runs.delete_one({"id": pay["id"]}))


def test_every_kind_of_test_lists_its_readings():
    import catalog as C
    import registry as REG
    starts = REG.E["test_reports"]["starts"]["test_type"]
    assert set(starts) == {x["value"] for x in C.TEST_TYPES}
    keys = {f["k"] for f in REG.field("test_reports", "readings")["fields"]}
    for t, v in starts.items():
        assert v["readings"] and all(set(ln) <= keys and ln["point"] for ln in v["readings"]), t
