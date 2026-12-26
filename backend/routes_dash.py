"""Role dashboards, the CEO dashboard (health score, pillars, alerts, PDF report) and the reports centre."""
from datetime import date, timedelta
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

import engine as ENG
import registry as REG
from catalog import label_of
from core import now, db, require, staff_user, can, today_ist, now_iso, new_id, get_settings, audit, REQ_BRANCH, ist_range, many, branch_filter
from hooks import num
from routes_ops import project_numbers, planned_percent, receivables, payables, balances, expiries, profit, scope, branch_projects
from routes_entities import cell_text, csv_file, xlsx
from todo import todo_for, waiting_approvals
from pdf import Letterhead, ind

router = APIRouter()


def d(x):
    return date.fromisoformat(str(x)[:10]) if x else None


def rng(frm, to):
    t = today_ist()
    to_d = d(to) or t
    frm_d = d(frm) or (to_d - timedelta(days=29))
    span = (to_d - frm_d).days + 1
    prev_to = frm_d - timedelta(days=1)
    prev_frm = prev_to - timedelta(days=span - 1)
    return frm_d.isoformat(), to_d.isoformat(), prev_frm.isoformat(), prev_to.isoformat()


async def ssum(coll, q, field):
    rows = await db[coll].find({**q, "deleted": {"$ne": True}}, {"_id": 0, field: 1}).to_list(100000)
    return round(sum(float(r.get(field) or 0) for r in rows), 2)


def kpi(key, label, value, prev=None, fmt="int", link=None, good="up"):
    k = {"key": key, "label": label, "value": value, "fmt": fmt}
    if prev is not None and value is not None:
        k["prev"] = prev
        if fmt == "pct":
            k["change_pts"] = round(value - prev, 1)  # a margin going from 10% to 12% is up 2 points, not 20%
        else:
            k["change_pct"] = round((value - prev) / abs(prev) * 100, 1) if prev else None
        k["good"] = good
    if link:
        k["link"] = link
    return k


async def scoped(coll, user, q=None):
    e = REG.E.get(coll)
    base = await ENG.scope_filter(e, user) if e else {"deleted": {"$ne": True}}
    return {"$and": [base, q or {}]}


async def cnt(coll, user, q=None):
    return await db[coll].count_documents(await scoped(coll, user, q))


async def home_numbers(user):
    """At most four numbers for the home screen, the ones this job is measured by."""
    role, t = user["role"], today_ist()
    today = t.isoformat()
    live = {"status": {"$in": ["mobilising", "in_progress", "testing"]}}
    open_ = {"status": {"$nin": ["resolved", "closed"]}}
    this_month = ist_range(t.replace(day=1).isoformat(), today)
    if role in ("super_admin", "director", "branch_manager", "auditor"):
        k = []
        if can(user, "finance", "r"):
            rec, bal = await receivables(user), await balances(user)
            k = [kpi("cash", "Cash & bank", bal["total"], fmt="inr", link="/erp/finance")] if bal["accounts"] else []
            k.append(kpi("overdue", "Clients are late with", rec["overdue"], fmt="inr", link="/erp/finance?tab=collect"))
        return k + [kpi("open_projects", "Live projects", await cnt("projects", user, live), link="/erp/e/projects"),
                    kpi("new_leads", "New leads in 7 days", await cnt("leads", user, {"created_at": ist_range((t - timedelta(days=6)).isoformat(), today)}), link="/erp/crm")]
    if role == "sales":
        return [kpi("open", "Open leads", await cnt("leads", user, {"stage": {"$nin": ["won", "lost"]}}), link="/erp/crm"), kpi("quoted", "Waiting for an answer", await cnt("leads", user, {"stage": {"$in": ["quoted", "negotiation"]}}), link="/erp/crm"),
                kpi("won_m", "Won this month", await cnt("leads", user, {"stage": "won", "won_at": this_month}))]
    if role == "estimator":
        return [kpi("boq", "Estimates in draft", await cnt("boqs", user, {"status": "draft"}), link="/erp/e/boqs"), kpi("sent", "Proposals with clients", await cnt("proposals", user, {"status": "sent"}), link="/erp/e/proposals")]
    if role == "tender_exec":
        return [kpi("tenders", "Tenders to submit", await cnt("tenders", user, {"status": {"$in": ["identified", "preparing"]}}), link="/erp/e/tenders"),
                kpi("open", "Waiting for results", await cnt("tenders", user, {"status": {"$in": ["submitted", "tech_qualified", "financial_opened"]}}), link="/erp/e/tenders")]
    if role in ("project_manager", "site_engineer"):
        return [kpi("projects", "My live projects", await cnt("projects", user, live), link="/erp/e/projects"), kpi("snags", "Open snags", await cnt("snags", user, {"status": "open"}), link="/erp/e/snags"),
                kpi("permits", "Active permits", await cnt("permits", user, {"status": "active"}), link="/erp/e/permits")]
    if role == "liaison":
        return [kpi("open", "Open applications", await cnt("liaisons", user, {"stage": {"$nin": ["energised", "closed"]}}), link="/erp/e/liaisons")]
    if role == "qaqc":
        return [kpi("ncr", "Open quality problems", await cnt("ncrs", user, {"status": {"$ne": "closed"}}), link="/erp/e/ncrs"), kpi("draft", "Certificates to issue", await cnt("test_reports", user, {"status": "draft"}), link="/erp/e/test_reports")]
    if role == "safety":
        return [kpi("permits", "Active permits", await cnt("permits", user, {"status": "active"}), link="/erp/e/permits"), kpi("inc", "Open incidents", await cnt("incidents", user, {"status": {"$ne": "closed"}}), link="/erp/e/incidents")]
    if role == "purchase":
        return [kpi("pr", "Requests to order", await cnt("purchase_requests", user, {"status": "approved"}), link="/erp/e/purchase_requests"),
                kpi("po", "Orders on the way", await cnt("purchase_orders", user, {"status": {"$in": ["sent", "partly_received"]}}), link="/erp/e/purchase_orders")]
    if role == "store":
        return [kpi("grn", "Goods to post", await cnt("grns", user, {"status": "draft"}), link="/erp/e/grns"), kpi("transit", "On the road", await cnt("material_moves", user, {"status": "in_transit"}), link="/erp/e/material_moves")]
    if role == "accounts":
        rec, bal, owe = await receivables(user), await balances(user), await payables(user)
        return [kpi("cash", "Cash & bank", bal["total"], fmt="inr", link="/erp/finance"), kpi("overdue", "Clients are late with", rec["overdue"], fmt="inr", link="/erp/finance?tab=collect"),
                kpi("late_pay", "We are late with", owe["overdue"], fmt="inr", link="/erp/finance?tab=pay"), kpi("receivable", "Clients owe us", rec["total"], fmt="inr", link="/erp/finance?tab=collect")]
    if role == "hr":
        return [kpi("staff", "People", await cnt("employees", user, {"status": {"$ne": "left"}}), link="/erp/e/employees"), kpi("today", "Checked in today", await cnt("attendance", user, {"date": today}), link="/erp/e/attendance"),
                kpi("leave", "On leave today", await cnt("leaves", user, {"status": "approved", "from_date": {"$lte": today}, "to_date": {"$gte": today}}), link="/erp/e/leaves")]
    if role in ("service_manager", "technician"):
        return [kpi("open", "Open requests", await cnt("tickets", user, open_), link="/erp/e/tickets"), kpi("breach", "Past the promised time", await cnt("tickets", user, {"sla_breached": True, **open_}), link="/erp/e/tickets"),
                kpi("visits", "Visits in 7 days", await cnt("pm_jobs", user, {"status": "scheduled", "scheduled_on": {"$lte": (t + timedelta(days=7)).isoformat()}}), link="/erp/e/pm_jobs")]
    if role == "marketing":
        return [kpi("leads_m", "Leads this month", await cnt("leads", user, {"created_at": this_month}), link="/erp/marketing"), kpi("won_m", "Won this month", await cnt("leads", user, {"stage": "won", "won_at": this_month}))]
    return []


async def home_projects(user, limit=6):
    """The live projects a person follows, with how far they are and how far the plan says they should be."""
    if user["role"] not in ("super_admin", "director", "branch_manager", "project_manager", "site_engineer"):
        return []
    live = await db.projects.find(await scoped("projects", user, {"status": {"$in": ["mobilising", "in_progress", "testing"]}}), {"_id": 0}).sort("end_date", 1).to_list(200)
    plan = {}
    for m in await db.milestones.find({"project_id": {"$in": [p["id"] for p in live]}, "deleted": {"$ne": True}}, {"_id": 0}).to_list(20000):
        plan.setdefault(m["project_id"], []).append(m)
    names = {a["id"]: a["name"] for a in await db.accounts.find({"id": {"$in": [p.get("account_id") for p in live]}}, {"_id": 0, "id": 1, "name": 1}).to_list(500)}
    out = [{"id": p["id"], "name": p["name"], "client": names.get(p.get("account_id")), "percent": num(p.get("percent_complete")), "planned": planned_percent(p, plan.get(p["id"], [])), "end_date": p.get("end_date"),
            "status": p["status"]} for p in live]
    out.sort(key=lambda p: p["percent"] - (p["planned"] or 0))  # the ones furthest behind first
    return out[:limit]


async def all_numbers(user):
    """The numbers in the `overview` tool for AI agents. The group's HQ app picks them out by key and by place in this list, so they keep
    both whatever the home screen shows. New ones go at the end."""
    role, t = user["role"], today_ist()
    today, in7, in30 = t.isoformat(), (t + timedelta(days=7)).isoformat(), (t + timedelta(days=30)).isoformat()
    month = ist_range(t.replace(day=1).isoformat(), today)
    live = {"status": {"$in": ["mobilising", "in_progress", "testing"]}}
    open_ = {"status": {"$nin": ["resolved", "closed"]}}
    follow = {"next_follow_up": {"$lte": today + "T23:59"}}
    boss = [("new_leads", "New leads (7 days)", "leads", {"created_at": ist_range((t - timedelta(days=6)).isoformat(), today)}),
            ("open_projects", "Live projects", "projects", live), ("approvals", "Waiting for approval", "approvals", {"status": "pending", **branch_filter(user)}),
            ("open_tickets", "Open service requests", "tickets", open_)]
    bids = [("boq", "Estimates in draft", "boqs", {"status": "draft"}), ("tenders", "Tenders in preparation", "tenders", {"status": {"$in": ["identified", "preparing"]}}),
            ("bg", "BGs expiring (30 days)", "bank_guarantees", {"status": "active", "valid_until": {"$lte": in30}})]
    site = [("projects", "My live projects", "projects", live), ("dpr", "Daily reports today", "dprs", {"date": today}), ("snags", "Open snags", "snags", {"status": "open"}),
            ("permits", "Active permits", "permits", {"status": "active"})]
    service = [("open", "Open requests", "tickets", open_), ("breach", "Past target", "tickets", {"sla_breached": True, **open_}),
               ("visits", "Visits this week", "pm_jobs", {"status": "scheduled", "scheduled_on": {"$lte": in7}})]
    counted = {
        "super_admin": boss, "director": boss, "branch_manager": boss, "auditor": boss, "estimator": bids, "tender_exec": bids,
        "project_manager": site, "site_engineer": site, "service_manager": service, "technician": service,
        "sales": [("my_new", "My new leads", "leads", {"stage": "new"}), ("follow", "Follow-ups due", "leads", {**follow, "stage": {"$nin": ["won", "lost"]}}),
                  ("quoted", "Quoted", "leads", {"stage": {"$in": ["quoted", "negotiation"]}}), ("won_m", "Won this month", "leads", {"stage": "won", "won_at": month})],
        "liaison": [("open", "Open applications", "liaisons", {"stage": {"$nin": ["energised", "closed"]}}),
                    ("follow", "Follow-ups due", "liaisons", {**follow, "stage": {"$nin": ["energised", "closed"]}})],
        "qaqc": [("ncr", "Open NCRs", "ncrs", {"status": {"$ne": "closed"}}), ("cal", "Instruments due for calibration (30 days)", "instruments", {"calibration_due": {"$lte": in30}}),
                 ("draft", "Test reports to issue", "test_reports", {"status": "draft"})],
        "safety": [("permits", "Active permits", "permits", {"status": "active"}), ("req", "Permits to approve", "permits", {"status": "requested"}),
                   ("inc", "Open incidents", "incidents", {"status": {"$ne": "closed"}})],
        "purchase": [("pr", "Approved requests to buy", "purchase_requests", {"status": "approved"}),
                     ("po", "POs awaiting delivery", "purchase_orders", {"status": {"$in": ["sent", "partly_received"]}}),
                     ("vreg", "New vendor registrations", "vendor_registrations", {"status": "new"})],
        "store": [("grn", "GRNs to post", "grns", {"status": "draft"}), ("transit", "Transfers in transit", "material_moves", {"status": "in_transit"}),
                  ("drums", "Cable drums at site", "cable_drums", {"status": "at_site"})],
        "accounts": [("pending", "Payments to confirm", "receipts", {"status": "pending"}), ("bills", "Vendor bills to verify", "vendor_bills", {"status": "draft"})],
        "hr": [("leave", "Leave requests", "leaves", {"status": "pending_approval"}), ("flags", "Attendance flags today", "attendance", {"date": today, "flag": {"$nin": ["", None]}}),
               ("apps", "New job applications", "job_applications", {"status": "new"})],
        "marketing": [("leads_m", "Leads this month", "leads", {"created_at": month}), ("posts", "Scheduled posts", "insights", {"status": "scheduled"})],
    }
    k = [kpi(key, label, await cnt(coll, user, q)) for key, label, coll, q in counted.get(role, [])]
    if role == "accounts":
        k = [kpi("overdue", "Overdue receivables", (await receivables(user))["overdue"], fmt="inr"), kpi("cash", "Cash & bank", (await balances(user))["total"], fmt="inr")] + k
    elif counted.get(role) is boss and can(user, "finance", "r"):
        k.append(kpi("overdue", "Overdue receivables", (await receivables(user))["overdue"], fmt="inr"))
    have = {x["key"] for x in k}
    return k + [x for x in await home_numbers(user) if x["key"] not in have]


@router.get("/dashboard")
async def dashboard(user=Depends(staff_user), numbers: str = ""):
    todo = await todo_for(user)
    waiting = await waiting_approvals(user)
    return {"todo": todo[:24], "todo_total": sum(x["n"] for x in todo), "projects": await home_projects(user),
            "kpis": await all_numbers(user) if numbers == "all" else (await home_numbers(user))[:4],
            "approvals": [{"id": a["id"], "title": a["title"], "amount": a.get("amount"), "at": a["created_at"], "doc_entity": a["doc_entity"], "doc_id": a["doc_id"]} for a in waiting]}


# ====================================================================== CEO dashboard
RECORDABLE = ("lti", "medical", "fatality")
LOST_TIME = ("lti", "fatality")


async def period_numbers(frm, to, bq):
    days = {"$gte": frm, "$lte": to}
    alive = {"deleted": {"$ne": True}}
    bp = await branch_projects(bq)  # safety, variations: they follow their project's branch
    won = await db.projects.find({**bq, "wo_date": days, "status": {"$ne": "cancelled"}, **alive}, {"_id": 0, "contract_value": 1}).to_list(5000)
    extra = await ssum("variations", {**bp, "status": "client_approved", "client_approved_on": days}, "amount")
    revenue, costs = await profit(bq, frm, to)
    margin = round(revenue - sum(costs.values()), 2)
    span = {"$gte": frm, "$lte": to + "T23:59:59"}
    return {"order_intake": round(sum(num(p.get("contract_value")) for p in won) + extra, 2), "revenue": revenue,
            "collected": await ssum("receipts", {**bq, "date": days, "status": "confirmed"}, "amount"),
            "leads": await db.leads.count_documents({**bq, "created_at": ist_range(frm, to), **alive}),
            "won_leads": await db.leads.count_documents({**bq, "stage": "won", "won_at": ist_range(frm, to), **alive}),
            "gross_margin": margin, "gross_margin_pct": round(margin / revenue * 100, 1) if revenue > 0 else None,
            "recordable_incidents": await db.incidents.count_documents({**bp, "occurred_at": span, "kind": {"$in": list(RECORDABLE)}, **alive}),
            "lost_time": await db.incidents.count_documents({**bp, "occurred_at": span, "kind": {"$in": list(LOST_TIME)}, **alive}),
            "near_misses": await db.incidents.count_documents({**bp, "occurred_at": span, "kind": "near_miss", **alive})}


async def lead_funnel(bq, frm, to):
    """Of the leads that came in during the period: how many got at least this far."""
    order = ["new", "contacted", "survey_scheduled", "survey_done", "estimating", "quoted", "negotiation", "won"]
    leads = await db.leads.find({**bq, "created_at": ist_range(frm, to), "deleted": {"$ne": True}}, {"_id": 0, "id": 1, "stage": 1, "first_response_at": 1}).to_list(50000)
    ids = [x["id"] for x in leads]
    quoted = {p["lead_id"] for p in await db.proposals.find({"lead_id": {"$in": ids}, "sent_at": {"$ne": None}, "deleted": {"$ne": True}}, {"_id": 0, "lead_id": 1}).to_list(50000)}
    surveyed = {x["lead_id"] for x in await db.surveys.find({"lead_id": {"$in": ids}, "status": "done", "deleted": {"$ne": True}}, {"_id": 0, "lead_id": 1}).to_list(50000)}

    def got(x):  # a lead that was lost or put on hold still counts as far as it went
        at = order.index(x["stage"]) if x.get("stage") in order else 0
        return max(at, 1 if x.get("first_response_at") else 0, 3 if x["id"] in surveyed else 0, 5 if x["id"] in quoted else 0)
    reached = [got(x) for x in leads]
    return [{"stage": lab, "count": sum(1 for r in reached if r >= n)} for lab, n in (("Received", 0), ("Contacted", 1), ("Survey done", 3), ("Quoted", 5), ("Won", 7))]


def clamp(x, lo=0, hi=100):
    return max(lo, min(hi, x))


@router.get("/ceo")
async def ceo(user=Depends(require("ceo", "r")), frm: str = "", to: str = "", branch: str = ""):
    frm, to, pfrm, pto = rng(frm, to)
    bq = scope(user, branch)
    bp = await branch_projects(bq)
    alive = {"deleted": {"$ne": True}}
    cur = await period_numbers(frm, to, bq)
    prev = await period_numbers(pfrm, pto, bq)
    live = await db.projects.find({**bq, "status": {"$in": ["planned", "mobilising", "in_progress", "testing", "on_hold"]}, **alive}, {"_id": 0}).to_list(500)
    order_book, health = 0.0, []
    accs = {a["id"]: a["name"] for a in await db.accounts.find({}, {"_id": 0, "id": 1, "name": 1}).to_list(5000)}
    users = {u["id"]: u["name"] for u in await db.users.find({}, {"_id": 0, "id": 1, "name": 1}).to_list(2000)}
    plan = {}
    for m in await db.milestones.find({"project_id": {"$in": [p["id"] for p in live]}, **alive}, {"_id": 0}).to_list(20000):
        plan.setdefault(m["project_id"], []).append(m)
    t = today_ist()
    for p in live:
        n = await project_numbers(p)
        order_book += max(n["contract_value"] - n["billed"], 0)
        if p["status"] == "planned":  # won but not begun: work in hand, nothing to be late with yet
            continue
        planned = planned_percent(p, plan.get(p["id"], []))
        sched_var = round(n["percent_complete"] - planned, 1) if planned is not None else None
        fm_pct = n["forecast_margin_pct"]
        risk = "red" if (sched_var is not None and sched_var < -15) or (fm_pct is not None and fm_pct < 5) else \
               "amber" if (sched_var is not None and sched_var < -5) or n["over_under_billed"] < -0.1 * (n["contract_value"] or 1) else "green"
        health.append({"id": p["id"], "code": p.get("code"), "name": p["name"], "client": accs.get(p.get("account_id")), "manager": users.get(p.get("manager_id")),
                       "contract_value": n["contract_value"], "percent_complete": n["percent_complete"], "planned_percent": planned, "billed": n["billed"],
                       "billed_pct": round(n["billed"] / n["contract_value"] * 100, 1) if n["contract_value"] else 0, "over_under": n["over_under_billed"],
                       "schedule_variance": sched_var, "forecast_margin_pct": fm_pct, "cost_to_complete": n["cost_to_complete"], "risk": risk})
    # months of work in hand: the order book against the average month of the last year (fewer months for a young branch)
    year_ago = (t - timedelta(days=364)).isoformat()
    first = await db.invoices.find({**bq, "date": {"$gte": year_ago}, "status": {"$in": ["issued", "part_paid", "paid"]}, **alive}, {"_id": 0, "date": 1}).sort("date", 1).to_list(1)
    income12, _ = await profit(bq, year_ago, t.isoformat())
    months = max(((t - d(first[0]["date"])).days + 1) / 30.4375, 1) if first else 0
    monthly_rev = income12 / months if months else 0
    months_in_hand = round(order_book / monthly_rev, 1) if monthly_rev > 0 else None
    rec = await receivables(user)
    bal = await balances(user)
    owed = (await payables(user))["total"]
    tstat = {}
    for x in await db.tenders.find({**bq, **alive}, {"_id": 0, "status": 1, "value_estimate": 1, "our_quote": 1, "due_on": 1}).to_list(5000):
        if x["status"] in ("won", "lost", "tech_rejected", "cancelled") and str(x.get("due_on") or "9")[:10] < year_ago:
            continue  # decided more than a year ago
        g = tstat.setdefault(x["status"], {"count": 0, "value": 0.0})
        g["count"] += 1
        g["value"] += num(x.get("our_quote")) or num(x.get("value_estimate"))
    won_n = tstat.get("won", {}).get("count", 0)
    decided = won_n + tstat.get("lost", {}).get("count", 0) + tstat.get("tech_rejected", {}).get("count", 0)
    win_rate = round(won_n / decided * 100) if decided else None
    open_t = await db.tickets.count_documents({**bq, "status": {"$nin": ["resolved", "closed"]}, **alive})
    breached = await db.tickets.count_documents({**bq, "sla_breached": True, "status": {"$nin": ["resolved", "closed"]}, **alive})
    renewals = await db.amc_contracts.count_documents({**bq, "status": "active", "end": {"$lte": (t + timedelta(days=60)).isoformat()}, **alive})
    mh = await ssum("hse_manhours", {**bp, "month": {"$gte": frm[:7], "$lte": to[:7]}}, "man_hours")
    ltifr = round(cur["lost_time"] * 1_000_000 / mh, 2) if mh else None
    stuck = await db.approvals.count_documents({**bq, "status": "pending", "created_at": {"$lte": (now() - timedelta(days=2)).isoformat()}})
    exp = await expiries(user, 30)
    # ---- health score
    pillars = []
    before = prev["order_intake"]
    rise = (cur["order_intake"] - before) / before * 50 if before else (25 if cur["order_intake"] else 0)
    growth = clamp(50 + clamp(rise, -50, 50) + min(months_in_hand or 0, 6) * 5)
    pillars.append({"key": "growth", "label": "Order book & growth", "score": round(growth), "weight": 20,
                    "note": f"{months_in_hand:g} months of work in hand" if months_in_hand is not None else "Nothing invoiced yet, so months of work can't be worked out"})
    gm = cur["gross_margin_pct"]
    sized = [(h["forecast_margin_pct"], h["contract_value"]) for h in health if h["forecast_margin_pct"] is not None and h["contract_value"]]
    avg_fm = round(sum(m * v for m, v in sized) / sum(v for _, v in sized), 1) if sized else None  # a big project counts for more
    prof = clamp((avg_fm if avg_fm is not None else gm) * 4) if (avg_fm is not None or gm is not None) else 50
    pct = lambda v: f"{v}%" if v is not None else "not known"  # noqa: E731
    pillars.append({"key": "profit", "label": "Profit", "score": round(prof), "weight": 20, "note": f"Projects are forecast to make {pct(avg_fm)}; the books show {pct(gm)} for this period"})
    overdue_share = rec["overdue"] / rec["total"] if rec["total"] else 0
    cash = clamp(100 - overdue_share * 100 + (10 if bal["total"] > owed else -10))
    pillars.append({"key": "cash", "label": "Cash", "score": round(cash), "weight": 20,
                    "note": f"{round(overdue_share * 100)}% of what clients owe is overdue; cash in hand {'covers' if bal['total'] > owed else 'does not cover'} what we owe"})
    reds = sum(1 for h in health if h["risk"] == "red")
    ambers = sum(1 for h in health if h["risk"] == "amber")
    execu = clamp(100 - reds * 20 - ambers * 8) if health else 70
    pillars.append({"key": "execution", "label": "Project execution", "score": round(execu), "weight": 20, "note": f"{reds} at risk and {ambers} to watch, of {many(len(health), 'live project')}"})
    safe = clamp(100 - cur["recordable_incidents"] * 30 + min(cur["near_misses"], 5) * 2)
    pillars.append({"key": "safety", "label": "Safety", "score": round(safe), "weight": 10, "note": f"{many(cur['recordable_incidents'], 'injury', 'injuries')}, {many(cur['near_misses'], 'near-miss', 'near-misses')} reported"})
    serv = clamp(100 - (breached / open_t * 100 if open_t else 0) - renewals * 2)
    pillars.append({"key": "service", "label": "Service", "score": round(serv), "weight": 5, "note": f"{breached} of {many(open_t, 'open request')} past target, {many(renewals, 'AMC')} to renew in 60 days"})
    team = clamp(100 - stuck * 5)
    pillars.append({"key": "team", "label": "Team & approvals", "score": round(team), "weight": 5, "note": f"{many(stuck, 'approval')} waiting more than 2 days"})
    score = round(sum(p["score"] * p["weight"] for p in pillars) / sum(p["weight"] for p in pillars))
    # ---- alerts (evidence, money, who acts, due date)
    alerts = await build_alerts(health, rec, exp, stuck, breached, user)
    kpis = [kpi("order_intake", "New orders", cur["order_intake"], prev["order_intake"], "inr"),
            kpi("order_book", "Work still to bill", round(order_book, 2), None, "inr"),
            kpi("months", "Months of work in hand", months_in_hand, None, "1dp"),
            kpi("revenue", "Invoiced (without GST)", cur["revenue"], prev["revenue"], "inr"),
            kpi("gm", "Gross margin", gm, prev["gross_margin_pct"], "pct"),
            kpi("cash", "Cash & bank", bal["total"], None, "inr"),
            kpi("collected", "Collected", cur["collected"], prev["collected"], "inr"),
            kpi("receivables", "Clients owe us", rec["total"], None, "inr", good="down"),
            kpi("retention", "Retention held by clients", rec["retention_held"], None, "inr"),
            kpi("payables", "We owe vendors", owed, None, "inr", good="down"),
            kpi("leads", "Leads", cur["leads"], prev["leads"]),
            kpi("win_rate", "Tenders won (12 months)", win_rate, None, "pct")]
    return {"from": frm, "to": to, "prev_from": pfrm, "prev_to": pto, "score": score, "pillars": pillars, "kpis": kpis, "projects": health,
            "tenders": [{"status": label_of("tender_status", k), "key": k, **v} for k, v in tstat.items()], "win_rate": win_rate, "funnel": await lead_funnel(bq, frm, to),
            "service": {"open": open_t, "breached": breached, "renewals_60d": renewals},
            "safety": {"man_hours": mh, "ltifr": ltifr, "recordable": cur["recordable_incidents"], "near_misses": cur["near_misses"]},
            "stuck_approvals": stuck, "expiring": exp[:15], "alerts": alerts}


def risk_words(h):
    """Why a project is marked at risk, in a few words."""
    late, fm = h.get("schedule_variance"), h.get("forecast_margin_pct")
    say = [f"{-late:.0f}% behind the plan" if late is not None and late < -5 else "", "" if fm is None or fm >= 8 else f"heading for a loss of {-fm:.0f}%" if fm < 0 else f"heading for a profit of only {fm:.0f}%"]
    text = ", ".join(x for x in say if x)
    return text[:1].upper() + text[1:] if text else "Behind the plan"


async def build_alerts(health, rec, exp, stuck, breached, user):
    t = today_ist()
    found = []
    for h in health:
        if h["risk"] == "red":
            found.append({"key": f"project:{h['id']}:red", "title": f"{h['name']} is at risk", "evidence": risk_words(h),
                          "money": h["cost_to_complete"], "owner": h["manager"], "link": f"/erp/projects/{h['id']}"})
        if h["over_under"] < -0.15 * (h["contract_value"] or 1):
            found.append({"key": f"project:{h['id']}:underbilled", "title": f"{h['name']}: done but not billed", "evidence": f"{h['percent_complete']:.0f}% of the work is done, {h['billed_pct']:.0f}% is billed",
                          "money": -h["over_under"], "owner": h["manager"], "link": f"/erp/projects/{h['id']}"})
    for r in rec["rows"][:20]:
        old = [i for i in r["invoices"] if i["overdue_days"] > 60]
        if old:
            amt = round(sum(i["balance"] for i in old), 2)
            found.append({"key": f"ar:{r['account_id']}:60", "title": f"{r['client']} is more than 60 days late", "evidence": f"{len(old)} bill{'s' if len(old) > 1 else ''}, up to {max(i['overdue_days'] for i in old)} days late",
                          "money": amt, "owner": "Accounts", "link": "/erp/finance?tab=collect"})
    for x in exp:
        if x["days_left"] <= 7:
            found.append({"key": f"exp:{x['link']}:{x['date']}", "title": f"{x['what']} {'ended' if x['days_left'] < 0 else 'ends'} {date.fromisoformat(x['date'][:10]).strftime('%d %b %Y').lstrip('0')}",
                          "evidence": "Today" if not x["days_left"] else f"{abs(x['days_left'])} day{'' if abs(x['days_left']) == 1 else 's'} {'ago' if x['days_left'] < 0 else 'left'}", "money": None, "owner": "Admin", "link": x["link"]})
    if stuck:
        found.append({"key": f"approvals:stuck:{t.isoformat()}", "title": f"{stuck} approval{' is' if stuck == 1 else 's are'} waiting more than 2 days", "evidence": "Approvals inbox", "money": None, "owner": "Approvers", "link": "/erp/approvals"})
    if breached:
        found.append({"key": f"sla:{t.isoformat()}", "title": f"{breached} service request{' is' if breached == 1 else 's are'} past the promised time", "evidence": "Service requests", "money": None, "owner": "Service manager", "link": "/erp/e/tickets"})
    out = []
    for a in found:
        ex = await db.alerts.find_one({"key": a["key"]}, {"_id": 0})
        if not ex:
            ex = {"id": new_id(), **a, "status": "new", "created_at": now_iso(), "due": (t + timedelta(days=3)).isoformat()}
            await db.alerts.insert_one(dict(ex))
        else:
            await db.alerts.update_one({"key": a["key"]}, {"$set": {k: a[k] for k in ("title", "evidence", "money", "owner", "link")}})
            ex.update({k: a[k] for k in ("title", "evidence", "money", "owner", "link")})
        if ex.get("status") not in ("resolved", "not_a_problem"):
            out.append(ex)
    return out


@router.patch("/ceo/alerts/{aid}")
async def alert_status(aid: str, body: dict, user=Depends(require("ceo", "r"))):
    st = body.get("status")
    if st not in ("new", "seen", "handling", "resolved", "not_a_problem"):
        raise HTTPException(422, "Unknown status")
    await db.alerts.update_one({"id": aid}, {"$set": {"status": st, "note": (body.get("note") or "")[:500], "by": user["id"], "at": now_iso()}})
    await audit(user, "alert_status", "alerts", aid, {"status": st})
    return {"ok": True}


@router.get("/ceo/report.pdf")
async def ceo_pdf(user=Depends(require("ceo", "e")), frm: str = "", to: str = "", branch: str = ""):
    data = await ceo(user, frm, to, branch)
    s = await get_settings()
    L = Letterhead("CEO report", s, subtitle=f"{data['from']} to {data['to']}, compared with {data['prev_from']} to {data['prev_to']}")
    L.h(f"Health score: {data['score']} / 100")
    L.table(["Pillar", "Score", "Weight", "Why"], [[p["label"], p["score"], f"{p['weight']}%", p["note"]] for p in data["pillars"]], widths=[22, 10, 10, 58])
    L.h("Key numbers")

    def f(v, fmt):
        return "—" if v is None else f"Rs. {ind(v, 0)}" if fmt == "inr" else f"{v:g}%" if fmt == "pct" else v

    def odd(k):  # a margin on almost no sales, or a jump from next to nothing: a percentage says nothing
        return k["fmt"] == "pct" and abs(k.get("prev") or 0) > 200

    def change(k):
        if odd(k) or abs(k.get("change_pct") or 0) > 300:
            return "—"
        if k.get("change_pts") is not None:
            return f"{k['change_pts']:+g} points"
        return f"{k['change_pct']:+g}%" if k.get("change_pct") is not None else "—"
    L.table(["Measure", "This period", "Previous", "Change"], [[k["label"], f(k["value"], k["fmt"]), "—" if odd(k) else f(k.get("prev"), k["fmt"]), change(k)] for k in data["kpis"]],
            widths=[34, 24, 24, 18], align=list("LRRR"))
    L.h("Projects")
    say = {"red": "At risk", "amber": "Watch", "green": "Good"}
    L.table(["Project", "Value", "% done", "% billed", "Against plan", "Margin %", "State"], [[p["name"], ind(p["contract_value"], 0), p["percent_complete"], p["billed_pct"],
                                                                                       "" if p["schedule_variance"] is None else f"{p['schedule_variance']:+g}", p["forecast_margin_pct"], say[p["risk"]]] for p in data["projects"]],
            widths=[30, 14, 9, 9, 11, 10, 9], align=list("LRRRRRL"))
    if data["alerts"]:
        L.h("Alerts")
        L.table(["Alert", "Evidence", "Money", "Who acts"], [[a["title"], a["evidence"], ind(a["money"], 0) if a.get("money") else "", a.get("owner")] for a in data["alerts"]], widths=[34, 34, 14, 18])
    await audit(user, "ceo_report", "ceo", None, {"from": data["from"], "to": data["to"]})
    return Response(L.build(), media_type="application/pdf", headers={"Content-Disposition": 'inline; filename="ceo-report.pdf"'})


# ====================================================================== reports centre
REPORTS = [
    {"key": "leads_by_source", "group": "Sales & CRM", "title": "Leads by source", "module": "crm"},
    {"key": "proposal_register", "group": "Sales & CRM", "title": "Proposal register", "module": "proposals"},
    {"key": "win_loss", "group": "Sales & CRM", "title": "Won and lost leads", "module": "crm"},
    {"key": "tender_register", "group": "Tenders", "title": "Tender register", "module": "tenders"},
    {"key": "bg_register", "group": "Tenders", "title": "EMD & bank guarantee register", "module": "tenders"},
    {"key": "project_status", "group": "Projects", "title": "Project status", "module": "projects"},
    {"key": "ra_register", "group": "Projects", "title": "RA bill register", "module": "projects"},
    {"key": "variation_register", "group": "Projects", "title": "Variation register", "module": "projects"},
    {"key": "dpr_summary", "group": "Projects", "title": "Daily report summary", "module": "site"},
    {"key": "po_register", "group": "Procurement", "title": "Purchase order register", "module": "procurement"},
    {"key": "pending_deliveries", "group": "Procurement", "title": "Pending deliveries", "module": "procurement"},
    {"key": "vendor_performance", "group": "Procurement", "title": "Vendor performance", "module": "procurement"},
    {"key": "stock", "group": "Stores", "title": "Stock statement", "module": "stores"},
    {"key": "drums", "group": "Stores", "title": "Cable drum statement", "module": "stores"},
    {"key": "sales_register", "group": "Finance", "title": "Sales register", "module": "finance"},
    {"key": "purchase_register", "group": "Finance", "title": "Purchase register", "module": "finance"},
    {"key": "receivables", "group": "Finance", "title": "Receivables ageing", "module": "finance"},
    {"key": "expenses", "group": "Finance", "title": "Expense register", "module": "finance"},
    {"key": "sla", "group": "Service", "title": "Service SLA compliance", "module": "service"},
    {"key": "amc_renewals", "group": "Service", "title": "AMC renewals", "module": "service"},
    {"key": "incidents", "group": "Safety", "title": "Incident register", "module": "hse"},
    {"key": "permit_register", "group": "Safety", "title": "Permit register", "module": "hse"},
    {"key": "attendance", "group": "HR", "title": "Attendance register", "module": "hr"},
    {"key": "expiry", "group": "Compliance", "title": "Expiry calendar", "module": "compliance"},
]
RMAP = {r["key"]: r for r in REPORTS}


@router.get("/reports")
async def reports_catalog(user=Depends(staff_user)):
    return [r for r in REPORTS if can(user, r["module"], "r") and (can(user, "reports", "r") or can(user, r["module"], "e"))]


class Rupees(str):
    """A column heading whose numbers are money, so the report can show a total under it."""


async def ent_rows(key, user, params, cols):
    data = await ENG.list_records(key, user, {**params, "size": ENG.MAX_ROWS}, cap=ENG.MAX_ROWS)
    e = REG.E[key]
    fmap = {f["k"]: f for f in e["fields"]}
    sf = ENG.status_field(e)
    out = []
    for r in data["items"]:
        row = []
        for c in cols:
            if c == "status":
                row.append(next((s["label"] for s in e["status"]["states"] if s["value"] == r.get(sf)), r.get(sf)))
            elif fmap.get(c, {}).get("t") in ("money", "number", "percent"):
                row.append(cell_text(e, fmap[c], r.get(c) or 0, {}))
            else:
                row.append(cell_text(e, fmap.get(c), r.get(c), data["refs"]) if c in fmap else r.get(c, ""))
        out.append(row)
    heads = ["Status" if c == "status" else "No." if c == "code" else Rupees(fmap[c]["l"]) if fmap[c]["t"] == "money" else fmap[c]["l"] for c in cols]
    return heads, out


async def run_report(key, user, frm, to):
    t = today_ist()
    frm = frm or (t - timedelta(days=89)).isoformat()
    to = to or t.isoformat()
    p = {"from": frm, "to": to}
    if key == "leads_by_source":
        from routes_crm import marketing
        m = await marketing(user, frm, to)
        return ["Source", "Leads", "Won", "Conversion %", Rupees("Spend"), "Cost per lead", Rupees("Value of won work")], [[r["label"], r["leads"], r["won"], r["conversion_pct"], r["spend"], r["cost_per_lead"] or "", r["revenue"]] for r in m["by_source"]]
    if key == "proposal_register":
        return await ent_rows("proposals", user, {**p, "date_field": "created_at"}, ["code", "title", "account_id", "total", "margin_pct", "status", "valid_until"])
    if key == "win_loss":
        cols = ["code", "name", "company", "service", "source", "value", "status", "lost_reason"]
        h, won = await ent_rows("leads", user, {**p, "date_field": "won_at", "stage": "won"}, cols)
        _, lost = await ent_rows("leads", user, {**p, "date_field": "lost_at", "stage": "lost"}, cols)
        return h, won + lost
    if key == "tender_register":
        return await ent_rows("tenders", user, {}, ["code", "title", "authority", "portal", "due_on", "value_estimate", "our_quote", "l1_amount", "rank", "status"])
    if key == "bg_register":
        return await ent_rows("bank_guarantees", user, {}, ["kind", "bg_no", "bank", "amount", "issued_on", "valid_until", "claim_until", "status"])
    if key == "project_status":
        rows = []
        for pr in (await ENG.list_records("projects", user, {"size": ENG.MAX_ROWS}, cap=ENG.MAX_ROWS))["items"]:
            n = await project_numbers(pr)
            rows.append([pr.get("code"), pr["name"], label_of("project_status", pr.get("status")), n["contract_value"], n["percent_complete"], n["billed"], n["received"], n["over_under_billed"]])
        return ["No.", "Project", "Status", Rupees("Contract value"), "% complete", Rupees("Billed"), Rupees("Received"), Rupees("Over / under billed")], rows
    if key == "ra_register":
        return await ent_rows("ra_bills", user, {**p, "date_field": "period_to"}, ["code", "project_id", "bill_no", "period_to", "gross", "retention", "tds", "net", "certified_amount", "status"])
    if key == "variation_register":
        return await ent_rows("variations", user, {}, ["code", "project_id", "title", "amount", "status"])
    if key == "dpr_summary":
        return await ent_rows("dprs", user, p, ["date", "project_id", "manpower_total", "weather", "hindrances"])
    if key == "po_register":
        return await ent_rows("purchase_orders", user, p, ["code", "date", "vendor_id", "project_id", "subtotal", "gst", "total", "status"])
    if key == "pending_deliveries":
        return await ent_rows("purchase_orders", user, {"status": "sent,partly_received"}, ["code", "date", "vendor_id", "project_id", "delivery_by", "total", "status"])
    if key == "vendor_performance":
        vendors = (await ENG.list_records("vendors", user, {"size": ENG.MAX_ROWS}, cap=ENG.MAX_ROWS))["items"]
        rows = []
        for v in vendors:
            pos = {x["id"]: x for x in await db.purchase_orders.find({"vendor_id": v["id"], "deleted": {"$ne": True}, "status": {"$in": ["sent", "partly_received", "received", "closed"]}}, {"_id": 0}).to_list(5000)}
            if not pos:
                continue
            grns = await db.grns.find({"vendor_id": v["id"], "status": "posted", "deleted": {"$ne": True}}, {"_id": 0}).to_list(5000)
            timed = [g for g in grns if (pos.get(g.get("po_id")) or {}).get("delivery_by")]
            on_time = sum(1 for g in timed if g["date"] <= pos[g["po_id"]]["delivery_by"])
            rec = sum(num(ln.get("received_qty")) for g in grns for ln in g.get("lines") or [])
            rej = sum(num(ln.get("rejected_qty")) for g in grns for ln in g.get("lines") or [])
            rows.append([v["name"], len(pos), round(sum(num(x.get("total")) for x in pos.values()), 2), f"{round(on_time / len(timed) * 100)}%" if timed else "—",
                         f"{round(rej / rec * 100, 1)}%" if rec else "—", v.get("rating") or ""])
        return ["Vendor", "POs", Rupees("Value"), "On-time deliveries", "Rejected", "Rating (of 5)"], rows
    if key == "stock":
        from routes_ops import stock
        s = await stock(user)
        return ["Item", "Store", "Qty", "Unit", "Avg rate", Rupees("Value"), "Below reorder"], [[r["item"], r["store"], r["qty"], r["unit"], r.get("avg_rate", ""), r.get("value", ""), "Yes" if r["below_reorder"] else ""] for r in s["rows"]]
    if key == "drums":
        return await ent_rows("cable_drums", user, {}, ["drum_no", "item_id", "size", "initial_length", "remaining_length", "store_id", "project_id", "status"])
    if key == "sales_register":
        taxed = ",".join(o["value"] for o in ENG.opts_of(REG.field("invoices", "itype")) if o["value"] != "proforma")
        return await ent_rows("invoices", user, {**p, "status": "issued,part_paid,paid", "itype": taxed}, ["code", "date", "account_id", "subtotal", "cgst", "sgst", "igst", "total", "credited", "balance"])
    if key == "purchase_register":
        return await ent_rows("vendor_bills", user, {**p, "date_field": "bill_date"}, ["code", "bill_no", "bill_date", "vendor_id", "subtotal", "gst", "tds", "total", "match_status"])
    if key == "receivables":
        r = await receivables(user)
        return ["Client", *(Rupees(x) for x in ("Not due", "0–30 days late", "31–60", "61–90", "90+", "Total"))], [[x["client"], x["not_due"], x["0–30"], x["31–60"], x["61–90"], x["90+"], x["total"]] for x in r["rows"]]
    if key == "expenses":
        return await ent_rows("expenses", user, p, ["code", "date", "category", "project_id", "employee_id", "amount", "status"])
    if key == "sla":
        tk = (await ENG.list_records("tickets", user, {**p, "date_field": "created_at", "size": ENG.MAX_ROWS}, cap=ENG.MAX_ROWS))["items"]
        by = {}
        for x in tk:
            b = by.setdefault(x.get("priority") or "normal", [0, 0])
            b[0] += 1
            b[1] += 0 if x.get("sla_breached") else 1
        return ["Priority", "Requests", "Within target", "Compliance %"], [[label_of("ticket_priority", k), v[0], v[1], round(v[1] / v[0] * 100) if v[0] else 0] for k, v in by.items()]
    if key == "amc_renewals":
        return await ent_rows("amc_contracts", user, {"status": "active"}, ["code", "title", "account_id", "price", "start", "end", "status"])
    if key == "incidents":
        return await ent_rows("incidents", user, {**p, "date_field": "occurred_at"}, ["code", "occurred_at", "kind", "project_id", "lost_days", "status"])
    if key == "permit_register":
        return await ent_rows("permits", user, {**p, "date_field": "valid_from"}, ["code", "project_id", "ptype", "location", "valid_from", "valid_to", "status"])
    if key == "attendance":
        return await ent_rows("attendance", user, p, ["date", "employee_id", "check_in", "check_out", "hours", "flag"])
    if key == "expiry":
        ex = await expiries(user, 120)
        return ["What", "Date", "Days left"], [[x["what"], x["date"], x["days_left"]] for x in ex]
    raise HTTPException(404, "Unknown report")


@router.get("/reports/{key}")
async def report(key: str, user=Depends(staff_user), frm: str = "", to: str = "", fmt: str = "json", branch: str = ""):
    r = RMAP.get(key)
    if not r or not can(user, r["module"], "r"):
        raise HTTPException(403, "Not available")
    if branch and branch != "all":
        REQ_BRANCH.set(branch)
    heads, rows = await run_report(key, user, frm, to)
    totals = [round(sum(num(row[i]) for row in rows), 2) if isinstance(h, Rupees) else None for i, h in enumerate(heads)]
    totals = totals if rows and any(x is not None for x in totals) else None
    if fmt == "json":
        return {"title": r["title"], "columns": heads, "rows": rows, "totals": totals}
    if totals:
        rows = rows + [["Total" if i == 0 and x is None else "" if x is None else x for i, x in enumerate(totals)]]
    if not (can(user, "reports", "e") or can(user, r["module"], "e")):
        raise HTTPException(403, "You don't have permission to download reports")
    await audit(user, "report", key, None, {"format": fmt})
    name = f"{key}-{today_ist().isoformat()}"
    if fmt == "csv":
        return Response(csv_file(heads, rows), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}.csv"'})
    if fmt == "xlsx":
        return Response(xlsx(heads, [[x if not isinstance(x, float) else round(x, 2) for x in row] for row in rows], r["title"], [isinstance(h, Rupees) for h in heads]),
                        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="{name}.xlsx"'})
    s = await get_settings()
    n = len(rows) - bool(totals)
    dates = f"{frm} to {to}" if frm and to else f"From {frm}" if frm else f"Up to {to}" if to else ""
    L = Letterhead(r["title"], s, subtitle=", ".join(x for x in (dates, f"{n} row{'' if n == 1 else 's'}", f"printed by {user['name']}") if x), landscape_mode=len(heads) > 6)
    right = [any(isinstance(row[i], (int, float)) for row in rows) for i in range(len(heads))]
    cells = [[ind(x, 2) if isinstance(h, Rupees) and isinstance(x, (int, float)) else x for h, x in zip(heads, row)] for row in rows]
    L.fit(heads, cells)
    L.table(heads, cells, align=["R" if x else "L" for x in right])
    return Response(L.build(), media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{name}.pdf"'})
