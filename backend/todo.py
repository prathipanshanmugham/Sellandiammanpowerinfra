"""The home screen's "To do now": what one person has to do next, most urgent first, in plain words. Also the small counts on
the area tiles.

Every line names the record, says what to do with it and opens it. A long pile becomes a few lines and "12 more"."""
from datetime import date, datetime, timedelta
from fastapi import APIRouter, Depends

import engine as ENG
import registry as REG
from catalog import label_of
from core import IST, db, staff_user, today_ist, now, now_iso, ist_text, ist_day, can
from hooks import num
from pdf import ind
from routes_ops import planned_percent, receivables, expiries, stock

router = APIRouter()
OWNERS = ("super_admin", "director", "branch_manager")
LIVE = {"status": {"$in": ["mobilising", "in_progress", "testing"]}}
RANK = {"red": 0, "amber": 1, "blue": 2}


def rupees(v):
    """₹18.4 lakh, ₹2.1 crore: the way people say it."""
    v = num(v)
    for size, word in ((1e7, "crore"), (1e5, "lakh")):
        if abs(v) >= size:
            return f"₹{v / size:.2f}".rstrip("0").rstrip(".") + f" {word}"
    return f"₹{ind(v, 0)}"


def ago(iso_day):
    n = (today_ist() - date.fromisoformat(str(iso_day)[:10])).days
    return "today" if n <= 0 else "yesterday" if n == 1 else f"{n} days ago"


def say(when):
    """today 4:30 PM, tomorrow, 28 Dec: a stored date or time the way people say it."""
    if not when:
        return ""
    when = str(when)
    timed = len(when) > 10
    on = date.fromisoformat(ist_day(when) if timed else when)
    n = (on - today_ist()).days
    word = {0: "today", 1: "tomorrow", -1: "yesterday"}.get(n) or on.strftime("%-d %b" if on.year == today_ist().year or abs(n) < 60 else "%-d %b %Y")
    return f"{word} {ist_text(when, '%I:%M %p')}" if timed else word


class Todo:
    def __init__(self, user):
        self.user = user
        self.items = []
        self.today = today_ist()
        self.t = self.today.isoformat()
        self.end = self.t + "T23:59"

    def day(self, n):
        return (self.today + timedelta(days=n)).isoformat()

    def put(self, key, do, title, sub="", link="", tone="blue", due=None, n=1):
        self.items.append({"key": key, "do": do, "title": title, "sub": sub, "link": link, "tone": tone, "due": due, "n": n})

    async def scoped(self, entity, q):
        return {"$and": [await ENG.scope_filter(REG.E[entity], self.user), q]}

    async def pile(self, entity, q, do, words, tone="blue", link=None):
        """One line for the whole pile: words("5") -> "5 measurements to check"."""
        if ENG.may(self.user, REG.E[entity], "r"):
            n = await db[entity].count_documents(await self.scoped(entity, q))
            if n:
                self.put(f"{entity}:{do}", do, words(n), link=link or f"/erp/e/{entity}", tone=tone, n=n)

    async def each(self, entity, q, do, *, title=None, sub=None, due=None, late=None, tone="blue", limit=3, link=None, more=None):
        """One line per record, then "7 more". due: field with the date or time; late: compared with this value (today when a day)."""
        e = REG.E[entity]
        if not ENG.may(self.user, e, "r"):
            return
        flt = await self.scoped(entity, q)
        n = await db[entity].count_documents(flt)
        if not n:
            return
        limit = n if n == limit + 1 else limit  # "1 more" would take the same line as showing it
        rows = await db[entity].find(flt, {"_id": 0}).sort([(due, 1), ("created_at", 1)] if due else [("created_at", 1)]).limit(limit).to_list(limit)
        refs = await ENG.ref_titles(e, rows)
        for r in rows:
            ref = lambda k, coll: (refs.get(coll) or {}).get(r.get(k)) or ""  # noqa: E731,B023
            when = str(r.get(due) or "") if due else ""
            edge = late or (now_iso() if when.endswith("+00:00") else self.t if len(when) == 10 else self.t + "T00:00")
            col = "red" if when and when < edge else tone
            self.put(f"{entity}:{r['id']}", do, title(r, ref) if title else str(ENG.title_of(e, r)), sub(r, ref) if sub else "", (link(r) if link else f"/erp/e/{entity}/{r['id']}"), col, when or None)
        if n > limit:
            self.put(f"{entity}:{do}:more", do, f"{n - limit} more", REG.E[entity]["plural"], more or f"/erp/e/{entity}", tone, None, n - limit)

    # ---------------------------------------------------------------- what everybody has
    async def approvals(self):
        mine = await waiting_approvals(self.user)
        names = {u["id"]: u["name"] for u in await db.users.find({"id": {"$in": [a["requested_by"] for a in mine]}}, {"_id": 0, "id": 1, "name": 1}).to_list(200)}
        old = (now() - timedelta(days=2)).isoformat()
        show = 5 if len(mine) == 5 else 4
        for a in mine[:show]:  # what is asked, in names: "Material request: Kaveri Mills 630 kVA"
            e, d = REG.E.get(a["doc_entity"]), await db[a["doc_entity"]].find_one({"id": a["doc_id"]}, {"_id": 0})
            if e and d:
                a["title"] = f"{e['label']}: {await ENG.nice_title(e, d)}"
            amt = f"{rupees(a['amount'])}, " if num(a.get("amount")) else ""
            self.put(f"approvals:{a['id']}", "Approve", a["title"], f"{amt or ''}{'asked' if amt else 'Asked'} by {names.get(a['requested_by'], 'someone')} {ago(ist_day(a['created_at']))}", "/erp/approvals", "red" if a["created_at"] < old else "amber", a["created_at"])
        if len(mine) > show:
            self.put("approvals:more", "Approve", f"{len(mine) - show} more", "Waiting for your decision", "/erp/approvals", "amber", None, len(mine) - show)

    async def tasks(self):
        await self.each("tasks", {"assigned_to": self.user["id"], "status": {"$ne": "done"}}, "Do", due="due_on", limit=4, more="/erp/e/tasks?mine=1",
                        sub=lambda r, ref: f"Task, due {say(r['due_on'])}" if r.get("due_on") else "Task", link=lambda r: r.get("link") or f"/erp/e/tasks/{r['id']}")

    # ---------------------------------------------------------------- by job
    async def sales(self):
        who = lambda r: r["name"] + (f", {r['company']}" if r.get("company") else "")  # noqa: E731
        await self.each("leads", {"stage": "new", "first_response_at": None}, "Call", due="response_due_at", limit=4, more="/erp/crm", title=lambda r, ref: who(r),
                        sub=lambda r, ref: f"New enquiry: {label_of('services', r.get('service')) or 'not said'}, {r.get('town') or 'town not given'}. Call by {say(r.get('response_due_at'))}")
        await self.each("leads", {"next_follow_up": {"$gt": "", "$lte": self.end}, "stage": {"$nin": ["new", "won", "lost", "on_hold"]}}, "Follow up", due="next_follow_up", limit=4, more="/erp/crm",
                        title=lambda r, ref: who(r), sub=lambda r, ref: f"{label_of('lead_stages', r.get('stage'))}. Planned for {say(r.get('next_follow_up'))}")
        await self.each("surveys", {"status": "scheduled", "scheduled_at": {"$lte": self.end}}, "Visit", due="scheduled_at", title=lambda r, ref: f"Site survey: {ref('lead_id', 'leads') or ref('account_id', 'accounts')}",
                        sub=lambda r, ref: f"{say(r.get('scheduled_at'))}, {r.get('address') or 'address not given'}")
        await self.each("proposals", {"status": "approved"}, "Send", title=lambda r, ref: r["title"], sub=lambda r, ref: f"Approved, {rupees(r.get('total'))}. Send it to the client")
        await self.each("proposals", {"status": "sent", "valid_until": {"$lte": self.day(3)}}, "Ask", due="valid_until", title=lambda r, ref: r["title"], sub=lambda r, ref: f"Ask for a decision, the price is valid until {say(r.get('valid_until'))}")

    async def estimating(self):
        await self.each("leads", {"stage": {"$in": ["survey_done", "estimating"]}}, "Estimate", more="/erp/crm", title=lambda r, ref: r.get("company") or r["name"],
                        sub=lambda r, ref: f"{label_of('services', r.get('service'))}, {num(r.get('load_kva')):g} kVA")
        await self.each("boqs", {"status": {"$in": ["draft", "rejected"]}}, "Finish", sub=lambda r, ref: f"Estimate in draft, {rupees(r.get('total'))}")

    async def tendering(self, days=7):
        await self.each("tenders", {"status": {"$in": ["identified", "preparing"]}, "due_on": {"$lte": self.day(days) + "T23:59"}}, "Submit", due="due_on", tone="amber",
                        sub=lambda r, ref: f"{r.get('authority') or 'Tender'}, closes {say(r.get('due_on'))}")

    async def tender_money(self):
        await self.each("tenders", {"status": {"$in": ["lost", "tech_rejected", "cancelled"]}, "emd_refunded": {"$ne": True}, "emd_amount": {"$gt": 0}, "emd_mode": {"$ne": "exempt"}}, "Get back",
                        title=lambda r, ref: f"EMD {rupees(r.get('emd_amount'))}: {r['title']}", sub=lambda r, ref: f"From {r.get('authority')}. Tick 'EMD refunded' when it comes")
        await self.each("bank_guarantees", {"status": "active", "valid_until": {"$lte": self.day(30)}}, "Renew", due="valid_until", tone="amber", title=lambda r, ref: f"Bank guarantee {r['bg_no']}",
                        sub=lambda r, ref: f"{rupees(r.get('amount'))}, valid until {say(r.get('valid_until'))}. Extend it or get it released")

    async def running_projects(self):
        await self.each("milestones", {"status": {"$ne": "done"}, "planned_end": {"$gt": "", "$lt": self.t}}, "Finish", due="planned_end", title=lambda r, ref: f"{r['name']}: {ref('project_id', 'projects')}",
                        sub=lambda r, ref: f"{num(r.get('percent')):g}% done, planned for {say(r['planned_end'])}", more="/erp/e/milestones?status=delayed")
        await self.pile("mb_entries", {"status": "recorded"}, "Check", lambda n: f"{n} measurement{'s' * (n > 1)} from site", link="/erp/e/mb_entries?status=recorded")
        await self.each("sc_bills", {"status": {"$in": ["draft", "rejected"]}}, "Check", title=lambda r, ref: f"Subcontractor's bill: {ref('vendor_id', 'vendors')}", sub=lambda r, ref: f"{rupees(r.get('net'))}, {ref('project_id', 'projects')}")
        await self.each("ra_bills", {"status": "approved"}, "Send", title=lambda r, ref: f"RA bill {num(r.get('bill_no')):g}: {ref('project_id', 'projects')}", sub=lambda r, ref: f"{rupees(r.get('gross'))}, approved. Send it to the client")
        await self.each("ra_bills", {"status": "submitted"}, "Get certified", title=lambda r, ref: f"RA bill {num(r.get('bill_no')):g}: {ref('project_id', 'projects')}", sub=lambda r, ref: f"{rupees(r.get('gross'))} is with the client")
        await self.each("variations", {"status": "approved"}, "Send", title=lambda r, ref: f"Extra work: {r['title']}", sub=lambda r, ref: f"{rupees(r.get('amount'))}. Send it to the client for a yes")
        await self.each("rfis", {"status": "open", "due_on": {"$gt": "", "$lt": self.t}}, "Chase", due="due_on", title=lambda r, ref: f"No answer yet: {r['subject']}", sub=lambda r, ref: ref("project_id", "projects"))

    async def daily_reports(self):
        if not ENG.may(self.user, REG.E["dprs"], "w"):
            return
        live = await db.projects.find(await self.scoped("projects", LIVE), {"_id": 0, "id": 1, "name": 1}).to_list(50)
        done = {r["project_id"] for r in await db.dprs.find({"date": self.t, "deleted": {"$ne": True}}, {"_id": 0, "project_id": 1}).to_list(500)}
        for p in [p for p in live if p["id"] not in done][:4]:
            self.put(f"dprs:{p['id']}", "Write", f"Today's report: {p['name']}", "People, work done and photos, before you leave the site", f"/erp/e/dprs?new=1&project_id={p['id']}", "amber", self.t)

    async def site(self):
        await self.each("snags", {"status": "open", "$or": [{"assigned_to": self.user["id"]}, {"assigned_to": None}]}, "Fix", due="due_on", title=lambda r, ref: r["description"], sub=lambda r, ref: f"{r.get('location') or 'Site'}, {ref('project_id', 'projects')}")

    async def liaison(self):
        await self.each("liaisons", {"stage": {"$nin": ["energised", "closed"]}, "next_follow_up": {"$gt": "", "$lte": self.end}}, "Follow up", due="next_follow_up", limit=6,
                        title=lambda r, ref: f"{label_of('liaison_kinds', r.get('kind'))}: {ref('project_id', 'projects') or ref('account_id', 'accounts')}",
                        sub=lambda r, ref: f"{r.get('office') or r.get('authority') or ''} {r.get('officer_phone') or ''}".strip())

    async def quality(self):
        await self.each("ncrs", {"status": {"$ne": "closed"}}, "Close", due="due_on", title=lambda r, ref: r["description"], sub=lambda r, ref: f"Quality problem, {ref('project_id', 'projects')}")
        await self.each("test_reports", {"status": "draft"}, "Issue", title=lambda r, ref: f"Test certificate: {r['equipment']}", sub=lambda r, ref: ref("project_id", "projects"))
        await self.each("instruments", {"calibration_due": {"$gt": "", "$lte": self.day(15)}}, "Calibrate", due="calibration_due", tone="amber", sub=lambda r, ref: f"Due {say(r['calibration_due'])}")

    async def safety(self):
        await self.each("permits", {"status": "requested"}, "Check", limit=5, tone="amber", title=lambda r, ref: f"Permit: {label_of('permit_types', r.get('ptype'))}, {r.get('location') or ''}", sub=lambda r, ref: ref("project_id", "projects"))
        await self.each("permits", {"status": "active", "valid_to": {"$gt": "", "$lt": datetime.now(IST).strftime("%Y-%m-%dT%H:%M")}}, "Close", due="valid_to", title=lambda r, ref: f"Permit time is over: {r.get('location') or r.get('code')}",
                        sub=lambda r, ref: f"{ref('project_id', 'projects')}, ended {say(r['valid_to'])}")
        await self.each("incidents", {"status": "reported"}, "Look into", tone="amber", title=lambda r, ref: r["description"], sub=lambda r, ref: f"{label_of('incident_kinds', r.get('kind'))}, {say(r.get('occurred_at'))}")

    async def buying(self):
        await self.each("purchase_requests", {"status": "approved"}, "Order", due="required_by", title=lambda r, ref: f"Material for {ref('project_id', 'projects') or 'the store'}", sub=lambda r, ref: f"{len(r.get('lines') or [])} items, needed by {say(r.get('required_by'))}")
        await self.each("purchase_orders", {"status": "approved"}, "Send", title=lambda r, ref: f"Order to {ref('vendor_id', 'vendors')}", sub=lambda r, ref: f"{rupees(r.get('total'))}, approved")
        await self.each("purchase_orders", {"status": {"$in": ["sent", "partly_received"]}, "delivery_by": {"$gt": "", "$lt": self.t}}, "Chase", due="delivery_by", title=lambda r, ref: f"Late delivery: {ref('vendor_id', 'vendors')}", sub=lambda r, ref: f"{r.get('code')}, promised {say(r['delivery_by'])}")
        await self.pile("vendor_registrations", {"status": "new"}, "Check", lambda n: f"{n} new vendor{'s' * (n > 1)} registered on the website")

    async def storing(self):
        await self.each("grns", {"status": "draft"}, "Count", title=lambda r, ref: f"Goods from {ref('vendor_id', 'vendors')}", sub=lambda r, ref: f"Check the quantities of {r.get('code')}, then put them into stock")
        await self.each("purchase_orders", {"status": {"$in": ["sent", "partly_received"]}, "delivery_by": {"$gt": "", "$lte": self.t}}, "Receive", due="delivery_by", tone="amber", title=lambda r, ref: f"Delivery from {ref('vendor_id', 'vendors')}",
                        sub=lambda r, ref: f"{r.get('code')}, expected {say(r['delivery_by'])}")
        await self.each("material_moves", {"status": "in_transit"}, "Receive", title=lambda r, ref: f"Transfer to {ref('to_store_id', 'stores')}", sub=lambda r, ref: f"From {ref('from_store_id', 'stores')}, {r.get('vehicle_no') or ''}".strip(", "))
        short = [r for r in (await stock(self.user, "", "", True, ""))["rows"] if r["to_order"] > 0]
        if short:
            self.put("stock:low", "Ask for", f"{len(short)} item{'s' * (len(short) > 1)} running out", ", ".join(r["item"] or "" for r in short[:3]), "/erp/stores?low=1", "amber", None, len(short))

    async def accounts(self):
        await self.each("receipts", {"status": "pending"}, "Confirm", tone="amber", title=lambda r, ref: f"{ref('account_id', 'accounts')} says {rupees(r['amount'])} is paid", sub=lambda r, ref: f"Look for {r.get('reference') or 'it'} in the bank")
        await self.each("ra_bills", {"status": "certified"}, "Invoice", title=lambda r, ref: f"RA bill {num(r.get('bill_no')):g}: {ref('project_id', 'projects')}", sub=lambda r, ref: f"{rupees(num(r.get('certified_amount')) or r.get('gross'))} certified",
                        link=lambda r: f"/erp/e/invoices?new=1&ra_bill_id={r['id']}")
        await self.each("invoices", {"status": "draft"}, "Issue", title=lambda r, ref: f"Invoice for {ref('account_id', 'accounts')}", sub=lambda r, ref: f"{rupees(r.get('total'))}, still in draft")
        await self.each("vendor_bills", {"status": "draft"}, "Check", title=lambda r, ref: f"Bill from {ref('vendor_id', 'vendors')}", sub=lambda r, ref: f"{rupees(r.get('total'))}, bill {r.get('bill_no')}")
        await self.each("vendor_payments", {"status": "approved"}, "Pay", tone="amber", title=lambda r, ref: f"{ref('vendor_id', 'vendors')}: {rupees(r['amount'])}", sub=lambda r, ref: "Approved. Pay it and enter the UTR")
        await self.each("expenses", {"status": "approved", "employee_id": {"$nin": [None, ""]}}, "Pay back", title=lambda r, ref: f"{ref('employee_id', 'users')}: {rupees(r['amount'])}", sub=lambda r, ref: r.get("description") or "")
        await self.each("payroll_runs", {"status": "approved"}, "Pay", tone="amber", title=lambda r, ref: f"Salaries for {r['month']}", sub=lambda r, ref: rupees(r.get("net_total")))
        await self.collect(3)

    async def collect(self, limit):
        """Clients who are late with money, the biggest first."""
        rec = await receivables(self.user)
        late = [(r, sum(i["balance"] for i in r["invoices"] if i["overdue_days"] > 0), max(i["overdue_days"] for i in r["invoices"])) for r in rec["rows"]]
        late = sorted([x for x in late if x[1] > 0.5], key=lambda x: -x[1])
        if limit:
            for r, amt, days in late[:limit]:
                self.put(f"collect:{r['account_id']}", "Collect", f"{r['client']} owes {rupees(amt)}", f"{days} days late", f"/erp/e/accounts/{r['account_id']}", "red" if days > 30 else "amber", None)
            if len(late) > limit:
                self.put("collect:more", "Collect", f"{len(late) - limit} more client{'s are' if len(late) - limit > 1 else ' is'} late", "", "/erp/finance?tab=collect", "amber", None, len(late) - limit)
        elif late:
            self.put("collect", "Collect", f"Clients are late with {rupees(sum(x[1] for x in late))}", f"{len(late)} client{'s' * (len(late) > 1)}, the oldest {max(x[2] for x in late)} days late", "/erp/finance?tab=collect", "red", None, len(late))

    async def people(self):
        first = self.today.replace(day=1)
        last_month = (first - timedelta(days=1)).strftime("%Y-%m")
        if await db.employees.count_documents({"status": "active", "deleted": {"$ne": True}}) and not await db.payroll_runs.find_one({"month": last_month, "status": {"$ne": "rejected"}, "deleted": {"$ne": True}}):
            self.put("payroll", "Make", f"Payroll for {(first - timedelta(days=1)).strftime('%B')}", "Not made yet", "/erp/e/payroll_runs?new=1", "amber")
        await self.pile("attendance", {"date": {"$gte": self.day(-3), "$lt": self.t}, "flag": {"$nin": ["", None]}}, "Check", lambda n: f"{n} attendance entr{'ies' if n > 1 else 'y'} need a look", link="/erp/e/attendance")
        await self.pile("job_applications", {"status": "new"}, "Read", lambda n: f"{n} new job application{'s' * (n > 1)}")

    async def service(self):
        await self.each("tickets", {"status": {"$in": ["new", "reopened"]}}, "Assign", due="respond_by", tone="amber", title=lambda r, ref: r["title"], sub=lambda r, ref: f"{ref('account_id', 'accounts') or r.get('contact_name') or ''}, answer by {say(r.get('respond_by'))}")
        await self.each("tickets", {"sla_breached": True, "status": {"$nin": ["new", "reopened", "resolved", "closed"]}}, "Push", due="restore_by", title=lambda r, ref: r["title"], sub=lambda r, ref: f"Past its time. With {ref('assigned_to', 'users') or 'nobody'}")
        await self.each("pm_jobs", {"status": "missed"}, "Re-plan", tone="red", title=lambda r, ref: f"Missed visit: {ref('account_id', 'accounts')}", sub=lambda r, ref: f"Was planned for {say(r['scheduled_on'])}")
        await self.each("amc_contracts", {"status": "active", "end": {"$lte": self.day(30)}}, "Renew", due="end", tone="amber", title=lambda r, ref: r["title"], sub=lambda r, ref: f"Ends {say(r['end'])}, {rupees(r.get('price'))}")

    async def field_service(self):
        await self.each("tickets", {"assigned_to": self.user["id"], "status": {"$nin": ["resolved", "closed", "waiting_customer"]}}, "Fix", due="restore_by", limit=6, title=lambda r, ref: r["title"],
                        sub=lambda r, ref: f"{ref('account_id', 'accounts') or r.get('contact_name') or ''}, by {say(r.get('restore_by'))}")
        await self.each("pm_jobs", {"technician_id": self.user["id"], "status": {"$in": ["scheduled", "in_progress"]}, "scheduled_on": {"$lte": self.day(1)}}, "Visit", due="scheduled_on", limit=6,
                        title=lambda r, ref: f"Maintenance: {ref('account_id', 'accounts')}", sub=lambda r, ref: f"Planned for {say(r['scheduled_on'])}")

    async def website(self):
        await self.each("insights", {"status": "draft"}, "Publish", title=lambda r, ref: r["title"], sub=lambda r, ref: "Article in draft")

    async def owner(self):
        await self.pile("leads", {"stage": "new", "first_response_at": None, "response_due_at": {"$lt": now_iso()}}, "Push", lambda n: f"{n} new lead{'s have' if n > 1 else ' has'} not been called in time", "red", "/erp/crm")
        if can(self.user, "finance", "r"):
            await self.collect(0)
        behind = await behind_plan(self.user)
        if behind:
            self.put("projects:behind", "Look at", f"{len(behind)} project{'s are' if len(behind) > 1 else ' is'} behind plan", ", ".join(p["name"] for p in behind[:2]), "/erp/e/projects" if len(behind) > 1 else f"/erp/projects/{behind[0]['id']}", "red", None, len(behind))
        await self.tendering(3)
        await self.pile("tickets", {"sla_breached": True, "status": {"$nin": ["resolved", "closed"]}}, "Push", lambda n: f"{n} service request{'s are' if n > 1 else ' is'} past the promised time", "red")
        soon = [x for x in await expiries(self.user, 7)]
        show = 3 if len(soon) <= 3 else 2
        for x in soon[:show]:
            self.put(f"exp:{x['link']}", "Renew", x["what"], f"{'Ended' if x['days_left'] < 0 else 'Ends'} {say(x['date'])}", x["link"], "red" if x["days_left"] < 0 else "amber", x["date"])
        if len(soon) > show:
            self.put("exp:more", "Renew", f"{len(soon) - show} more papers and licences", "Ended or ending this week", "/erp/calendar", "amber", None, len(soon) - show)


JOBS = {
    "super_admin": ("owner",), "director": ("owner",), "branch_manager": ("owner",), "sales": ("sales",), "estimator": ("estimating", "tendering"), "tender_exec": ("tendering", "tender_money"),
    "project_manager": ("daily_reports", "running_projects"), "site_engineer": ("daily_reports", "site"), "liaison": ("liaison",), "qaqc": ("quality",), "safety": ("safety",), "purchase": ("buying",),
    "store": ("storing",), "accounts": ("accounts",), "hr": ("people",), "service_manager": ("service",), "technician": ("field_service",), "marketing": ("website",),
}


async def todo_for(user):
    t = Todo(user)
    await t.approvals()
    for job in JOBS.get(user["role"], ()):
        await getattr(t, job)()
    await t.tasks()
    t.items.sort(key=lambda x: RANK[x["tone"]])  # stable: the order above stays within a colour
    return t.items


async def waiting_approvals(user):
    """Pending approvals this person may decide, the oldest first."""
    rows = await db.approvals.find({"status": "pending", "requested_by": {"$ne": user["id"]}}, {"_id": 0}).sort("created_at", 1).to_list(500)
    return [a for a in rows if (await ENG.can_decide(user, a))[0]]


async def behind_plan(user, gap=15):
    """Live projects more than 15 points behind where the plan says they should be today."""
    if not ENG.may(user, REG.E["projects"], "r"):
        return []
    live = await db.projects.find({"$and": [await ENG.scope_filter(REG.E["projects"], user), LIVE]}, {"_id": 0}).to_list(300)
    plan = {}
    for m in await db.milestones.find({"project_id": {"$in": [p["id"] for p in live]}, "deleted": {"$ne": True}}, {"_id": 0}).to_list(20000):
        plan.setdefault(m["project_id"], []).append(m)
    return [p for p in live if (planned_percent(p, plan.get(p["id"], [])) or 0) - num(p.get("percent_complete")) > gap]


# ------------------------------------------------------------------ the counts on the tiles
def tile_rules():
    t = today_ist()
    day = lambda n: (t + timedelta(days=n)).isoformat()  # noqa: E731
    is_ = lambda *v: {"status": {"$in": list(v)}}  # noqa: E731
    return {
        "leads": ({"stage": {"$nin": ["won", "lost"]}}, "open"), "accounts": ({}, "clients"), "boqs": (is_("draft", "rejected"), "in draft"), "proposals": (is_("sent"), "with clients"),
        "tenders": (is_("identified", "preparing"), "to submit"), "projects": (LIVE, "live"), "dprs": ({"date": t.isoformat()}, "today"), "ra_bills": (is_("draft", "approved", "submitted", "certified"), "in progress"),
        "liaisons": ({"stage": {"$nin": ["energised", "closed"]}}, "open"), "permits": (is_("requested", "approved", "active"), "open"), "purchase_requests": (is_("draft", "pending_approval", "approved"), "to order"),
        "purchase_orders": (is_("approved", "sent", "partly_received"), "on the way"), "grns": (is_("draft"), "to stock"), "material_moves": (is_("draft", "in_transit"), "open"), "vendors": ({}, "vendors"),
        "tickets": ({"status": {"$nin": ["resolved", "closed"]}}, "open"), "amc_contracts": (is_("active"), "active"), "pm_jobs": ({"status": {"$in": ["scheduled", "in_progress", "missed"]}, "scheduled_on": {"$lte": day(7)}}, "this week"),
        "installed_assets": ({}, "machines"), "invoices": (is_("draft", "issued", "part_paid"), "open"), "receipts": (is_("pending"), "to confirm"), "vendor_bills": (is_("draft"), "to check"),
        "vendor_payments": (is_("approved"), "to pay"), "expenses": (is_("draft", "pending_approval", "approved"), "open"), "employees": (is_("active", "notice"), "people"), "attendance": ({"date": t.isoformat()}, "in today"),
        "leaves": (is_("pending_approval"), "to decide"), "payroll_runs": (is_("draft", "pending_approval", "approved"), "to pay"), "workers": ({"active": {"$ne": False}}, "workers"),
        "documents": ({}, "files"), "compliance_items": ({"valid_until": {"$gt": "", "$lte": day(30)}}, "to renew"),
    }


@router.get("/counts")
async def counts(keys: str = "", user=Depends(staff_user)):
    """Small numbers for the tiles of one area: /counts?keys=leads,accounts,boqs"""
    rules = tile_rules()
    out = {}
    for key in list(dict.fromkeys(keys.split(",")))[:40]:
        e = REG.E.get(key)
        if key == "tasks":
            out[key] = {"n": await db.tasks.count_documents({"assigned_to": user["id"], "status": {"$ne": "done"}, "deleted": {"$ne": True}}), "label": "for me"}
        elif e and key in rules and ENG.may(user, e, "r"):
            q, lab = rules[key]
            out[key] = {"n": await db[key].count_documents({"$and": [await ENG.scope_filter(e, user), q]}), "label": lab}
    return out
