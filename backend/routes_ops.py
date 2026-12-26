"""Operations helpers: project hub (P&L, S-curve, under/over-billing), RA bills from the measurement book, handover pack,
RFQ comparison and award, stock and drums, material reconciliation, service desk, attendance check-in, payroll,
finance views (balances, ageing, GST, TDS, P&L, cash flow, credit report), expiry calendar and Tally export."""
import calendar
from datetime import date, datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

import engine as ENG
import hooks as H
import statutory as ST
from catalog import label_of
from core import (db, require, staff_user, current_user, can, today_ist, money, audit, get_settings, branch_filter, allowed_branches, IST, REQ_BRANCH, ist_day)
from hooks import hook, num
from pdf import Letterhead, ind, rs

router = APIRouter()
POSTED_RA = ("approved", "submitted", "certified", "invoiced", "paid")
CERTIFIED_RA = ("certified", "invoiced", "paid")
# money the company has really invoiced: a proforma is only a request
LIVE_INVOICE = {"status": {"$in": ["issued", "part_paid", "paid"]}, "itype": {"$ne": "proforma"}}
CHECKED_BILL = {"status": {"$in": ["verified", "part_paid", "paid"]}}
SPENT = {"status": {"$in": ["approved", "reimbursed"]}}


def d(x):
    return date.fromisoformat(str(x)[:10]) if x else None


async def _rows(coll, q, *fields):
    return await db[coll].find({**q, "deleted": {"$ne": True}}, {"_id": 0, **{f: 1 for f in fields}}).to_list(100000)


async def _sum(coll, q, field):
    return round(sum(num(r.get(field)) for r in await _rows(coll, q, field)), 2)


def without_gst(rows):
    """Total of amounts that were entered with GST in them (expenses, credit notes)."""
    return round(sum(num(r.get("amount")) - num(r.get("gst")) for r in rows), 2)


async def expense_cost(q):
    """What expenses cost the company: without the GST that comes back as credit, and without tax payments (those are not a cost)."""
    return without_gst(await _rows("expenses", {**q, **SPENT, "category": {"$ne": "tax_payment"}}, "amount", "gst"))


def scope(user, branch=""):
    """Branch filter for the money reports: the branch asked for, or the one picked at the top of the screen."""
    if branch and branch != "all":
        REQ_BRANCH.set(branch)
    return branch_filter(user)


# ====================================================================== project hub
def planned_percent(p, milestones, on=None):
    """How far the plan says the project should be on a day: from the milestones and their weights, or straight-line over the
    project's dates when there are no milestones. None when there is no plan at all."""
    on = on or today_ist()

    def share(a, b):
        a, b = d(a), d(b)
        if not a or not b or on < a:
            return 0.0
        return min(((on - a).days + 1) / max((b - a).days + 1, 1), 1.0)
    dated = [m for m in milestones if m.get("planned_start") and m.get("planned_end")]
    if dated:
        w = [num(m.get("weight_pct")) for m in dated]
        if not sum(w):
            w = [1.0] * len(dated)
        return round(sum(x * share(m["planned_start"], m["planned_end"]) for x, m in zip(w, dated)) / sum(w) * 100, 1)
    if p.get("start_date") and p.get("end_date"):
        return round(share(p["start_date"], p["end_date"]) * 100, 1)
    return None


async def labour_cost(pid):
    """Wages of our own workers from the attendance register (a contractor's workers are paid through his bill), with overtime at
    twice the hourly wage. If wages were entered as expenses instead, the higher of the two counts, never both."""
    rows = await _rows("labour_attendance", {"project_id": pid}, "worker_id", "present", "ot_hours")
    own = {w["id"]: num(w.get("daily_wage")) for w in await db.workers.find({"id": {"$in": list({r["worker_id"] for r in rows})}, "contractor_id": {"$in": [None, ""]}},
                                                                            {"_id": 0, "id": 1, "daily_wage": 1}).to_list(5000)}
    day = {"present": 1.0, "half_day": 0.5}
    attended = sum(own.get(r["worker_id"], 0) * (day.get(r.get("present"), 0) + num(r.get("ot_hours")) / 8 * 2) for r in rows)
    paid = without_gst(await _rows("expenses", {"project_id": pid, "category": "wages", **SPENT}, "amount", "gst"))
    return round(max(attended, paid), 2)


async def project_numbers(p):
    pid = p["id"]
    ras = await _rows("ra_bills", {"project_id": pid, "status": {"$in": list(POSTED_RA)}}, "status", "gross", "certified_amount", "retention", "retention_pct")
    # a running bill counts at what the client certified, once he has
    value = lambda b: (num(b.get("certified_amount")) if b["status"] in CERTIFIED_RA else 0) or num(b.get("gross"))  # noqa: E731
    invs = await _rows("invoices", {"project_id": pid, **LIVE_INVOICE}, "ra_bill_id", "subtotal", "paid", "retention", "retention_released")
    credited = without_gst(await _rows("credit_notes", {"project_id": pid}, "amount", "gst"))
    billed = round(sum(value(b) for b in ras) + sum(num(i.get("subtotal")) for i in invs if not i.get("ra_bill_id")) - credited, 2)
    certified = round(sum(value(b) for b in ras if b["status"] in CERTIFIED_RA), 2)
    invoiced = round(sum(num(i.get("subtotal")) for i in invs) - credited, 2)
    received = round(sum(num(i.get("paid")) for i in invs), 2)
    retention = round(sum(max(num(i.get("retention")) - num(i.get("retention_released")), 0) for i in invs) +
                      sum(value(b) * num(b.get("retention_pct")) / 100 for b in ras if b["status"] not in ("invoiced", "paid")), 2)
    variations = await _sum("variations", {"project_id": pid, "status": "client_approved"}, "amount")

    po = await _sum("purchase_orders", {"project_id": pid, "status": {"$in": ["approved", "sent", "partly_received", "received", "closed"]}}, "subtotal")
    wo = await _sum("work_orders", {"project_id": pid, "status": {"$in": ["approved", "active", "completed", "closed"]}}, "total")
    register = await _sum("hires", {"project_id": pid}, "amount")
    bills = await _rows("vendor_bills", {"project_id": pid}, "vendor_id", "subtotal")
    kinds = {v["id"]: v.get("vtype") for v in await db.vendors.find({"id": {"$in": list({b["vendor_id"] for b in bills})}}, {"_id": 0, "id": 1, "vtype": 1}).to_list(5000)}
    mat_bills = round(sum(num(b.get("subtotal")) for b in bills if kinds.get(b["vendor_id"]) != "transporter"), 2)
    hire_bills = round(sum(num(b.get("subtotal")) for b in bills if kinds.get(b["vendor_id"]) == "transporter"), 2)
    hire_paid = without_gst(await _rows("expenses", {"project_id": pid, "category": "hire", **SPENT}, "amount", "gst"))
    hires = round(max(register, hire_bills + hire_paid), 2)  # the register and the bill for it are the same money
    committed = round(po + wo + hires, 2)
    sc = await _sum("sc_bills", {"project_id": pid, "status": {"$in": ["approved", "paid"]}}, "gross")
    exp = without_gst(await _rows("expenses", {"project_id": pid, **SPENT, "category": {"$nin": ["tax_payment", "wages", "hire"]}}, "amount", "gst"))
    issues = await db.stock_moves.find({"project_id": pid, "kind": {"$in": ["issue", "return"]}}, {"_id": 0, "value": 1}).to_list(100000)
    issued_value = -round(sum(num(x.get("value")) for x in issues), 2)
    labour = await labour_cost(pid)
    material = max(mat_bills, issued_value)
    actual = round(material + sc + exp + labour + hires, 2)
    budget = num(p.get("budget_total"))
    base = num(p.get("contract_value"))
    cv = round(base + variations, 2)
    pct = num(p.get("percent_complete"))
    earned = round(cv * pct / 100, 2)
    over_under = round(billed - earned, 2)
    # Forecast final cost by head: material is bought early, so it is taken at the higher of budget and what is booked;
    # labour, subcontract, hire and expenses grow with progress, so they are projected from % complete.
    heads = {}
    for b in p.get("budget") or []:
        heads[b.get("head")] = heads.get(b.get("head"), 0) + num(b.get("amount"))
    if budget > 0:
        f = min(pct, 100) / 100 if pct >= 5 else None
        other = (("labour", labour), ("subcon", sc), ("tp", hires), ("expenses", exp))
        est_final = max(heads.get("material", 0), material)
        for head, a in other:
            bh = heads.get(head, 0) + (heads.get("liaison", 0) + heads.get("overhead", 0) + heads.get("other", 0) if head == "expenses" else 0)
            est_final += max(bh, a / f) if f else max(bh, a)
    else:
        est_final = actual / (min(pct, 100) / 100) if pct >= 5 else actual
    if pct >= 100:  # finished: what is spent is the cost, whatever the budget said
        est_final = actual
    ctc = round(max(est_final - actual, 0), 2)
    margin = round(cv - (actual + ctc), 2)
    return {"contract_value": cv, "base_value": base, "approved_variations": variations, "percent_complete": pct, "earned_value": earned, "billed": billed,
            "certified": certified, "invoiced": invoiced, "received": received, "retention_held": retention, "over_under_billed": over_under, "budget": budget,
            "committed": committed, "actual_cost": actual, "cost_to_complete": ctc, "forecast_margin": margin,
            "forecast_margin_pct": round(margin / cv * 100, 1) if cv else None,
            "cost_breakup": {"material": material, "subcontract": sc, "expenses": exp, "labour": labour, "hire": hires}}


def months_between(a, b):
    out, y, m = [], a.year, a.month
    while (y, m) <= (b.year, b.month):
        out.append(f"{y}-{m:02d}")
        m += 1
        if m > 12:
            y, m = y + 1, 1
    return out


async def s_curve(p, ms=None):
    if ms is None:
        ms = await db.milestones.find({"project_id": p["id"], "deleted": {"$ne": True}}, {"_id": 0}).to_list(500)
    ms = [m for m in ms if m.get("planned_start") and m.get("planned_end")]
    if not ms:
        return []
    start = min(d(m["planned_start"]) for m in ms)
    end = max(d(m["planned_end"]) for m in ms)
    tw = sum(num(m.get("weight_pct")) for m in ms) or 1
    t = today_ist()
    this = t.strftime("%Y-%m")
    snaps = {x["month"]: num(x.get("percent")) for x in await db.project_progress.find({"project_id": p["id"]}, {"_id": 0}).to_list(500)}
    out = []
    for mk in months_between(start, max(end, t)):
        y, mo = map(int, mk.split("-"))
        last = date(y, mo, calendar.monthrange(y, mo)[1])
        if mk > this:
            actual = None
        elif mk == this:
            actual = num(p.get("percent_complete"))
        else:  # the saved month-end figure, or what was finished by then
            actual = snaps.get(mk, round(sum(num(m.get("weight_pct")) for m in ms if m.get("actual_end") and m["actual_end"] <= last.isoformat()) / tw * 100, 1))
        out.append({"month": mk, "planned": planned_percent(p, ms, last), "actual": actual})
    return out


@router.get("/projects/{pid}/hub")
async def project_hub(pid: str, user=Depends(require("projects", "r"))):
    p = await ENG.get_record("projects", user, pid)
    nums = await project_numbers(p)
    ms = await db.milestones.find({"project_id": pid, "deleted": {"$ne": True}}, {"_id": 0}).sort("planned_end", 1).to_list(500)
    nums["planned_percent"] = planned_percent(p, ms)
    if "cost" in (user.get("hidden") or []) or user["role"] in ("site_engineer", "sales"):
        for k in ("budget", "committed", "actual_cost", "cost_to_complete", "forecast_margin", "forecast_margin_pct", "cost_breakup"):
            nums.pop(k, None)
    counts = {}
    for coll, q in (("rfis", {"status": "open"}), ("snags", {"status": {"$ne": "verified"}}), ("ncrs", {"status": {"$ne": "closed"}}),
                    ("hindrances", {"status": "open"}), ("drawings", {"status": "submitted"}), ("permits", {"status": "active"}),
                    ("purchase_requests", {"status": {"$in": ["draft", "pending_approval", "approved"]}}), ("variations", {"status": {"$in": ["sent", "pending_approval"]}})):
        counts[coll] = await db[coll].count_documents({"project_id": pid, "deleted": {"$ne": True}, **q})
    t = today_ist().isoformat()
    waiting = [m for m in ms if m.get("status") != "done"]
    upcoming = waiting[:6]
    dprs = await db.dprs.find({"project_id": pid, "deleted": {"$ne": True}}, {"_id": 0}).sort("date", -1).limit(5).to_list(5)
    liaison = await db.liaisons.find({"project_id": pid, "deleted": {"$ne": True}}, {"_id": 0}).to_list(20)
    risks = []
    late = [m for m in waiting if m.get("planned_end") and m["planned_end"] < t]
    if late:
        risks.append({"tone": "red", "text": f"{len(late)} milestone is late" if len(late) == 1 else f"{len(late)} milestones are late", "tab": "schedule"})
    if p.get("end_date") and p["end_date"] < t and not p.get("actual_end") and p.get("status") not in ("handed_over", "closed", "cancelled"):
        ld = ld_exposure(p, nums["contract_value"])
        risks.append({"tone": "red", "text": f"Planned to finish on {d(p['end_date']).strftime('%d %b %Y')}" + (f". The client can deduct about {rs(ld, 0)} for the delay" if ld else "")})
    if nums.get("over_under_billed", 0) < -0.1 * (nums["contract_value"] or 1):
        risks.append({"tone": "amber", "text": f"Work worth {rs(-nums['over_under_billed'], 0)} is done but not billed yet", "tab": "bills"})
    if nums.get("forecast_margin_pct") is not None and nums["forecast_margin_pct"] < 8:
        risks.append({"tone": "red", "text": f"Heading for a profit of only {nums['forecast_margin_pct']}%" if nums["forecast_margin_pct"] >= 0 else f"Heading for a loss of {-nums['forecast_margin_pct']}%"})
    if counts["hindrances"]:
        risks.append({"tone": "amber", "text": "One thing is holding the site up" if counts["hindrances"] == 1 else f"{counts['hindrances']} things are holding the site up", "tab": "site"})
    if not dprs or dprs[0]["date"] < (today_ist() - timedelta(days=2)).isoformat():
        if p.get("status") in ("mobilising", "in_progress"):
            risks.append({"tone": "amber", "text": "No daily report in the last 2 days", "tab": "site"})
    return {"project": p, "numbers": nums, "counts": counts, "upcoming": upcoming, "dprs": dprs, "liaison": liaison, "risks": risks,
            "s_curve": await s_curve(p, ms)}


def ld_exposure(p, value):
    """Liquidated damages so far: % of the contract value for each week (or part of one) of delay, up to the limit."""
    weeks = -(-(today_ist() - d(p["end_date"])).days // 7)
    pct = num(p.get("ld_pct_per_week")) * max(weeks, 0)
    return round(value * min(pct, num(p.get("ld_cap_pct")) or pct) / 100, 0)


@router.get("/projects/{pid}/gantt")
async def gantt(pid: str, user=Depends(require("projects", "r"))):
    await ENG.get_record("projects", user, pid, raw=True)
    ms = await db.milestones.find({"project_id": pid, "deleted": {"$ne": True}}, {"_id": 0}).sort("planned_start", 1).to_list(500)
    return ms


@router.post("/projects/{pid}/ra-from-mb")
async def ra_from_mb(pid: str, body: dict | None = None, user=Depends(require("projects", "w"))):
    await ENG.get_record("projects", user, pid, raw=True)
    return await H.generate_ra_from_mb(pid, user, (body or {}).get("period_to"))


@router.get("/projects/{pid}/handover-pack.pdf")
async def handover_pack(pid: str, user=Depends(current_user)):
    p = await ENG.get_record("projects", user, pid)
    s = await get_settings()
    L = Letterhead("Handover pack", s, subtitle=f"{p.get('code')}, {p.get('name')}")
    acc = await db.accounts.find_one({"id": p.get("account_id")}, {"_id": 0, "name": 1}) or {}
    L.meta([("Client", acc.get("name")), ("Project", p.get("name")), ("Capacity", f"{p.get('capacity_kva') or ''} kVA {p.get('voltage') or ''}"),
            ("Completed", p.get("actual_end")), ("Defects liability until", p.get("dlp_until")), ("Work order", p.get("wo_no"))])
    draw = await db.drawings.find({"project_id": pid, "status": {"$in": ["as_built", "approved", "approved_with_comments"]}, "deleted": {"$ne": True}}, {"_id": 0}).to_list(200)
    L.h("Drawings")
    L.table(["Drawing no.", "Title", "Revision", "Status"], [[x["number"], x["title"], x.get("revision"), ENG.state_label("drawings", x.get("status"))] for x in draw] or [["—", "No drawings recorded", "", ""]])
    tests = await db.test_reports.find({"project_id": pid, "status": "issued", "deleted": {"$ne": True}}, {"_id": 0}).to_list(200)
    L.h("Test certificates")
    L.table(["Certificate", "Test", "Equipment", "Date", "Result"], [[x["code"], label_of("test_types", x["test_type"]), x["equipment"], x["date"], (x.get("result") or "").upper()] for x in tests] or [["—", "", "", "", ""]])
    lia = await db.liaisons.find({"project_id": pid, "deleted": {"$ne": True}}, {"_id": 0}).to_list(50)
    L.h("Approvals")
    L.table(["Application", "Authority", "No.", "Stage"], [[label_of("liaison_kinds", x["kind"]), x.get("authority"), x.get("application_no"), label_of("liaison_stages", x.get("stage"))] for x in lia] or [["—", "", "", ""]])
    assets = await db.installed_assets.find({"project_id": pid, "deleted": {"$ne": True}}, {"_id": 0}).to_list(200)
    L.h("Equipment installed and warranties")
    L.table(["Code", "Equipment", "Make / rating", "Serial no.", "Warranty until"], [[a["code"], label_of("asset_kinds", a["kind"]), f"{a.get('make') or ''} {a.get('rating') or ''}", a.get("serial_no"), a.get("warranty_until")] for a in assets] or [["—", "", "", "", ""]])
    snags = await db.snags.find({"project_id": pid, "deleted": {"$ne": True}}, {"_id": 0}).to_list(500)
    open_s = [x for x in snags if x.get("status") != "verified"]
    L.h("Snag list")
    L.p(f"{len(snags)} snags recorded, {len(open_s)} open." + (" Open items are listed below." if open_s else " All verified."))
    if open_s:
        L.table(["Snag", "Location", "Status"], [[x["description"], x.get("location"), ENG.state_label("snags", x.get("status"))] for x in open_s])
    L.signature("Handed over by", "Taken over by (client)")
    await audit(user, "handover_pack", "projects", pid)
    return Response(L.build(), media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="handover-{p.get("code", "").replace("/", "-")}.pdf"'})


@router.get("/projects/{pid}/materials")
async def material_reconciliation(pid: str, user=Depends(require("projects", "r"))):
    """BOQ quantity vs issued vs returned vs used (daily reports) -> wastage %."""
    p = await ENG.get_record("projects", user, pid, raw=True)
    boq = await db.boqs.find_one({"project_id": pid, "deleted": {"$ne": True}}, {"_id": 0})
    if not boq and p.get("proposal_id"):
        prop = await db.proposals.find_one({"id": p["proposal_id"]}, {"_id": 0, "boq_id": 1})
        boq = await db.boqs.find_one({"id": (prop or {}).get("boq_id")}, {"_id": 0}) if prop else None
    rows = {}
    for ln in (boq or {}).get("lines") or []:
        if ln.get("item_id"):
            r = rows.setdefault(ln["item_id"], {"item_id": ln["item_id"], "boq": 0, "issued": 0, "returned": 0, "used": 0})
            r["boq"] += float(ln.get("qty") or 0)
    for mv in await db.stock_moves.find({"project_id": pid, "kind": {"$in": ["issue", "return"]}}, {"_id": 0}).to_list(100000):
        r = rows.setdefault(mv["item_id"], {"item_id": mv["item_id"], "boq": 0, "issued": 0, "returned": 0, "used": 0})
        if mv["kind"] == "issue":
            r["issued"] += -float(mv["qty"])
        else:
            r["returned"] += float(mv["qty"])
    for dpr in await db.dprs.find({"project_id": pid, "deleted": {"$ne": True}}, {"_id": 0, "materials": 1}).to_list(5000):
        for ln in dpr.get("materials") or []:
            if ln.get("item_id"):
                r = rows.setdefault(ln["item_id"], {"item_id": ln["item_id"], "boq": 0, "issued": 0, "returned": 0, "used": 0})
                r["used"] += float(ln.get("qty") or 0)
    items = {i["id"]: i for i in await db.items.find({"id": {"$in": list(rows)}}, {"_id": 0, "id": 1, "name": 1, "unit": 1}).to_list(len(rows) or 1)}
    out = []
    for r in rows.values():
        net = r["issued"] - r["returned"]
        r["net_issued"] = round(net, 3)
        r["balance_at_site"] = round(net - r["used"], 3)
        r["wastage_pct"] = round((net - r["used"]) / net * 100, 1) if net and r["used"] else None
        r["vs_boq_pct"] = round(net / r["boq"] * 100, 1) if r["boq"] else None
        r["name"] = (items.get(r["item_id"]) or {}).get("name")
        r["unit"] = (items.get(r["item_id"]) or {}).get("unit")
        out.append(r)
    return sorted(out, key=lambda x: x["name"] or "")


# ====================================================================== procurement
@router.post("/purchase_requests/{prid}/to-rfq")
async def pr_to_rfq(prid: str, body: dict | None = None, user=Depends(require("procurement", "w"))):
    pr = await ENG.get_record("purchase_requests", user, prid, raw=True)
    if pr.get("status") != "approved":
        raise HTTPException(409, "Approve the material request first")
    return await ENG.create_record("rfqs", user, {"pr_id": prid, "project_id": pr.get("project_id"), "vendor_ids": (body or {}).get("vendor_ids") or [],
                                                  "lines": [{k: ln.get(k) for k in ("item_id", "description", "qty", "unit")} for ln in pr.get("lines") or []],
                                                  "due_on": (today_ist() + timedelta(days=3)).isoformat()})


def quoted_line(quote, ln):
    """The vendor's price for one line of the request: the same item, or the same words."""
    text = (ln.get("description") or "").strip().lower()
    return next((x for x in quote.get("lines") or [] if (ln.get("item_id") and x.get("item_id") == ln["item_id"]) or (text and (x.get("description") or "").strip().lower() == text)), None)


async def compare_quotes(rfq):
    """Every quote priced on the quantities we asked for. A quote that leaves lines out gets no rank, because its total isn't for
    the same material."""
    lines = rfq.get("lines") or []
    quotes = await db.vendor_quotes.find({"rfq_id": rfq["id"], "deleted": {"$ne": True}}, {"_id": 0}).sort("created_at", 1).to_list(50)
    vendors = {v["id"]: v["name"] for v in await db.vendors.find({"id": {"$in": [q["vendor_id"] for q in quotes]}}, {"_id": 0, "id": 1, "name": 1}).to_list(50)}
    rows, total, missing = [], {q["id"]: num(q.get("freight")) for q in quotes}, {q["id"]: 0 for q in quotes}
    for n, ln in enumerate(lines):
        cells = []
        for q in quotes:
            m = quoted_line(q, ln) or {}
            rate = num(m.get("rate"))
            amount = money(rate * num(ln.get("qty"))) if rate else None
            total[q["id"]] += amount or 0
            missing[q["id"]] += 0 if rate else 1
            cells.append({"vendor_id": q["vendor_id"], "rate": rate or None, "make": m.get("make"), "delivery_days": m.get("delivery_days"), "amount": amount})
        rates = [c["rate"] for c in cells if c["rate"]]
        for c in cells:
            c["lowest"] = bool(rates) and c["rate"] == min(rates)
        rows.append({"line": n + 1, "item_id": ln.get("item_id"), "description": ln.get("description"), "qty": ln.get("qty"), "unit": ln.get("unit"), "quotes": cells})
    totals = [{"vendor_id": q["vendor_id"], "vendor": vendors.get(q["vendor_id"]), "total": money(total[q["id"]]), "freight": num(q.get("freight")), "missing": missing[q["id"]],
               "payment_terms": q.get("payment_terms"), "valid_until": q.get("valid_until"), "quote_id": q["id"]} for q in quotes]
    totals.sort(key=lambda x: (x["missing"] > 0, x["total"]))
    for n, t in enumerate(totals):
        t["rank"] = None if t["missing"] else f"L{n + 1}"
    return quotes, rows, totals, vendors


@router.get("/rfqs/{rid}/comparison")
async def comparison(rid: str, user=Depends(require("procurement", "r"))):
    rfq = await ENG.get_record("rfqs", user, rid, raw=True)
    quotes, rows, totals, vendors = await compare_quotes(rfq)
    if quotes and rfq.get("status") == "sent":
        await db.rfqs.update_one({"id": rid}, {"$set": {"status": "compared"}})
    return {"rfq": rfq, "rows": rows, "totals": totals, "vendors": vendors}


@router.post("/rfqs/{rid}/award")
async def award(rid: str, body: dict, user=Depends(require("procurement", "w"))):
    rfq = await ENG.get_record("rfqs", user, rid, raw=True)
    if rfq.get("status") == "closed":
        raise HTTPException(409, "A purchase order was already made from this request")
    q = await db.vendor_quotes.find_one({"id": body.get("quote_id"), "rfq_id": rid, "deleted": {"$ne": True}}, {"_id": 0})
    if not q:
        raise HTTPException(404, "Quote not found")
    lines = []
    for ln in rfq.get("lines") or []:  # our quantity and unit, his price
        m = quoted_line(q, ln)
        if m and num(m.get("rate")):
            lines.append({"item_id": ln.get("item_id"), "description": ln.get("description") or m.get("description"), "make": m.get("make"), "qty": ln.get("qty"), "unit": ln.get("unit"),
                          "rate": m.get("rate"), "gst_rate": m.get("gst_rate") or "18"})
    if not lines:
        raise HTTPException(422, "This quote has no prices for the items asked for")
    pr = await db.purchase_requests.find_one({"id": rfq.get("pr_id")}, {"_id": 0, "required_by": 1}) if rfq.get("pr_id") else None
    po = await ENG.create_record("purchase_orders", user, {"vendor_id": q["vendor_id"], "project_id": rfq.get("project_id"), "rfq_id": rid, "branch_id": rfq.get("branch_id"),
                                                           "pr_id": rfq.get("pr_id"), "date": today_ist().isoformat(), "freight": q.get("freight"), "delivery_by": (pr or {}).get("required_by"),
                                                           "lines": lines})
    await db.rfqs.update_one({"id": rid}, {"$set": {"status": "closed", "awarded_to": q["vendor_id"]}})
    return po


# ====================================================================== stores
async def on_order(item_ids):
    """Quantity still to come on purchase orders, so the same shortage isn't ordered twice."""
    out = {}
    for po in await db.purchase_orders.find({"status": {"$in": ["pending_approval", "approved", "sent", "partly_received"]}, "lines.item_id": {"$in": list(item_ids)}, "deleted": {"$ne": True}}, {"_id": 0, "lines": 1}).to_list(5000):
        for ln in po.get("lines") or []:
            if ln.get("item_id") in item_ids:
                out[ln["item_id"]] = out.get(ln["item_id"], 0) + max(num(ln.get("qty")) - num(ln.get("received_qty")), 0)
    return out


@router.get("/stores/stock")
async def stock(user=Depends(require("stores", "r")), store_id: str = "", item_id: str = "", low: bool = False, q: str = ""):
    """Stock by item and store. With low=true: items whose stock in all stores together is under the reorder level, also those
    that ran out completely or were never bought."""
    allowed = allowed_branches(user)
    stores = {x["id"]: x for x in await db.stores.find({}, {"_id": 0}).to_list(500) if allowed is None or not x.get("branch_id") or x["branch_id"] in allowed}
    f = {"item_id": item_id} if item_id else {}
    moves = await db.stock_moves.find(f, {"_id": 0, "item_id": 1, "store_id": 1, "qty": 1, "rate": 1, "kind": 1}).to_list(500000)
    qty, total, bought = {}, {}, {}
    for m in moves:
        n = num(m["qty"])
        if n > 0 and m.get("kind") in ("grn", "adjustment"):
            b = bought.setdefault(m["item_id"], [0.0, 0.0])
            b[0] += n
            b[1] += n * num(m.get("rate"))
        if m["store_id"] in stores:
            qty[(m["item_id"], m["store_id"])] = qty.get((m["item_id"], m["store_id"]), 0) + n
            total[m["item_id"]] = total.get(m["item_id"], 0) + n
    want = {"deleted": {"$ne": True}, **({"id": item_id} if item_id else {})}
    items = {i["id"]: i for i in await db.items.find(want, {"_id": 0}).to_list(20000)}
    short = {i for i, it in items.items() if num(it.get("min_stock")) > 0 and round(total.get(i, 0), 3) < num(it["min_stock"])}
    hide_cost = "cost" in (user.get("hidden") or [])

    def row(iid, sid, n):
        it = items.get(iid) or {}
        avg = bought[iid][1] / bought[iid][0] if bought.get(iid) and bought[iid][0] else num(it.get("cost_rate"))
        r = {"item_id": iid, "item": it.get("name"), "code": it.get("code"), "unit": it.get("unit"), "group": it.get("group"), "store_id": sid,
             "store": (stores.get(sid) or {}).get("name") if sid else None, "qty": round(n, 3), "total_qty": round(total.get(iid, 0), 3), "reorder_level": it.get("min_stock"), "below_reorder": iid in short}
        if not hide_cost:
            r.update(avg_rate=round(avg, 2), value=round(n * avg, 2))
        return r
    hit = lambda iid: iid in items and (not q or q.lower() in f"{items[iid].get('name') or ''} {items[iid].get('code') or ''}".lower())  # noqa: E731
    if low:
        coming = await on_order(short)
        rows = [{**row(i, None, total.get(i, 0)), "on_order": round(coming.get(i, 0), 3), "to_order": round(max(num(items[i]["min_stock"]) - total.get(i, 0) - coming.get(i, 0), 0), 3)} for i in short if hit(i)]
        rows.sort(key=lambda r: (-(r["to_order"] > 0), r["item"] or ""))
    else:
        rows = [row(i, sid, n) for (i, sid), n in qty.items() if hit(i) and abs(n) > 1e-9 and (not store_id or sid == store_id)]
        rows.sort(key=lambda r: (r["store"] or "", r["item"] or ""))
    return {"rows": rows, "total_value": None if hide_cost else round(sum(r.get("value", 0) for r in rows), 2), "below_reorder": len(short)}


@router.get("/stores/in-transit")
async def in_transit(user=Depends(require("stores", "r"))):
    return (await ENG.list_records("material_moves", user, {"status": "in_transit", "size": 200}))["items"]


# ====================================================================== service desk
@router.get("/service/my-jobs")
async def my_jobs(user=Depends(require("service", "r"))):
    t = today_ist()
    tickets = await db.tickets.find({"assigned_to": user["id"], "status": {"$nin": ["closed", "resolved"]}, "deleted": {"$ne": True}}, {"_id": 0}).sort("restore_by", 1).to_list(100)
    pms = await db.pm_jobs.find({"technician_id": user["id"], "status": {"$in": ["scheduled", "in_progress"]}, "scheduled_on": {"$lte": (t + timedelta(days=7)).isoformat()},
                                 "deleted": {"$ne": True}}, {"_id": 0}).sort("scheduled_on", 1).to_list(100)
    accs = {a["id"]: a for a in await db.accounts.find({"id": {"$in": list({x.get("account_id") for x in tickets + pms if x.get("account_id")})}}, {"_id": 0, "id": 1, "name": 1, "address": 1, "phone": 1, "sites": 1}).to_list(200)}
    return {"tickets": tickets, "visits": pms, "accounts": accs}


@router.get("/service/renewals")
async def renewals(user=Depends(require("service", "r")), days: int = 60):
    t = today_ist()
    rows = await db.amc_contracts.find({"status": "active", "end": {"$lte": (t + timedelta(days=days)).isoformat()}, "deleted": {"$ne": True}}, {"_id": 0}).sort("end", 1).to_list(200)
    return rows


# ====================================================================== HR self-service
async def my_employee(user):
    e = await db.employees.find_one({"user_id": user["id"], "deleted": {"$ne": True}}, {"_id": 0})
    if not e:
        raise HTTPException(404, "Your login is not linked to an employee record yet — ask HR")
    return e


async def night_shift(emp):
    """The shift of someone on nights that began yesterday and isn't checked out yet."""
    if "night" not in (emp.get("shift") or "").lower() or datetime.now(IST).hour >= 12:
        return None
    return await db.attendance.find_one({"employee_id": emp["id"], "date": (today_ist() - timedelta(days=1)).isoformat(), "check_out": {"$in": [None, ""]}, "deleted": {"$ne": True}}, {"_id": 0})


@router.post("/hr/check-in")
async def check_in(body: dict, user=Depends(staff_user)):
    emp = await my_employee(user)
    t = today_ist().isoformat()
    ex = await db.attendance.find_one({"employee_id": emp["id"], "date": t, "deleted": {"$ne": True}}, {"_id": 0})
    if ex:
        raise HTTPException(409, "Already checked in today")
    gps = body.get("gps")
    if not gps or gps.get("lat") is None:
        raise HTTPException(422, "Allow location access to check in")
    rec = await ENG.create_record("attendance", user, {"employee_id": emp["id"], "date": t, "check_in": datetime.now(IST).isoformat(timespec="seconds"),
                                                       "in_gps": gps, "project_id": body.get("project_id") or emp.get("work_site"),
                                                       "branch_id_at": body.get("branch_id")}, system=True)
    return rec


@router.post("/hr/check-out")
async def check_out(body: dict, user=Depends(staff_user)):
    emp = await my_employee(user)
    t = today_ist()
    ex = await db.attendance.find_one({"employee_id": emp["id"], "date": t.isoformat(), "deleted": {"$ne": True}}, {"_id": 0})
    if not ex:
        ex = await night_shift(emp)
    if not ex:
        raise HTTPException(409, "Check in first")
    return await ENG.update_record("attendance", user, ex["id"], {"check_out": datetime.now(IST).isoformat(timespec="seconds"), "out_gps": body.get("gps")}, system=True)


@router.get("/hr/me")
async def hr_me(user=Depends(staff_user)):
    emp = await db.employees.find_one({"user_id": user["id"], "deleted": {"$ne": True}}, {"_id": 0})
    if not emp:
        return {"employee": None}
    t = today_ist()
    att = await db.attendance.find({"employee_id": emp["id"], "date": {"$gte": t.replace(day=1).isoformat()}, "deleted": {"$ne": True}}, {"_id": 0}).sort("date", -1).to_list(40)
    leaves = await db.leaves.find({"employee_id": emp["id"], "deleted": {"$ne": True}}, {"_id": 0}).sort("from_date", -1).to_list(20)
    runs = await db.payroll_runs.find({"status": {"$in": ["approved", "paid"]}, "lines.employee_id": emp["id"], "deleted": {"$ne": True}}, {"_id": 0}).sort("month", -1).to_list(12)
    slips = [{"run_id": r["id"], "month": r["month"], **next(ln for ln in r["lines"] if ln.get("employee_id") == emp["id"])} for r in runs]
    tasks = await db.tasks.find({"assigned_to": user["id"], "status": {"$ne": "done"}, "deleted": {"$ne": True}}, {"_id": 0}).sort("due_on", 1).to_list(50)
    safe = {k: emp.get(k) for k in ("id", "code", "name", "designation", "department", "joined_on", "phone", "email", "work_site", "shift")}
    now_ = next((a for a in att if a["date"] == t.isoformat()), None) or await night_shift(emp)
    return {"employee": safe, "attendance": att, "leaves": leaves, "payslips": slips, "tasks": tasks, "today": now_}


@router.post("/hr/my-leave")
async def my_leave(body: dict, user=Depends(staff_user)):
    emp = await my_employee(user)
    e = ENG.ent("leaves")
    vals = await ENG.clean_input(e, {"employee_id": emp["id"], "ltype": body.get("ltype") or "casual", "from_date": body.get("from_date"),
                                     "to_date": body.get("to_date") or body.get("from_date"), "reason": body.get("reason")}, user)
    ENG.check_required(e, vals)
    for x in await db.leaves.find({"employee_id": emp["id"], "status": {"$in": ["pending_approval", "approved"]}, "deleted": {"$ne": True}}, {"_id": 0, "from_date": 1, "to_date": 1}).to_list(500):
        if x["from_date"] <= vals["to_date"] and x["to_date"] >= vals["from_date"]:
            raise HTTPException(409, f"You already asked for leave from {x['from_date']} to {x['to_date']}")
    rec = await ENG.create_record("leaves", user, vals, system=True)
    return await ENG.submit_for_approval(ENG.ent("leaves"), await db.leaves.find_one({"id": rec["id"]}, {"_id": 0}), user)


def payroll_rules(s):
    """Which deductions are switched on, and the figures an owner can change in Settings (blank = the rule in force on the date)."""
    st = s.get("payroll_statutory") or {}
    return {**{k: bool(st.get(k)) for k in ("pf", "esi", "pt", "tds")}, "pf_ceiling": num(st.get("pf_ceiling")) or None, "pt_slabs": st.get("pt_slabs") or None}


async def unpaid_days(emp_id, start, end):
    """Days of approved unpaid leave that fall between two dates, each day once."""
    days = set()
    for lv in await db.leaves.find({"employee_id": emp_id, "status": "approved", "ltype": "unpaid", "from_date": {"$lte": end.isoformat()}, "to_date": {"$gte": start.isoformat()}, "deleted": {"$ne": True}}, {"_id": 0}).to_list(100):
        a, b = max(d(lv["from_date"]), start), min(d(lv["to_date"]), end)
        days.update(a + timedelta(days=n) for n in range((b - a).days + 1))
    return len(days)


async def payslip_line(e, y, m, rules, days=None):
    """What one person earns, loses and gets for a month. `days` replaces the days counted from joining, leaving and unpaid leave."""
    n = calendar.monthrange(y, m)[1]
    first, last = date(y, m, 1), date(y, m, n)
    start, end = max(first, d(e.get("joined_on")) or first), min(last, d(e.get("left_on")) or last)
    paid = days if days is not None else max((end - start).days + 1 - await unpaid_days(e["id"], start, end), 0) if start <= end else 0
    full = num(e.get("monthly_ctc"))
    gross = money(full * paid / n)
    basic = num(e.get("basic")) * paid / n if num(e.get("basic")) else gross / 2
    ln = {"employee_id": e["id"], "days_paid": paid, "gross": gross, "pf": 0, "esi": 0, "pt": 0, "tds": 0, "advance": 0, "employer": 0,
          "attendance_days": await db.attendance.count_documents({"employee_id": e["id"], "date": {"$gte": first.isoformat(), "$lte": last.isoformat()}, "deleted": {"$ne": True}})}
    if gross and rules["pf"] and e.get("pf"):
        ln["pf"], own = ST.pf(basic, y, m, rules["pf_ceiling"])
        ln["employer"] += own
    if gross and rules["esi"] and e.get("esi") and ST.esi_applies(full, e.get("disabled")):
        ln["esi"], own = ST.esi(gross)
        ln["employer"] += own
    if gross and rules["pt"] and e.get("pt"):
        ln["pt"] = ST.professional_tax(full, m, rules["pt_slabs"])
    if gross and rules["tds"]:
        ln["tds"] = num(e.get("monthly_tds"))
    left = max(gross - ln["pf"] - ln["esi"] - ln["pt"] - ln["tds"], 0)
    adv = 0.0
    for a in await db.advances.find({"employee_id": e["id"], "status": "approved", "date": {"$lte": last.isoformat()}, "deleted": {"$ne": True}}, {"_id": 0}).sort("date", 1).to_list(20):
        owed = num(a.get("amount")) - num(a.get("recovered"))
        adv += max(min(owed, num(a.get("monthly_recovery")) or owed), 0)
    ln["advance"] = money(min(adv, left))
    return ln


async def payroll_before(doc, old, user, creating):
    """Correcting the days paid works out the rest of that line again, unless its amounts were typed in the same edit."""
    if creating:
        return
    y, m = map(int, doc["month"].split("-"))
    n = calendar.monthrange(y, m)[1]
    was = {ln.get("employee_id"): ln for ln in (old or {}).get("lines") or []}
    rules = payroll_rules(await get_settings())
    for i, ln in enumerate(doc.get("lines") or []):
        o, days = was.get(ln.get("employee_id")), num(ln.get("days_paid"))
        if not o or days == num(o.get("days_paid")):
            continue
        if not 0 <= days <= n:
            raise HTTPException(422, f"Line {i + 1}: the month has {n} days")
        if any(num(ln.get(k)) != num(o.get(k)) for k in ("gross", "pf", "esi", "pt", "tds", "advance", "employer")):
            continue
        e = await db.employees.find_one({"id": ln["employee_id"]}, {"_id": 0})
        if e:
            doc["lines"][i] = {**ln, **await payslip_line(e, y, m, rules, days)}


hook("payroll_runs", before=payroll_before)


@router.post("/hr/payroll/generate")
async def payroll_generate(body: dict, user=Depends(require("hr", "w"))):
    """A draft payroll for a month: everyone who worked in it and isn't in another payroll of that month yet."""
    month = str(body.get("month") or "")
    try:
        y, m = map(int, month.split("-"))
        first, last = date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1])
    except ValueError:
        raise HTTPException(422, "Month as YYYY-MM")
    if first > today_ist():
        raise HTTPException(422, "That month hasn't started yet")
    month = f"{y}-{m:02d}"
    q = {"deleted": {"$ne": True}, "$or": [{"status": {"$ne": "left"}}, {"left_on": {"$gte": first.isoformat()}}]}
    if body.get("branch_id"):
        q["branch_id"] = body["branch_id"]
    if body.get("employee_ids"):
        q["id"] = {"$in": [str(x) for x in body["employee_ids"]]}
    people = [e for e in await db.employees.find(q, {"_id": 0}).sort("name", 1).to_list(5000) if not e.get("joined_on") or e["joined_on"] <= last.isoformat()]
    if not people:
        raise HTTPException(422, "Nobody to pay for this month")
    done = {ln.get("employee_id") for r in await db.payroll_runs.find({"month": month, "status": {"$ne": "rejected"}, "deleted": {"$ne": True}}, {"_id": 0, "lines": 1}).to_list(200) for ln in r.get("lines") or []}
    people = [e for e in people if e["id"] not in done]
    if not people:
        raise HTTPException(409, f"Everyone is already in a payroll for {first.strftime('%B %Y')}")
    rules = payroll_rules(await get_settings())
    lines = [await payslip_line(e, y, m, rules) for e in people]
    return await ENG.create_record("payroll_runs", user, {"month": month, "lines": lines, "branch_id": body.get("branch_id")}, system=True)


@router.get("/hr/payslip/{run_id}")
async def payslip(run_id: str, user=Depends(staff_user), employee_id: str = ""):
    """One person's payslip as a PDF: your own, or anyone's for people who run the payroll."""
    me = await db.employees.find_one({"user_id": user["id"], "deleted": {"$ne": True}}, {"_id": 0})
    own = bool(me) and (not employee_id or employee_id == me["id"])
    if not own and not (can(user, "hr", "r") and "salary" not in (user.get("hidden") or [])):
        raise HTTPException(403, "You can only open your own payslip")
    emp = me if own else await db.employees.find_one({"id": employee_id}, {"_id": 0})
    run = await db.payroll_runs.find_one({"id": run_id, "deleted": {"$ne": True}, **({"status": {"$in": ["approved", "paid"]}} if own else {})}, {"_id": 0})
    ln = next((x for x in (run or {}).get("lines") or [] if emp and x.get("employee_id") == emp["id"]), None)
    if not ln:
        raise HTTPException(404, "Payslip not found")
    s = await get_settings()
    y, m = map(int, run["month"].split("-"))
    L = Letterhead("Payslip", s, subtitle=date(y, m, 1).strftime("%B %Y"))
    L.meta([("Name", emp.get("name")), ("Employee no.", emp.get("code")), ("Designation", emp.get("designation")), ("Joined on", emp.get("joined_on")),
            ("Days paid", f"{num(ln.get('days_paid')):g} of {calendar.monthrange(y, m)[1]}"), ("Status", "Paid" if run["status"] == "paid" else "Approved" if run["status"] == "approved" else "Draft")])
    cuts = [(lab, num(ln.get(k))) for k, lab in (("pf", "Provident fund"), ("esi", "ESI"), ("pt", "Professional tax"), ("tds", "Income tax (TDS)"), ("advance", "Salary advance recovered")) if num(ln.get(k))]
    L.table(["", "Amount (Rs.)"], [["Salary for the days paid", ind(num(ln.get("gross")))]] + [[f"Less: {lab}", ind(v)] for lab, v in cuts], widths=[70, 30], align=list("LR"))
    L.totals([("Net pay", num(ln.get("net")))])
    if num(ln.get("employer")):
        L.p(f"The company also paid Rs. {ind(num(ln['employer']))} to PF and ESI for this month. It is not taken from the salary.")
    return Response(L.build(), media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="payslip-{run["month"]}.pdf"'})


# ====================================================================== finance
async def money_moved(q=None, frm=None, to=None):
    """Every rupee that really came in or went out, with its account: [(date, account_id, +in / -out, what)].
    An expense an employee paid himself counts when he is paid back; one paid from a company account counts on its date."""
    q = q or {}
    out = []
    for r in await _rows("receipts", {**q, "status": "confirmed"}, "date", "amount", "bank_account_id"):
        out.append((r.get("date"), r.get("bank_account_id"), num(r.get("amount")), "receipts"))
    for r in await _rows("vendor_payments", {**q, "status": "paid"}, "date", "amount", "bank_account_id"):
        out.append((r.get("date"), r.get("bank_account_id"), -num(r.get("amount")), "vendor_payments"))
    for r in await _rows("expenses", {**q, **SPENT}, "date", "paid_on", "amount", "paid_from", "employee_id", "status"):
        if r["status"] == "reimbursed" or (r.get("paid_from") and not r.get("employee_id")):
            out.append((r.get("paid_on") or r.get("date"), r.get("paid_from"), -num(r.get("amount")), "expenses"))
    for r in await _rows("payroll_runs", {**q, "status": "paid"}, "month", "paid_on", "net_total", "paid_from"):
        out.append((r.get("paid_on") or month_end(r["month"]), r.get("paid_from"), -num(r.get("net_total")), "payroll"))
    if not q:  # advances have no branch
        for r in await _rows("advances", {"status": {"$in": ["approved", "closed"]}}, "date", "amount", "paid_from"):
            out.append((r.get("date"), r.get("paid_from"), -num(r.get("amount")), "advances"))
    return [x for x in out if (not frm or str(x[0]) >= frm) and (not to or str(x[0]) <= to)]


def month_end(mk):
    y, m = map(int, mk.split("-"))
    return date(y, m, calendar.monthrange(y, m)[1]).isoformat()


@router.get("/finance/balances")
async def balances(user=Depends(require("finance", "r"))):
    accs = await db.bank_accounts.find({"deleted": {"$ne": True}, **branch_filter(user)}, {"_id": 0}).to_list(200)
    moved = await money_moved()
    trans = await _rows("transfers", {}, "from_account", "to_account", "amount")
    out = []
    for a in accs:
        mine = [x[2] for x in moved if x[1] == a["id"]]
        inflow, outflow = sum(x for x in mine if x > 0), -sum(x for x in mine if x < 0)
        shifted = sum(num(t.get("amount")) * ((t.get("to_account") == a["id"]) - (t.get("from_account") == a["id"])) for t in trans)
        bal = round(num(a.get("opening_balance")) + inflow - outflow + shifted, 2)
        if a.get("balance") != bal:
            await db.bank_accounts.update_one({"id": a["id"]}, {"$set": {"balance": bal}})
        out.append({**a, "balance": bal, "in": round(inflow, 2), "out": round(outflow, 2)})
    loose = [x[2] for x in moved if not x[1]]  # entered without saying which account, so no balance has it
    return {"accounts": out, "total": round(sum(x["balance"] for x in out if x.get("active") is not False), 2),
            "no_account": {"in": round(sum(x for x in loose if x > 0), 2), "out": round(-sum(x for x in loose if x < 0), 2)}}


def bucket(days):
    return "0–30" if days <= 30 else "31–60" if days <= 60 else "61–90" if days <= 90 else "90+"


def ageing(key, rows, names):
    """Groups open amounts by party and by how many days they are past due."""
    by = {}
    for r in rows:
        x = by.setdefault(r[key], {key: r[key], "client" if key == "account_id" else "vendor": names.get(r[key]), "0–30": 0, "31–60": 0, "61–90": 0, "90+": 0, "not_due": 0, "total": 0, "items": []})
        x["not_due" if r["overdue"] <= 0 else bucket(r["overdue"])] += r["balance"]
        x["total"] += r["balance"]
        x["items"].append({k: r.get(k) for k in ("id", "entity", "code", "date", "due_date", "balance")} | {"overdue_days": max(r["overdue"], 0)})
    out = sorted(by.values(), key=lambda x: -x["total"])
    for x in out:
        for k in ("0–30", "31–60", "61–90", "90+", "not_due", "total"):
            x[k] = round(x[k], 2)
        x["items"].sort(key=lambda i: -i["overdue_days"])
    return out


@router.get("/finance/receivables")
async def receivables(user=Depends(require("finance", "r"))):
    t = today_ist()
    bq = branch_filter(user)
    invs = await db.invoices.find({**LIVE_INVOICE, "deleted": {"$ne": True}, **bq}, {"_id": 0}).to_list(50000)
    adv = await db.receipts.find({"status": "confirmed", "unapplied": {"$gt": 0.5}, "deleted": {"$ne": True}, **bq}, {"_id": 0, "account_id": 1, "unapplied": 1}).to_list(20000)
    names = {a["id"]: a["name"] for a in await db.accounts.find({"id": {"$in": list({i["account_id"] for i in invs} | {a["account_id"] for a in adv})}}, {"_id": 0, "id": 1, "name": 1}).to_list(10000)}
    open_ = [{"entity": "invoices", "id": i["id"], "account_id": i["account_id"], "code": i["code"], "date": i["date"], "due_date": i.get("due_date"), "balance": num(i.get("balance")),
              "overdue": (t - d(i.get("due_date") or i["date"])).days} for i in invs if num(i.get("balance")) > 0.5]
    rows = ageing("account_id", open_, names)
    for r in rows:
        r["invoices"] = r.pop("items")
    held = {}
    for a in adv:
        held[a["account_id"]] = held.get(a["account_id"], 0) + num(a["unapplied"])
    return {"rows": rows, "total": round(sum(r["total"] for r in rows), 2), "overdue": round(sum(r["total"] - r["not_due"] for r in rows), 2),
            "retention_held": round(sum(max(num(i.get("retention")) - num(i.get("retention_released")), 0) for i in invs), 2),
            "advances": sorted(({"account_id": k, "client": names.get(k), "amount": round(v, 2)} for k, v in held.items()), key=lambda x: -x["amount"]), "advance_total": round(sum(held.values()), 2)}


async def branch_projects(bq):
    """Records without a branch of their own (site, safety, subcontract) follow their project's branch."""
    if not bq:
        return {}
    ids = [p["id"] for p in await db.projects.find(bq, {"_id": 0, "id": 1}).to_list(20000)]
    return {"project_id": {"$in": ids}}


@router.get("/finance/payables")
async def payables(user=Depends(require("finance", "r", partial=True))):
    t = today_ist()
    bq = branch_filter(user)
    vendors = {v["id"]: v for v in await db.vendors.find({}, {"_id": 0, "id": 1, "name": 1, "payment_terms_days": 1}).to_list(10000)}
    open_ = []
    for b in await db.vendor_bills.find({"status": {"$in": ["draft", "verified", "part_paid"]}, "deleted": {"$ne": True}, **bq}, {"_id": 0}).to_list(50000):
        open_.append({"entity": "vendor_bills", "id": b["id"], "vendor_id": b["vendor_id"], "code": b.get("bill_no") or b.get("code"), "date": b["bill_date"], "due_date": b.get("due_date") or b["bill_date"],
                      "balance": num(b.get("payable")) - num(b.get("paid"))})
    for b in await db.sc_bills.find({"status": "approved", "deleted": {"$ne": True}, **await branch_projects(bq)}, {"_id": 0}).to_list(20000):
        days = (vendors.get(b["vendor_id"]) or {}).get("payment_terms_days")
        due = d(b["period_to"]) + timedelta(days=int(30 if days is None else days))
        open_.append({"entity": "sc_bills", "id": b["id"], "vendor_id": b["vendor_id"], "code": b.get("code"), "date": b["period_to"], "due_date": due.isoformat(), "balance": num(b.get("net")) - num(b.get("paid"))})
    open_ = [{**x, "balance": round(x["balance"], 2), "overdue": (t - d(x["due_date"])).days} for x in open_ if x["balance"] > 0.5]
    rows = ageing("vendor_id", open_, {k: v["name"] for k, v in vendors.items()})
    for r in rows:
        r["bills"] = r.pop("items")
    return {"rows": rows, "total": round(sum(r["total"] for r in rows), 2), "overdue": round(sum(r["total"] - r["not_due"] for r in rows), 2)}


@router.get("/finance/gst")
async def gst(user=Depends(require("finance", "r")), month: str = "", branch: str = ""):
    """Outward tax less credit notes, and input credit from bills that were checked. Bills still in draft are shown as waiting."""
    month = month or today_ist().strftime("%Y-%m")
    bq = scope(user, branch)
    live = {"deleted": {"$ne": True}, **bq}
    invs = await db.invoices.find({"date": {"$regex": f"^{month}"}, **LIVE_INVOICE, **live}, {"_id": 0}).to_list(20000)
    cns = await db.credit_notes.find({"date": {"$regex": f"^{month}"}, "deleted": {"$ne": True}}, {"_id": 0}).to_list(5000)
    src = {i["id"]: i for i in await db.invoices.find({"id": {"$in": [c["invoice_id"] for c in cns]}, **bq}, {"_id": 0, "id": 1, "code": 1, "account_id": 1, "interstate": 1, "place_of_supply": 1}).to_list(5000)}
    cns = [c for c in cns if c["invoice_id"] in src]
    accs = {a["id"]: a for a in await db.accounts.find({"id": {"$in": list({i["account_id"] for i in invs} | {i["account_id"] for i in src.values()})}}, {"_id": 0, "id": 1, "name": 1, "gstin": 1}).to_list(10000)}
    heads = ("taxable", "cgst", "sgst", "igst")
    b2b, b2c, notes = [], dict.fromkeys(heads, 0), []
    for i in invs:
        a = accs.get(i["account_id"]) or {}
        row = {"invoice": i["code"], "date": i["date"], "client": a.get("name"), "gstin": a.get("gstin"), "taxable": i.get("subtotal"), "cgst": i.get("cgst"), "sgst": i.get("sgst"),
               "igst": i.get("igst"), "total": i.get("total"), "place_of_supply": i.get("place_of_supply")}
        if a.get("gstin"):
            b2b.append(row)
        else:
            for k in heads:
                b2c[k] += num(row[k])
    for c in cns:
        i = src[c["invoice_id"]]
        a = accs.get(i["account_id"]) or {}
        g = num(c.get("gst"))
        row = {"note": c["code"], "date": c["date"], "invoice": i["code"], "client": a.get("name"), "gstin": a.get("gstin"), "taxable": money(num(c["amount"]) - g),
               "cgst": 0 if i.get("interstate") else money(g / 2), "sgst": 0 if i.get("interstate") else money(g - money(g / 2)), "igst": g if i.get("interstate") else 0, "total": num(c["amount"])}
        notes.append(row)
        if not a.get("gstin"):
            for k in heads:
                b2c[k] -= num(row[k])
    out_tax = round(sum(num(i.get("gst")) for i in invs) - sum(num(c.get("gst")) for c in cns), 2)
    taxable = round(sum(num(i.get("subtotal")) for i in invs) - sum(c["taxable"] for c in notes), 2)
    itc = await _sum("vendor_bills", {"bill_date": {"$regex": f"^{month}"}, **CHECKED_BILL, **bq}, "gst")
    waiting = await _sum("vendor_bills", {"bill_date": {"$regex": f"^{month}"}, "status": "draft", **bq}, "gst")
    exp_gst = await _sum("expenses", {"date": {"$regex": f"^{month}"}, **SPENT, "category": {"$ne": "tax_payment"}, **bq}, "gst")
    return {"month": month, "gstr1_b2b": b2b, "gstr1_b2c": {k: round(v, 2) for k, v in b2c.items()}, "credit_notes": notes,
            "gstr3b": {"outward_taxable": taxable, "output_tax": out_tax, "itc_purchases": itc, "itc_expenses": exp_gst, "itc_waiting": waiting,
                       "net_payable": round(out_tax - itc - exp_gst, 2)},
            "note": "For the accountant to check before filing. Input credit counts only bills marked as checked, and must also show in GSTR-2B."}


@router.get("/finance/tds")
async def tds(user=Depends(require("finance", "r")), frm: str = "", to: str = "", branch: str = ""):
    """TDS we deducted, each amount once: on the bill (when it is booked), or on the payment if the bill had none."""
    t = today_ist()
    frm = frm or t.replace(day=1).isoformat()
    to = to or t.isoformat()
    bq = scope(user, branch)
    between = {"$gte": frm, "$lte": to}
    names = {v["id"]: v for v in await db.vendors.find({}, {"_id": 0, "id": 1, "name": 1, "pan": 1, "gstin": 1}).to_list(10000)}
    found = []
    for b in await db.vendor_bills.find({"bill_date": between, **CHECKED_BILL, "tds": {"$gt": 0}, "deleted": {"$ne": True}, **bq}, {"_id": 0}).to_list(20000):
        found.append((b["bill_date"], b["vendor_id"], num(b.get("subtotal")), num(b["tds"]), b.get("code")))
    for b in await db.sc_bills.find({"period_to": between, "status": {"$in": ["approved", "paid"]}, "tds": {"$gt": 0}, "deleted": {"$ne": True}, **await branch_projects(bq)}, {"_id": 0}).to_list(20000):
        found.append((b["period_to"], b["vendor_id"], num(b.get("gross")), num(b["tds"]), b.get("code")))
    pays = await db.vendor_payments.find({"date": between, "status": "paid", "tds": {"$gt": 0}, "deleted": {"$ne": True}, **bq}, {"_id": 0}).to_list(20000)
    on_bill = set()
    for k, coll in (("vendor_bill_id", "vendor_bills"), ("sc_bill_id", "sc_bills")):
        on_bill |= {b["id"] for b in await db[coll].find({"id": {"$in": [p[k] for p in pays if p.get(k)]}, "tds": {"$gt": 0}}, {"_id": 0, "id": 1}).to_list(20000)}
    for p in pays:
        if p.get("vendor_bill_id") not in on_bill and p.get("sc_bill_id") not in on_bill:
            found.append((p["date"], p["vendor_id"], num(p["amount"]) + num(p["tds"]), num(p["tds"]), p.get("code")))
    deducted = []
    for on, vid, base, amt, ref in sorted(found, key=lambda x: str(x[0])):
        v = names.get(vid) or {}
        pan = v.get("pan") or str(v.get("gstin") or "")[2:12]
        deducted.append({"date": on, "vendor": v.get("name"), "pan": pan or None, "ref": ref, "paid": base, "tds": amt, "section": ST.tds_section(on, pan), "deposit_by": ST.tds_deposit_due(on)})
    rec = await db.receipts.find({"date": between, "status": "confirmed", "tds": {"$gt": 0}, "deleted": {"$ne": True}, **bq}, {"_id": 0}).to_list(20000)
    clients = {a["id"]: a["name"] for a in await db.accounts.find({"id": {"$in": [r["account_id"] for r in rec]}}, {"_id": 0, "id": 1, "name": 1}).to_list(10000)}
    by_client = [{"date": r["date"], "client": clients.get(r["account_id"]), "receipt": r["code"], "tds": num(r.get("tds"))} for r in rec]
    return {"from": frm, "to": to, "deducted_by_us": deducted, "deducted_by_clients": by_client,
            "total_deducted": round(sum(x["tds"] for x in deducted), 2), "total_by_clients": round(sum(x["tds"] for x in by_client), 2)}


async def profit(bq, frm, to, project_id=""):
    """Income and cost of a period without GST. Used by the P&L report and the CEO view, so both always show the same figure."""
    q = {**bq, **({"project_id": project_id} if project_id else {})}
    between = {"$gte": frm, "$lte": to}
    income = await _sum("invoices", {**q, "date": between, **LIVE_INVOICE}, "subtotal")
    income -= without_gst(await _rows("credit_notes", {**q, "date": between}, "amount", "gst"))
    mat = await _sum("vendor_bills", {**q, "bill_date": between}, "subtotal")
    by_project = {"project_id": project_id} if project_id else await branch_projects(bq)
    sc = await _sum("sc_bills", {**by_project, "period_to": between, "status": {"$in": ["approved", "paid"]}}, "gross")
    exp = await expense_cost({**q, "date": between})
    pay = 0.0
    if not project_id:
        here = None if not bq else {e["id"] for e in await db.employees.find(bq, {"_id": 0, "id": 1}).to_list(20000)}
        for r in await db.payroll_runs.find({"month": {"$gte": frm[:7], "$lte": to[:7]}, "status": {"$in": ["approved", "paid"]}, "deleted": {"$ne": True}}, {"_id": 0, "month": 1, "lines": 1}).to_list(500):
            a, b = f"{r['month']}-01", month_end(r["month"])
            part = ((d(min(to, b)) - d(max(frm, a))).days + 1) / d(b).day  # a period that covers ten days of a month has ten days of its salaries
            pay += part * sum(num(ln.get("gross")) + num(ln.get("employer")) for ln in r.get("lines") or [] if here is None or ln.get("employee_id") in here)
    return round(income, 2), {"material_and_services": mat, "subcontract": sc, "expenses": exp, "payroll": round(pay, 2)}


@router.get("/finance/pnl")
async def pnl(user=Depends(require("finance", "r")), frm: str = "", to: str = "", project_id: str = "", branch: str = ""):
    t = today_ist()
    frm = frm or date(t.year if t.month >= 4 else t.year - 1, 4, 1).isoformat()
    to = to or t.isoformat()
    inc, costs = await profit(scope(user, branch), frm, to, project_id)
    cost = round(sum(costs.values()), 2)
    return {"from": frm, "to": to, "income": inc, "costs": costs, "total_cost": cost, "gross_margin": round(inc - cost, 2),
            "gross_margin_pct": round((inc - cost) / inc * 100, 1) if inc else None,
            "note": "Without GST, and less credit notes. Material counts when the vendor's bill is entered. Payroll includes our share of PF and ESI, and is left out when you pick one project."}


@router.get("/finance/cashflow")
async def cashflow(user=Depends(require("finance", "r")), months: int = 6, branch: str = ""):
    """Money that really moved, month by month (a salary paid on 5 November is November's money)."""
    t = today_ist()
    bq = scope(user, branch)
    months = min(max(months, 1), 36)
    keys = [H.add_months(t.replace(day=1), -k).strftime("%Y-%m") for k in range(months - 1, -1, -1)]
    out = {k: {"month": k, "in": 0.0, "out": 0.0} for k in keys}
    for on, _, amt, _ in await money_moved(bq, frm=f"{keys[0]}-01"):
        r = out.get(str(on)[:7])
        if r:
            r["in" if amt > 0 else "out"] += abs(amt)
    return [{"month": k, "in": round(r["in"], 2), "out": round(r["out"], 2), "net": round(r["in"] - r["out"], 2)} for k, r in out.items()]


@router.get("/finance/credit-report")
async def credit_report(user=Depends(require("finance", "r")), fmt: str = "json"):
    rec = await receivables(user)
    t = today_ist()
    rows = []
    for r in rec["rows"]:
        late = [i for i in r["invoices"] if i["overdue_days"] > 0]
        last = await db.activities.find_one({"account_id": r["account_id"], "deleted": {"$ne": True}}, {"_id": 0}, sort=[("created_at", -1)]) if late else None
        for i in late:
            rows.append({"client": r["client"], "invoice": i["code"], "due_date": i["due_date"], "overdue_days": i["overdue_days"], "balance": i["balance"],
                         "last_follow_up": ist_day((last or {}).get("created_at")) or "", "note": (last or {}).get("subject")})
    rows.sort(key=lambda x: -x["overdue_days"])
    if fmt == "pdf":
        s = await get_settings()
        L = Letterhead("Daily credit report", s, subtitle=f"Overdue invoices as of {t.strftime('%d %b %Y')}")
        L.table(["Client", "Invoice", "Due", "Days overdue", "Balance", "Last follow-up"], [[x["client"], x["invoice"], x["due_date"], x["overdue_days"], ind(x["balance"]), x["last_follow_up"]] for x in rows],
                widths=[26, 18, 12, 10, 14, 14], align=list("LLLRRL"))
        L.totals([("Total overdue", sum(x["balance"] for x in rows))])
        return Response(L.build(), media_type="application/pdf", headers={"Content-Disposition": 'inline; filename="credit-report.pdf"'})
    return {"date": t.isoformat(), "rows": rows, "total": round(sum(x["balance"] for x in rows), 2)}


@router.get("/finance/tally.xml")
async def tally_export(user=Depends(require("finance", "e")), frm: str = "", to: str = ""):
    """Sales and credit note vouchers in Tally XML (import into Tally Prime: Gateway -> Import -> Vouchers). Check ledger names first."""
    from xml.sax.saxutils import escape as x
    t = today_ist()
    frm = frm or t.replace(day=1).isoformat()
    to = to or t.isoformat()
    s = await get_settings()
    invs = await db.invoices.find({"date": {"$gte": frm, "$lte": to}, "status": {"$in": ["issued", "part_paid", "paid"]}, "itype": {"$ne": "proforma"}, "deleted": {"$ne": True}}, {"_id": 0}).to_list(10000)
    accs = {a["id"]: a["name"] for a in await db.accounts.find({}, {"_id": 0, "id": 1, "name": 1}).to_list(5000)}
    company = x(s.get("tally_company") or s.get("company_name") or "Sellandiamman Power Infra")
    vouchers = []

    def voucher(kind, code, on, party, taxable, cgst, sgst, igst, total):
        """A sale debits the client and credits sales and tax; a credit note is the same the other way round."""
        side = 1 if kind == "Sales" else -1

        def entry(ledger, amount, debit):
            sign = -1 if debit == (side == 1) else 1
            return (f"<ALLLEDGERENTRIES.LIST><LEDGERNAME>{ledger}</LEDGERNAME><ISDEEMEDPOSITIVE>{'Yes' if sign < 0 else 'No'}</ISDEEMEDPOSITIVE>"
                    f"<AMOUNT>{sign * amount:.2f}</AMOUNT></ALLLEDGERENTRIES.LIST>")
        entries = [entry(party, total, True), entry("Sales - Works Contract", taxable, False)]
        entries += [entry(led, amt, False) for led, amt in (("Output CGST", cgst), ("Output SGST", sgst), ("Output IGST", igst)) if amt]
        vouchers.append(f'<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="{kind}" ACTION="Create"><DATE>{on.replace("-", "")}</DATE><VOUCHERNUMBER>{x(code)}</VOUCHERNUMBER>'
                        f"<PARTYLEDGERNAME>{party}</PARTYLEDGERNAME><VOUCHERTYPENAME>{kind}</VOUCHERTYPENAME>{''.join(entries)}</VOUCHER></TALLYMESSAGE>")
    for i in invs:
        voucher("Sales", i["code"], i["date"], x(accs.get(i["account_id"]) or "Client"), num(i.get("subtotal")), num(i.get("cgst")), num(i.get("sgst")), num(i.get("igst")), num(i["total"]))
    for c in await db.credit_notes.find({"date": {"$gte": frm, "$lte": to}, "deleted": {"$ne": True}}, {"_id": 0}).to_list(5000):
        g = num(c.get("gst"))
        inter = c.get("interstate")
        voucher("Credit Note", c["code"], c["date"], x(accs.get(c.get("account_id")) or "Client"), money(num(c["amount"]) - g), 0 if inter else money(g / 2), 0 if inter else money(g - money(g / 2)), g if inter else 0, num(c["amount"]))
    xml = (f"<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME>"
           f"<STATICVARIABLES><SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>{''.join(vouchers)}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>")
    await audit(user, "tally_export", "invoices", None, {"from": frm, "to": to, "count": len(vouchers)})
    return Response(xml, media_type="application/xml", headers={"Content-Disposition": f'attachment; filename="tally-sales-{frm}-{to}.xml"'})


@router.get("/finance/upi/{invoice_id}")
async def upi(invoice_id: str, user=Depends(current_user)):
    inv = await ENG.get_record("invoices", user, invoice_id, raw=True)
    s = await get_settings()
    vpa = s.get("upi_id")
    if not vpa:
        raise HTTPException(409, "UPI is not set up yet (Settings → Collection account)")
    from urllib.parse import quote
    amt = num(inv.get("balance") if inv.get("balance") is not None else inv.get("total"))
    if amt <= 0:
        raise HTTPException(409, "This invoice is fully paid")
    uri = f"upi://pay?pa={quote(vpa)}&pn={quote(s.get('short_name') or 'SA Power Infra')}&am={amt:.2f}&cu=INR&tn={quote(inv['code'])}"
    from routes_auth import qr_svg
    return {"upi_uri": uri, "qr_svg": qr_svg(uri), "amount": amt, "bank_details": s.get("bank_details")}


# ====================================================================== expiry calendar
@router.get("/calendar/expiries")
async def expiries(user=Depends(staff_user), days: int = 60):
    t = today_ist()
    lim = (t + timedelta(days=days)).isoformat()
    out = []

    async def add(coll, field, label_fn, link, module, extra=None):
        if not can(user, module, "r"):
            return
        for r in await db[coll].find({field: {"$lte": lim, "$ne": None}, "deleted": {"$ne": True}, **(extra or {})}, {"_id": 0}).to_list(2000):
            v = r.get(field)
            if not v:
                continue
            out.append({"what": label_fn(r), "kind": coll, "date": v, "days_left": (d(v) - t).days, "link": f"{link}/{r['id']}"})

    await add("compliance_items", "valid_until", lambda r: r["name"], "/erp/e/compliance_items", "compliance")
    for f, lab in (("insurance_until", "insurance"), ("fitness_until", "fitness"), ("permit_until", "permit"), ("puc_until", "PUC"), ("driver_licence_until", "driver licence")):
        await add("vehicles", f, lambda r, lab=lab: f"{r['reg_no']} {lab}", "/erp/e/vehicles", "plant", {"status": {"$ne": "sold"}})
    await add("instruments", "calibration_due", lambda r: f"{r['name']} calibration", "/erp/e/instruments", "testing")
    await add("bank_guarantees", "valid_until", lambda r: f"BG {r['bg_no']} ({r['bank']})", "/erp/e/bank_guarantees", "tenders", {"status": "active"})
    await add("workers", "permit_valid_until", lambda r: f"{r['name']} wireman permit", "/erp/e/workers", "subcon", {"active": True})
    await add("workers", "medical_fit_until", lambda r: f"{r['name']} medical fitness", "/erp/e/workers", "subcon", {"active": True})
    await add("authorised_persons", "valid_until", lambda r: f"{r['name']} HT authorisation", "/erp/e/authorised_persons", "hse")
    await add("trainings", "valid_until", lambda r: f"{r['person']} {label_of('x', r.get('course'))}", "/erp/e/trainings", "hse")
    await add("amc_contracts", "end", lambda r: r["title"] if "AMC" in r["title"] else f"AMC {r['title']}", "/erp/e/amc_contracts", "service", {"status": "active"})
    await add("vendors", "licence_valid_until", lambda r: f"{r['name']} licence", "/erp/e/vendors", "procurement", {"active": True})
    await add("prequal_docs", "valid_until", lambda r: r["name"], "/erp/e/prequal_docs", "tenders")
    await add("employees", "licence_valid_until", lambda r: f"{r['name']} licence", "/erp/e/employees", "hr", {"status": "active"})
    out.sort(key=lambda x: x["date"])
    return out
