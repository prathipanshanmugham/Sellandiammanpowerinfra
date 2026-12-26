"""Business rules that go beyond the generic engine, attached per record type.

before(doc, old, user, creating)   runs before formulas and saving (may change doc)
after(doc, old, user, creating)    runs after saving
action(name, new, old, user)       runs on a workflow button; returns extra fields to save
approved(doc, user)                runs when an approval is granted (or auto-approved)
deleted(doc, user)                 runs after a record is deleted
"""
import calendar
import math
import re
import secrets
from datetime import date, datetime, timedelta, timezone
from fastapi import HTTPException

import statutory as ST
from core import (db, now, now_iso, new_id, today_ist, money, audit, notify, notify_roles, get_settings, send_whatsapp,
                  IST, branch_filter, ist, ist_text, doc_number, gst_number, fy_of)
from engine import HOOKS, create_record, compute, ent
from catalog import SLA_DEFAULTS, label_of

STAGE_PROB = {"new": 5, "contacted": 10, "survey_scheduled": 20, "survey_done": 30, "estimating": 40, "quoted": 50,
              "negotiation": 70, "won": 100, "lost": 0, "on_hold": 5}
SOURCE_SCORE = {"tender_invite": 15, "survey_booking": 15, "quote_wizard": 12, "bill_review": 12, "existing_client": 15,
                "referral": 12, "calculator": 8, "emergency": 10, "amc_enquiry": 10, "phone": 8, "whatsapp": 8, "callback": 6,
                "google_ads": 6, "meta_ads": 4, "indiamart": 4, "justdial": 3, "download": 3, "newsletter": 1}


def hook(entity, **fns):
    HOOKS.setdefault(entity, {}).update(fns)


def d(x):
    return date.fromisoformat(str(x)[:10]) if x else None


def add_months(x, months):
    """Same day of a later month, or its last day when the month is shorter (31 Aug + 6 months = 28 Feb)."""
    y, m = x.year + (x.month - 1 + months) // 12, (x.month - 1 + months) % 12 + 1
    return date(y, m, min(x.day, calendar.monthrange(y, m)[1]))


def num(x):
    try:
        return float(x or 0)
    except (TypeError, ValueError):
        return 0.0


def same(a, b):
    return re.sub(r"\s+", " ", str(a or "")).strip().lower() == re.sub(r"\s+", " ", str(b or "")).strip().lower()


# ====================================================================== leads
def lead_score(doc):
    s = 0
    kva = float(doc.get("load_kva") or 0)
    s += 30 if kva >= 500 else 22 if kva >= 200 else 14 if kva >= 75 else 6 if kva > 0 else 0
    s += {"HT": 18, "LT": 8, "not_sure": 6}.get(doc.get("supply") or "", 0)
    s += {"now": 20, "1_3m": 14, "3_6m": 7, "later": 2}.get(doc.get("timeline") or "", 4)
    s += SOURCE_SCORE.get(doc.get("source") or "", 3)
    s += 5 if doc.get("company") else 0
    s += 4 if doc.get("email") else 0
    s += 5 if doc.get("attachments") else 0
    s += 3 if doc.get("calculator") else 0
    if doc.get("service") in ("ht_substation", "transformers", "ht_lt_panels", "solar_epc"):
        s += 5
    return min(100, s)


async def working_deadline(start: datetime, minutes: int):
    """Adds working minutes (Mon–Sat 9:30–18:30 IST) to a time."""
    s = await get_settings()
    wh = s.get("working_hours") or {"start": "09:30", "end": "18:30", "days": [0, 1, 2, 3, 4, 5]}
    sh, sm = map(int, wh["start"].split(":"))
    eh, em = map(int, wh["end"].split(":"))
    t = start.astimezone(IST)
    left = minutes
    for _ in range(14 * 24 * 60):
        day_start = t.replace(hour=sh, minute=sm, second=0, microsecond=0)
        day_end = t.replace(hour=eh, minute=em, second=0, microsecond=0)
        if t.weekday() not in wh["days"] or t >= day_end:
            t = (t + timedelta(days=1)).replace(hour=sh, minute=sm, second=0, microsecond=0)
            continue
        if t < day_start:
            t = day_start
        avail = (day_end - t).total_seconds() / 60
        if left <= avail:
            return t + timedelta(minutes=left)
        left -= avail
        t = (t + timedelta(days=1)).replace(hour=sh, minute=sm, second=0, microsecond=0)
    return t


async def route_lead(doc):
    """Owner from the routing rules (service / supply / town -> branch and team), round-robin within the team."""
    s = await get_settings()
    rules = s.get("routing_rules") or []
    town = (doc.get("town") or "").strip().lower()
    team, branch = None, None
    for r in rules:
        if r.get("service") and r["service"] != doc.get("service"):
            continue
        if r.get("supply") and r["supply"] != doc.get("supply"):
            continue
        if r.get("towns") and town not in [t.strip().lower() for t in r["towns"]]:
            continue
        team, branch = r.get("team") or [], r.get("branch_id")
        break
    if not branch and town:
        b = await db.branches.find_one({"city": {"$regex": f"^{town}$", "$options": "i"}}, {"_id": 0, "id": 1})
        branch = b and b["id"]
    if not branch:
        b = await db.branches.find_one({"is_head_office": True}, {"_id": 0, "id": 1})
        branch = b and b["id"]
    if not team:
        q = {"role": "sales", "active": True}
        if branch:
            q["$or"] = [{"branch_ids": branch}, {"branch_ids": []}, {"branch_ids": {"$exists": False}}]
        team = [u["id"] for u in await db.users.find(q, {"_id": 0, "id": 1}).sort("created_at", 1).to_list(50)]
    if not team:
        team = [u["id"] for u in await db.users.find({"role": {"$in": ["branch_manager", "director"]}, "active": True}, {"_id": 0, "id": 1}).to_list(5)]
    owner = None
    if team:
        c = await db.counters.find_one_and_update({"_id": f"rr:{branch}"}, {"$inc": {"seq": 1}}, upsert=True, return_document=True)
        owner = team[(c["seq"] - 1) % len(team)]
    return owner, branch


async def lead_before(doc, old, user, creating):
    if creating:
        if not doc.get("owner_id") or not doc.get("branch_id") or (user and user.get("role") in ("super_admin",) and not doc.get("branch_id")):
            owner, branch = await route_lead(doc)
            doc.setdefault("owner_id", owner) if not doc.get("owner_id") else None
            if not doc.get("branch_id"):
                doc["branch_id"] = branch
        s = await get_settings()
        due = await working_deadline(now(), int(s.get("first_response_minutes") or 30))
        doc["response_due_at"] = due.astimezone(timezone.utc).isoformat()  # stored in UTC like every other server time
        if doc.get("consent") and not doc.get("consent_at"):
            doc["consent_at"] = now_iso()
    else:
        if doc.get("stage") == "lost" and not doc.get("lost_reason"):
            raise HTTPException(422, "Pick a lost reason")
        if doc.get("stage") == "on_hold" and not doc.get("hold_until"):
            raise HTTPException(422, "Set a re-engage date for leads on hold")
        if old and old.get("stage") == "new" and doc.get("stage") != "new" and not doc.get("first_response_at"):
            doc["first_response_at"] = now_iso()
    doc["probability"] = STAGE_PROB.get(doc.get("stage") or "new", 5)
    doc["score"] = lead_score(doc)
    stamp_stage(doc, old)


def stamp_stage(doc, old=None):
    """The day a lead was won or lost, so editing it later doesn't move it into another month."""
    if (old or {}).get("stage") == doc.get("stage"):
        return
    doc["won_at"] = now_iso() if doc.get("stage") == "won" else None
    doc["lost_at"] = now_iso() if doc.get("stage") == "lost" else None


async def set_stage(lead_id, stage, only_from=None, **extra):
    """Moves a lead because something else happened (a proposal was accepted, a survey was booked)."""
    q = {"id": lead_id, "stage": {"$ne": stage}}
    if only_from:
        q["stage"] = {"$in": list(only_from)}
    upd = {"stage": stage, "probability": STAGE_PROB[stage], "updated_at": now_iso(), **extra}
    if stage == "won":
        upd["won_at"] = now_iso()
    await db.leads.update_one(q, {"$set": upd})


async def lead_after(doc, old, user, creating):
    if creating and doc.get("owner_id"):
        await notify([doc["owner_id"]], f"New lead: {doc.get('name')}{', ' + doc['company'] if doc.get('company') else ''}",
                     f"{label_of('services', doc.get('service'))} in {doc.get('town') or 'an unknown town'}. Respond by {ist_text(doc.get('response_due_at'))}",
                     f"/erp/e/leads/{doc['id']}", kind="assigned")
    if not creating and old and old.get("owner_id") != doc.get("owner_id") and doc.get("owner_id"):
        await notify([doc["owner_id"]], f"Lead assigned to you: {doc.get('name')}", "", f"/erp/e/leads/{doc['id']}", kind="assigned")
    if not creating and old and old.get("stage") != doc.get("stage") and doc.get("stage") == "won":
        await notify_roles(["director", "branch_manager"], f"Won: {doc.get('name')} {doc.get('company') or ''}", "Convert it to a client and project.",
                           f"/erp/e/leads/{doc['id']}", branch_id=doc.get("branch_id"))


hook("leads", before=lead_before, after=lead_after)


async def activity_after(doc, old, user, creating):
    if creating and doc.get("lead_id"):
        lead = await db.leads.find_one({"id": doc["lead_id"]}, {"_id": 0})
        if lead:
            upd = {}
            if not lead.get("first_response_at") and doc.get("kind") in ("call", "whatsapp", "email", "meeting", "site_visit"):
                upd["first_response_at"] = now_iso()
            if lead.get("stage") == "new" and doc.get("kind") in ("call", "whatsapp", "email", "meeting", "site_visit"):
                upd["stage"] = "contacted"
                upd["probability"] = STAGE_PROB["contacted"]
            if doc.get("due_at") and not doc.get("done"):
                upd["next_follow_up"] = doc["due_at"]
            if upd:
                await db.leads.update_one({"id": lead["id"]}, {"$set": upd})
    if doc.get("done") and not doc.get("done_at"):
        await db.activities.update_one({"id": doc["id"]}, {"$set": {"done_at": now_iso()}})


hook("activities", after=activity_after)


async def survey_after(doc, old, user, creating):
    if doc.get("lead_id"):
        lead = await db.leads.find_one({"id": doc["lead_id"]}, {"_id": 0, "stage": 1})
        if lead and lead.get("stage") in ("new", "contacted", "survey_scheduled"):
            await set_stage(doc["lead_id"], "survey_done" if doc.get("status") == "done" else "survey_scheduled")
    if creating and doc.get("engineer_id"):
        await notify([doc["engineer_id"]], f"Site survey {str(doc.get('scheduled_at'))[:16].replace('T', ' ')}", doc.get("address") or "",
                     f"/erp/e/surveys/{doc['id']}", kind="assigned")


hook("surveys", after=survey_after)


async def qr_before(doc, old, user, creating):
    if creating and not doc.get("token"):
        doc["token"] = secrets.token_urlsafe(5)
        doc["scans"], doc["leads"] = 0, 0


hook("qr_codes", before=qr_before)


# ====================================================================== estimation
async def fill_item_lines(lines, rate_key="rate", cost_key="cost"):
    ids = list({ln.get("item_id") for ln in lines or [] if ln.get("item_id")})
    items = {i["id"]: i for i in await db.items.find({"id": {"$in": ids}}, {"_id": 0}).to_list(len(ids) or 1)}
    for ln in lines or []:
        it = items.get(ln.get("item_id"))
        if not it:
            continue
        if not ln.get("description"):
            ln["description"] = it["name"] + (f" — {it['spec']}" if it.get("spec") else "")
        if ln.get(rate_key) in (None, "") and rate_key:
            ln[rate_key] = it.get("std_rate") or 0
        if cost_key and ln.get(cost_key) in (None, ""):
            ln[cost_key] = it.get("cost_rate") or 0
        if not ln.get("unit"):
            ln["unit"] = it.get("unit") or "nos"
        if not ln.get("make") and it.get("make") and "make" in ln:
            ln["make"] = it["make"]
        if ln.get("gst_rate") in (None, "") and it.get("gst_rate"):
            ln["gst_rate"] = it["gst_rate"]


async def boq_before(doc, old, user, creating):
    await fill_item_lines(doc.get("lines"), "rate", "cost")


hook("boqs", before=boq_before)


async def ra_before(doc, old, user, creating):
    for ln in doc.get("lines") or []:
        if ln.get("item_id") and not ln.get("rate"):
            it = await db.items.find_one({"id": ln["item_id"]}, {"_id": 0, "cost_rate": 1})
            ln["rate"] = (it or {}).get("cost_rate") or 0


hook("rate_analyses", before=ra_before)


async def proposal_before(doc, old, user, creating):
    # the price follows the estimate only until the proposal is approved; what was sent to the client never changes by itself
    if doc.get("boq_id") and (creating or doc.get("status") in ("draft", "rejected", "approved")):
        b = await db.boqs.find_one({"id": doc["boq_id"]}, {"_id": 0})
        if b:
            for k in ("subtotal", "discount_pct", "taxable", "gst", "total", "margin_pct"):
                doc[k] = b.get(k)
            doc.setdefault("account_id", b.get("account_id"))
            doc.setdefault("lead_id", b.get("lead_id"))
    if not doc.get("valid_until"):
        doc["valid_until"] = (today_ist() + timedelta(days=int(doc.get("validity_days") or 30))).isoformat()


async def proposal_action(name, new, old, user):
    extra = {}
    if name in ("send", "extend"):
        extra["valid_until"] = (today_ist() + timedelta(days=int(new.get("validity_days") or 30))).isoformat()
    if name == "send":
        b = await db.boqs.find_one({"id": new.get("boq_id")}, {"_id": 0}) if new.get("boq_id") else None
        if b and abs(num(b.get("total")) - num(new.get("total"))) > 0.5:
            raise HTTPException(409, "The estimate changed after this proposal was made. Open the proposal, save it again and send it for approval.")
        if num(new.get("total")) <= 0:
            raise HTTPException(422, "The proposal has no price yet. Link an estimate first.")
        if b:  # what the client was offered stays on the proposal even if the estimate is changed later
            extra["boq_lines"] = [{k: ln.get(k) for k in ("section", "description", "make", "qty", "unit", "rate", "gst_rate", "amount")} for ln in b.get("lines") or []]
        extra["sent_at"] = now_iso()
        if new.get("lead_id"):
            await set_stage(new["lead_id"], "quoted", ("new", "contacted", "survey_scheduled", "survey_done", "estimating"))
    if name == "accept":
        extra["accepted_at"] = now_iso()
        extra["accepted_by"] = new.get("accepted_by") or (user or {}).get("name")
        if new.get("lead_id"):
            await set_stage(new["lead_id"], "won")
    if name == "decline":
        extra["decline_reason"] = new.get("status_reason")
    if name == "revise":
        extra["_open"] = await revise_proposal(new, user)
    return extra


async def revise_proposal(p, user):
    """A new draft with its own copy of the estimate, so the version the client has stays as it was sent."""
    b = await db.boqs.find_one({"id": p.get("boq_id")}, {"_id": 0}) if p.get("boq_id") else None
    if b:
        keep = {f["k"]: b.get(f["k"]) for f in ent("boqs")["fields"] if f["k"] in b}
        b = await create_record("boqs", user, {**keep, "version": int(num(b.get("version")) or 1) + 1, "branch_id": b.get("branch_id")}, system=True)
    keep = {k: p.get(k) for k in ("title", "account_id", "contact_id", "lead_id", "cover_letter", "scope", "exclusions", "deviations", "payment_terms", "validity_days", "terms_set", "compliance", "branch_id")}
    n = await create_record("proposals", user, {**keep, "boq_id": (b or {}).get("id"), "revision_of": p["id"]}, system=True)
    return {"entity": "proposals", "id": n["id"]}


hook("proposals", before=proposal_before, action=proposal_action)


# ====================================================================== projects
async def project_before(doc, old, user, creating):
    if creating and not doc.get("manager_id") and user and user.get("role") == "project_manager":
        doc["manager_id"] = user["id"]  # or he could not open the project he just made
    if doc.get("actual_end") and doc.get("dlp_months"):
        doc["dlp_until"] = add_months(d(doc["actual_end"]), int(doc["dlp_months"])).isoformat()
    if not doc.get("slug") and doc.get("name"):
        doc["slug"] = re.sub(r"[^a-z0-9]+", "-", (doc.get("public_title") or doc["name"]).lower()).strip("-")[:80]
    doc.setdefault("percent_complete", 0)


async def recompute_project(project_id):
    ms = await db.milestones.find({"project_id": project_id, "deleted": {"$ne": True}}, {"_id": 0}).to_list(500)
    tw = sum(float(m.get("weight_pct") or 0) for m in ms)
    pct = round(sum(float(m.get("weight_pct") or 0) * float(m.get("percent") or 0) for m in ms) / tw, 1) if tw else 0
    await db.projects.update_one({"id": project_id}, {"$set": {"percent_complete": pct}})


async def milestone_before(doc, old, user, creating):
    p = float(doc.get("percent") or 0)
    today = today_ist().isoformat()
    if p >= 100:
        doc["status"] = "done"
        doc["actual_start"] = doc.get("actual_start") or min(doc.get("planned_start") or today, today)
        doc["actual_end"] = doc.get("actual_end") or today
    else:
        doc["status"] = "delayed" if doc.get("planned_end") and doc["planned_end"] < today else "in_progress" if p > 0 else "not_started"
        doc["actual_end"] = None  # reopened
        if p > 0 and not doc.get("actual_start"):
            doc["actual_start"] = today


async def milestone_after(doc, old, user, creating):
    await recompute_project(doc["project_id"])


async def milestone_deleted(doc, user):
    await recompute_project(doc["project_id"])


hook("projects", before=project_before)
hook("milestones", before=milestone_before, after=milestone_after, deleted=milestone_deleted)


async def dpr_after(doc, old, user, creating):
    if creating:
        p = await db.projects.find_one({"id": doc["project_id"]}, {"_id": 0, "manager_id": 1, "name": 1})
        if p and p.get("manager_id") and p["manager_id"] != (user or {}).get("id"):
            await notify([p["manager_id"]], f"Daily report: {p['name']} ({doc['date']})", f"{doc.get('manpower_total') or 0} people on site",
                         f"/erp/e/dprs/{doc['id']}")


hook("dprs", after=dpr_after)


async def drawing_action(name, new, old, user):
    if name == "submit":
        return {"submitted_on": today_ist().isoformat()}


hook("drawings", action=drawing_action)


async def ra_bill_before(doc, old, user, creating):
    p = await db.projects.find_one({"id": doc["project_id"]}, {"_id": 0}) or {}
    if creating:
        last = await db.ra_bills.find({"project_id": doc["project_id"]}, {"_id": 0, "bill_no": 1}).to_list(1000)
        doc["bill_no"] = int(max([num(b.get("bill_no")) for b in last] + [0])) + 1  # deleted bills keep their number
        if doc.get("retention_pct") in (None, ""):
            doc["retention_pct"] = p.get("retention_pct") or 0
        prev = await db.ra_bills.find({"project_id": doc["project_id"], "status": {"$ne": "rejected"}, "deleted": {"$ne": True}}, {"_id": 0, "lines": 1, "advance_recovery": 1}).to_list(200)
        done = {}
        for b in prev:
            for ln in b.get("lines") or []:
                k = (ln.get("description") or "").strip().lower()
                done[k] = done.get(k, 0) + float(ln.get("this_qty") or 0)
        for ln in doc.get("lines") or []:
            k = (ln.get("description") or "").strip().lower()
            if not ln.get("prev_qty"):
                ln["prev_qty"] = done.get(k, 0)
        if doc.get("advance_recovery") in (None, "") and p.get("mobilisation_advance"):
            recovered = sum(float(b.get("advance_recovery") or 0) for b in prev)
            left = float(p["mobilisation_advance"]) - recovered
            gross = sum(float(ln.get("this_qty") or 0) * float(ln.get("rate") or 0) for ln in doc.get("lines") or [])
            doc["advance_recovery"] = money(max(0, min(left, gross * float(p.get("advance_recovery_pct") or 0) / 100)))


async def ra_bill_approved(doc, user):
    await db.mb_entries.update_many({"ra_bill_id": doc["id"]}, {"$set": {"status": "billed"}})


async def ra_bill_deleted(doc, user):
    """Measurements on a deleted bill can be billed again."""
    await db.mb_entries.update_many({"ra_bill_id": doc["id"]}, {"$set": {"ra_bill_id": None, "status": "checked"}})


async def ra_bill_action(name, new, old, user):
    if name == "certify" and num(new.get("certified_amount")) > num(new.get("gross")) + 0.5:
        raise HTTPException(422, f"The client can't certify more than the bill (₹{num(new.get('gross')):,.0f} without GST)")


hook("ra_bills", before=ra_bill_before, approved=ra_bill_approved, deleted=ra_bill_deleted, action=ra_bill_action)


async def generate_ra_from_mb(project_id, user, period_to=None):
    """Turns checked measurement-book entries into a draft RA bill (grouped by BOQ item)."""
    q = {"project_id": project_id, "status": "checked", "ra_bill_id": {"$in": [None, ""]}, "deleted": {"$ne": True}}
    if period_to:
        q["date"] = {"$lte": period_to}
    rows = await db.mb_entries.find(q, {"_id": 0}).to_list(5000)
    if not rows:
        raise HTTPException(409, "No checked measurements waiting to be billed")
    groups = {}
    for r in rows:
        k = (r.get("description") or "").strip()
        g = groups.setdefault(k, {"description": k, "unit": r.get("unit"), "this_qty": 0.0, "rate": r.get("rate") or 0})
        g["this_qty"] = round(g["this_qty"] + float(r.get("qty") or 0), 3)
    body = {"project_id": project_id, "period_from": min(r["date"] for r in rows), "period_to": period_to or max(r["date"] for r in rows),
            "lines": list(groups.values())}
    bill = await create_record("ra_bills", user, body)
    await db.mb_entries.update_many({"id": {"$in": [r["id"] for r in rows]}}, {"$set": {"ra_bill_id": bill["id"]}})
    return bill


async def variation_action(name, new, old, user):
    if name == "client_approve":
        return {"client_approved_on": new.get("client_approved_on") or today_ist().isoformat()}


hook("variations", action=variation_action)


# ====================================================================== testing & safety
async def test_action(name, new, old, user):
    if name == "issue":
        ins = await db.instruments.find_one({"id": new.get("instrument_id")}, {"_id": 0})
        if not ins:
            raise HTTPException(422, "Pick the instrument used")
        if not ins.get("calibration_due") or ins["calibration_due"] < (new.get("date") or today_ist().isoformat()):
            raise HTTPException(422, f"{ins['name']} ({ins.get('serial_no')}) was out of calibration on the test date — the certificate can't be issued")
        return {"issued_at": now_iso()}


hook("test_reports", action=test_action)


async def permit_before(doc, old, user, creating):
    if doc.get("ptype") == "ht_work" and doc.get("authorised_person_id"):
        ap = await db.authorised_persons.find_one({"user_id": doc["authorised_person_id"], "deleted": {"$ne": True},
                                                   "valid_until": {"$gte": today_ist().isoformat()}}, {"_id": 0})
        if not ap or not str(ap.get("level", "")).startswith(("HT", "EHV")):
            raise HTTPException(422, "HT work needs an authorised person from the HT register with a valid authorisation")
    if doc.get("valid_from") and doc.get("valid_to") and doc["valid_to"] <= doc["valid_from"]:
        raise HTTPException(422, "Permit end must be after its start")


async def permit_action(name, new, old, user):
    if name == "approve" and user["id"] == old.get("created_by"):
        raise HTTPException(403, "Someone else has to approve a permit you raised")
    if name == "close":
        return {"closed_at": now_iso()}
    if name in ("suspend",):
        await notify_roles(["safety", "project_manager"], f"Work stopped on permit {old.get('code')}", new.get("status_reason") or "", f"/erp/e/permits/{old['id']}", kind="alert")


hook("permits", before=permit_before, action=permit_action)


async def labour_before(doc, old, user, creating):
    """One worker, one day: at most one full day, whichever site it was marked at."""
    share = {"present": 1.0, "half_day": 0.5}.get(doc.get("present"), 0.0)
    q = {"worker_id": doc.get("worker_id"), "date": doc.get("date"), "deleted": {"$ne": True}}
    if not creating:
        q["id"] = {"$ne": doc["id"]}
    others = await db.labour_attendance.find(q, {"_id": 0, "present": 1, "project_id": 1}).to_list(20)
    if any(o.get("project_id") == doc.get("project_id") for o in others):
        raise HTTPException(409, "This worker is already marked for this site on this day")
    if share + sum({"present": 1.0, "half_day": 0.5}.get(o.get("present"), 0.0) for o in others) > 1:
        raise HTTPException(409, "This worker is already marked at another site for the day")


hook("labour_attendance", before=labour_before)


async def worker_before(doc, old, user, creating):
    if doc.get("id_last4"):
        digits = "".join(c for c in doc["id_last4"] if c.isdigit())
        doc["id_last4"] = digits[-4:]


hook("workers", before=worker_before)


# ====================================================================== procurement & stores
async def stock_qty(item_id, store_id):
    rows = await db.stock_moves.find({"item_id": item_id, "store_id": store_id}, {"_id": 0, "qty": 1}).to_list(100000)
    return round(sum(float(r["qty"]) for r in rows), 3)


async def avg_rate(item_id):
    # goods bought (and opening stock); returns and transfers only move what was already bought
    rows = await db.stock_moves.find({"item_id": item_id, "qty": {"$gt": 0}, "kind": {"$in": ["grn", "adjustment"]}}, {"_id": 0, "qty": 1, "rate": 1}).to_list(100000)
    q = sum(float(r["qty"]) for r in rows)
    v = sum(float(r["qty"]) * float(r.get("rate") or 0) for r in rows)
    if q:
        return round(v / q, 2)
    it = await db.items.find_one({"id": item_id}, {"_id": 0, "cost_rate": 1})
    return float((it or {}).get("cost_rate") or 0)


async def move(item_id, store_id, qty, kind, ref, user, rate=None, project_id=None, drum_no=None, serial_no=None, note=None, on=None):
    if rate is None:
        rate = await avg_rate(item_id)
    doc = {"id": new_id(), "date": on or today_ist().isoformat(), "item_id": item_id, "store_id": store_id, "qty": round(float(qty), 3),
           "rate": money(rate), "value": money(float(qty) * float(rate)), "kind": kind, "ref_code": ref.get("code"),
           "ref_entity": ref.get("_entity"), "ref_id": ref.get("id"), "project_id": project_id, "drum_no": drum_no,
           "serial_no": serial_no, "note": note, "created_at": now_iso(), "created_by": user["id"] if user else None, "deleted": False}
    await db.stock_moves.insert_one(dict(doc))
    return doc


async def po_before(doc, old, user, creating):
    for ln in doc.get("lines") or []:
        if ln.get("item_id") and ln.get("rate") in (None, ""):
            rc = await db.rate_contracts.find_one({"vendor_id": doc.get("vendor_id"), "item_id": ln["item_id"], "deleted": {"$ne": True},
                                                   "valid_to": {"$gte": today_ist().isoformat()}}, {"_id": 0})
            ln["rate"] = (rc or {}).get("rate")
    await fill_item_lines(doc.get("lines"), "rate", None)
    for ln in doc.get("lines") or []:
        ln.setdefault("received_qty", 0)


async def po_approved(doc, user):
    if doc.get("pr_id"):
        await db.purchase_requests.update_one({"id": doc["pr_id"], "status": "approved"}, {"$set": {"status": "ordered"}})


async def rate_vendor(vendor_id):
    """Rating out of 5 from the goods receipts: 60% for deliveries on time, 40% for material accepted."""
    grns = await db.grns.find({"vendor_id": vendor_id, "status": "posted", "deleted": {"$ne": True}}, {"_id": 0}).to_list(2000)
    if not grns:
        return
    due = {p["id"]: p.get("delivery_by") for p in await db.purchase_orders.find({"id": {"$in": [g.get("po_id") for g in grns if g.get("po_id")]}}, {"_id": 0, "id": 1, "delivery_by": 1}).to_list(2000)}
    timed = [g for g in grns if due.get(g.get("po_id"))]
    on_time = sum(1 for g in timed if g["date"] <= due[g["po_id"]]) / len(timed) if timed else 1
    rec = sum(num(ln.get("received_qty")) for g in grns for ln in g.get("lines") or [])
    rej = sum(num(ln.get("received_qty")) - num(ln.get("accepted_qty")) for g in grns for ln in g.get("lines") or [])
    good = 1 - min(1, rej / rec) if rec else 1
    await db.vendors.update_one({"id": vendor_id}, {"$set": {"rating": round(5 * (0.6 * on_time + 0.4 * good), 1)}})


hook("purchase_orders", before=po_before, approved=po_approved)


async def grn_before(doc, old, user, creating):
    po = await db.purchase_orders.find_one({"id": doc.get("po_id")}, {"_id": 0}) if doc.get("po_id") else None
    if po:
        doc.setdefault("vendor_id", po.get("vendor_id"))
        if not doc.get("project_id"):
            doc["project_id"] = po.get("project_id")
        open_qty = {}
        for ln in po.get("lines") or []:
            open_qty[ln.get("item_id")] = open_qty.get(ln.get("item_id"), 0) + float(ln.get("qty") or 0) - float(ln.get("received_qty") or 0)
        rates = {ln.get("item_id"): ln.get("rate") for ln in po.get("lines") or []}
        for ln in doc.get("lines") or []:
            ln["ordered_qty"] = round(open_qty.get(ln.get("item_id"), 0), 3)
            if ln.get("rate") in (None, ""):
                ln["rate"] = rates.get(ln.get("item_id"))
    taken = {}
    for n, ln in enumerate(doc.get("lines") or [], 1):
        rec = float(ln.get("received_qty") or 0)
        acc = float(ln.get("accepted_qty") if ln.get("accepted_qty") not in (None, "") else rec)
        ln["accepted_qty"] = acc
        if acc > rec + 1e-9:
            raise HTTPException(422, f"Line {n}: accepted can't be more than received")
        taken[ln.get("item_id")] = taken.get(ln.get("item_id"), 0) + acc
        if po and taken[ln.get("item_id")] > float(ln.get("ordered_qty") or 0) + 1e-9:
            raise HTTPException(422, f"Line {n}: more than the {num(ln.get('ordered_qty')):g} still open on the purchase order")
        short = po and rec + 1e-9 < float(ln.get("ordered_qty") or 0)
        if (acc < rec or short) and not (ln.get("reason") or "").strip() and doc.get("status") == "posted":
            raise HTTPException(422, f"Line {n}: give a reason for the shortage or rejection")


async def grn_action(name, new, old, user):
    if name != "post":
        return None
    if not any(num(ln.get("accepted_qty")) > 0 for ln in new.get("lines") or []):
        raise HTTPException(422, "Enter the quantity received for at least one item")
    await grn_before(new, old, user, False)  # another receipt may have been posted since this draft was made
    for n, ln in enumerate(new.get("lines") or [], 1):
        rec = float(ln.get("received_qty") or 0)
        acc = float(ln.get("accepted_qty") or 0)
        short = new.get("po_id") and rec + 1e-9 < float(ln.get("ordered_qty") or 0)
        if (acc < rec or short) and not (ln.get("reason") or "").strip():
            raise HTTPException(422, f"Line {n}: give a reason for the shortage or rejection before posting")
    ref = {"code": new.get("code"), "_entity": "grns", "id": new["id"]}
    for ln in new.get("lines") or []:
        acc = float(ln.get("accepted_qty") or 0)
        if acc <= 0 or not ln.get("item_id"):
            continue
        await move(ln["item_id"], new["store_id"], acc, "grn", ref, user, rate=float(ln.get("rate") or 0), project_id=new.get("project_id"),
                   drum_no=ln.get("drum_no"), on=new.get("date"))
        it = await db.items.find_one({"id": ln["item_id"]}, {"_id": 0}) or {}
        if ln.get("drum_no"):
            await db.cable_drums.insert_one({"id": new_id(), "drum_no": ln["drum_no"], "item_id": ln["item_id"], "make": it.get("make"),
                                             "size": it.get("spec"), "initial_length": float(ln.get("drum_length") or acc),
                                             "remaining_length": float(ln.get("drum_length") or acc), "store_id": new["store_id"],
                                             "vendor_id": new.get("vendor_id"), "cuts": [], "status": "in_store", "returnable": True,
                                             "created_at": now_iso(), "created_by": user["id"], "deleted": False})
        for sn in [x.strip() for x in (ln.get("serial_nos") or "").splitlines() if x.strip()]:
            await db.serial_items.insert_one({"id": new_id(), "item_id": ln["item_id"], "serial_no": sn, "make": it.get("make"),
                                              "store_id": new["store_id"], "grn_id": new["id"], "status": "in_store",
                                              "created_at": now_iso(), "created_by": user["id"], "deleted": False})
    if new.get("po_id"):
        po = await db.purchase_orders.find_one({"id": new["po_id"]}, {"_id": 0})
        if po:
            got = {}
            for ln in new.get("lines") or []:
                got[ln.get("item_id")] = got.get(ln.get("item_id"), 0) + float(ln.get("accepted_qty") or 0)
            full = True
            for pl in po.get("lines") or []:
                add = min(got.get(pl.get("item_id"), 0), float(pl.get("qty") or 0) - float(pl.get("received_qty") or 0))
                pl["received_qty"] = round(float(pl.get("received_qty") or 0) + max(add, 0), 3)
                got[pl.get("item_id")] = got.get(pl.get("item_id"), 0) - max(add, 0)
                if pl["received_qty"] + 1e-9 < float(pl.get("qty") or 0):
                    full = False
            await db.purchase_orders.update_one({"id": po["id"]}, {"$set": {"lines": po["lines"], "status": "received" if full else "partly_received"}})
            if full and po.get("pr_id"):
                await db.purchase_requests.update_one({"id": po["pr_id"], "status": "ordered"}, {"$set": {"status": "closed"}})
    return {"posted_at": now_iso()}


async def grn_posted(name, new, old, user):
    out = await grn_action(name, new, old, user)
    if name == "post":
        await db.grns.update_one({"id": new["id"]}, {"$set": {"status": "posted", "lines": new.get("lines")}})
        await rate_vendor(new.get("vendor_id"))
    return out


hook("grns", before=grn_before, action=grn_posted)


async def mm_before(doc, old, user, creating):
    t = doc.get("mtype")
    if t in ("issue", "transfer", "scrap", "adjustment") and not doc.get("from_store_id"):
        raise HTTPException(422, "Pick the store the material leaves from")
    if t in ("return", "transfer") and not doc.get("to_store_id"):
        raise HTTPException(422, "Pick the store the material goes to")
    if t in ("issue", "return") and not doc.get("project_id"):
        raise HTTPException(422, "Pick the project")
    if t == "transfer" and doc.get("from_store_id") == doc.get("to_store_id"):
        raise HTTPException(422, "From and to stores must differ")


async def mm_action(name, new, old, user):
    t = new.get("mtype")
    ref = {"code": new.get("code"), "_entity": "material_moves", "id": new["id"]}
    lines = new.get("lines") or []
    if name == "post":
        await check_move(t, new, lines)  # everything is checked before the first line changes stock
        for ln in lines:
            q = float(ln.get("qty") or 0)
            if t == "issue":
                await move(ln["item_id"], new["from_store_id"], -q, "issue", ref, user, project_id=new.get("project_id"), serial_no=ln.get("serial_no"), on=new.get("date"))
                await drum_cut(ln, q, new, user)
                if ln.get("serial_no"):
                    await db.serial_items.update_one({"serial_no": ln["serial_no"], "item_id": ln["item_id"]}, {"$set": {"status": "issued", "project_id": new.get("project_id"), "store_id": None}})
            elif t == "return":
                await move(ln["item_id"], new["to_store_id"], q, "return", ref, user, project_id=new.get("project_id"), on=new.get("date"))
                if ln.get("serial_no"):
                    await db.serial_items.update_one({"serial_no": ln["serial_no"], "item_id": ln["item_id"]}, {"$set": {"status": "in_store", "project_id": None, "store_id": new["to_store_id"]}})
            elif t == "transfer":
                await move(ln["item_id"], new["from_store_id"], -q, "transfer_out", ref, user, note="in transit", on=new.get("date"))
            elif t == "adjustment":
                await move(ln["item_id"], new["from_store_id"], q, "adjustment", ref, user, note=ln.get("remarks"), on=new.get("date"))
            elif t == "scrap":
                await move(ln["item_id"], new["from_store_id"], -q, "scrap", ref, user, on=new.get("date"))
        if t == "transfer":
            return {"status": "in_transit"}
    if name == "receive":
        for ln in lines:
            await move(ln["item_id"], new["to_store_id"], float(ln.get("qty") or 0), "transfer_in", ref, user, on=today_ist().isoformat())
            if ln.get("drum_id"):
                await db.cable_drums.update_one({"id": ln["drum_id"]}, {"$set": {"store_id": new["to_store_id"]}})
            if ln.get("serial_no"):
                await db.serial_items.update_one({"serial_no": ln["serial_no"], "item_id": ln["item_id"]}, {"$set": {"store_id": new["to_store_id"]}})
        return {"received_at": now_iso()}
    return None


async def check_move(t, mm, lines):
    if not lines:
        raise HTTPException(422, "Add at least one item")
    need, cut = {}, {}
    for n, ln in enumerate(lines, 1):
        q = num(ln.get("qty"))
        if q == 0 or (q < 0 and t != "adjustment"):
            raise HTTPException(422, f"Line {n}: enter a quantity above zero")
        need[ln["item_id"]] = need.get(ln["item_id"], 0) + q
        if t == "issue" and ln.get("drum_id"):
            cut[ln["drum_id"]] = cut.get(ln["drum_id"], 0) + q
    names = {i["id"]: i for i in await db.items.find({"id": {"$in": list(need)}}, {"_id": 0, "id": 1, "name": 1, "unit": 1}).to_list(len(need))}
    say = lambda iid, q: f"{q:g} {(names.get(iid) or {}).get('unit') or ''}".strip()  # noqa: E731
    for iid, q in need.items():
        item = (names.get(iid) or {}).get("name", "this item")
        if t == "return":
            out = await db.stock_moves.find({"item_id": iid, "project_id": mm.get("project_id"), "kind": {"$in": ["issue", "return"]}}, {"_id": 0, "qty": 1}).to_list(100000)
            left = round(-sum(num(x["qty"]) for x in out), 3)
            if q > left + 1e-9:
                raise HTTPException(422, f"Only {say(iid, max(left, 0))} of {item} was issued to this project and not returned yet")
            continue
        have = await stock_qty(iid, mm["from_store_id"])
        if (q if t != "adjustment" else -q) > have + 1e-9:
            raise HTTPException(422, f"Only {say(iid, have)} of {item} in this store")
    for did, q in cut.items():
        dr = await db.cable_drums.find_one({"id": did}, {"_id": 0}) or {}
        if q > num(dr.get("remaining_length")) + 1e-6:
            raise HTTPException(422, f"Drum {dr.get('drum_no')} has only {num(dr.get('remaining_length')):g} m left")


async def drum_cut(ln, qty, mm, user):
    if not ln.get("drum_id"):
        return
    dr = await db.cable_drums.find_one({"id": ln["drum_id"]}, {"_id": 0})
    if not dr:
        return
    if qty > float(dr.get("remaining_length") or 0) + 1e-6:
        raise HTTPException(422, f"Drum {dr['drum_no']} has only {dr.get('remaining_length')} m left")
    cuts = (dr.get("cuts") or []) + [{"date": mm.get("date"), "length": qty, "project_id": mm.get("project_id"), "circuit": ln.get("remarks"), "by": user.get("name")}]
    rem = round(float(dr["initial_length"]) - sum(float(c.get("length") or 0) for c in cuts), 2)
    await db.cable_drums.update_one({"id": dr["id"]}, {"$set": {"cuts": cuts, "remaining_length": rem, "project_id": mm.get("project_id"),
                                                               "status": "empty" if rem <= 0.5 else "at_site"}})


hook("material_moves", before=mm_before, action=mm_action)


async def drum_before(doc, old, user, creating):
    cut = sum(float(c.get("length") or 0) for c in doc.get("cuts") or [])
    doc["remaining_length"] = round(float(doc.get("initial_length") or 0) - cut, 2)
    if doc["remaining_length"] < -0.01:
        raise HTTPException(422, "Cuts add up to more than the drum length")
    if doc["remaining_length"] <= 0.5 and doc.get("status") in ("in_store", "at_site"):
        doc["status"] = "empty"


hook("cable_drums", before=drum_before)


EXTRA_LINE = re.compile(r"freight|transport|loading|packing|insurance|round", re.I)


async def vendor_bill_before(doc, old, user, creating):
    doc.setdefault("paid", 0)
    bill_no = re.sub(r"\s+", "", str(doc.get("bill_no") or "")).upper()
    if bill_no and doc.get("vendor_id") and (creating or not same(doc.get("bill_no"), (old or {}).get("bill_no"))):
        fy = fy_of(d(doc.get("bill_date")) or today_ist())
        for o in await db.vendor_bills.find({"vendor_id": doc["vendor_id"], "deleted": {"$ne": True}}, {"_id": 0, "id": 1, "code": 1, "bill_no": 1, "bill_date": 1}).to_list(5000):
            if o["id"] != doc["id"] and re.sub(r"\s+", "", str(o.get("bill_no") or "")).upper() == bill_no and fy_of(d(o.get("bill_date")) or today_ist()) == fy:
                raise HTTPException(409, f"Bill {o['bill_no']} from this vendor is already entered as {o.get('code')}")
    if not doc.get("due_date") and doc.get("bill_date"):
        v = await db.vendors.find_one({"id": doc.get("vendor_id")}, {"_id": 0, "payment_terms_days": 1}) or {}
        days = v.get("payment_terms_days")
        doc["due_date"] = (d(doc["bill_date"]) + timedelta(days=int(30 if days is None else days))).isoformat()
    doc["match_status"] = await match_bill(doc)


async def match_bill(doc):
    """Three-way check. Billing part of a delivery is fine; billing more than was received, or at another rate than the
    purchase order's, is not."""
    if not doc.get("po_id"):
        return "no_po"
    po = await db.purchase_orders.find_one({"id": doc["po_id"]}, {"_id": 0}) or {}
    grns = await db.grns.find({"po_id": doc["po_id"], "status": "posted", "deleted": {"$ne": True}}, {"_id": 0}).to_list(200)
    if not grns:
        return "no_grn"
    goods = [ln for ln in doc.get("lines") or [] if not EXTRA_LINE.search(ln.get("description") or "")]
    qty = lambda b: sum(num(ln.get("qty")) for ln in b.get("lines") or [] if not EXTRA_LINE.search(ln.get("description") or ""))  # noqa: E731
    names = {i["id"]: i.get("name") for i in await db.items.find({"id": {"$in": [ln.get("item_id") for ln in po.get("lines") or [] if ln.get("item_id")]}}, {"_id": 0, "id": 1, "name": 1}).to_list(500)}
    for ln in goods:
        r = num(ln.get("rate"))
        own = [p for p in po.get("lines") or [] if same(p.get("description"), ln.get("description")) or (ln.get("description") and same(names.get(p.get("item_id")), ln.get("description")))]
        rates = [num(p.get("rate")) for p in own or po.get("lines") or []]
        if rates and not any(r <= x + 0.01 if own else abs(r - x) <= 0.01 for x in rates):
            return "rate_mismatch"
    earlier = await db.vendor_bills.find({"po_id": doc["po_id"], "id": {"$ne": doc["id"]}, "deleted": {"$ne": True}}, {"_id": 0, "lines": 1}).to_list(500)
    accepted = sum(num(ln.get("accepted_qty")) for g in grns for ln in g.get("lines") or [])
    if qty(doc) + sum(qty(b) for b in earlier) > accepted + 0.01:
        return "qty_mismatch"
    return "matched"


hook("vendor_bills", before=vendor_bill_before)


def settled_by(pay, bill):
    """What a payment takes off a bill: the money, plus TDS deducted now, unless the bill already left its TDS out of the payable."""
    return money(num(pay.get("amount")) + (0 if num(bill.get("tds")) else num(pay.get("tds"))))


async def one_account(value, what, must=True):
    """The bank or cash account money moved through: filled in when there is only one, asked for when there are several."""
    if value:
        return value
    accs = await db.bank_accounts.find({"active": {"$ne": False}, "deleted": {"$ne": True}}, {"_id": 0, "id": 1}).to_list(3)
    if len(accs) > 1 and must:
        raise HTTPException(422, f"Choose the account it was {what}")
    return accs[0]["id"] if len(accs) == 1 else None


async def bill_of(pay):
    for k, coll in (("vendor_bill_id", "vendor_bills"), ("sc_bill_id", "sc_bills")):
        if pay.get(k):
            return coll, k, await db[coll].find_one({"id": pay[k]}, {"_id": 0})
    return None, None, None


async def vp_before(doc, old, user, creating):
    if doc.get("mode") == "cash" and not doc.get("reference"):
        doc["reference"] = "Cash"
    coll, k, b = await bill_of(doc)
    if not b:
        return
    if doc.get("vendor_id") and doc["vendor_id"] != b.get("vendor_id"):
        raise HTTPException(422, "That bill belongs to another vendor")
    left = num(b.get("payable") if coll == "vendor_bills" else b.get("net")) - num(b.get("paid"))
    waiting = await db.vendor_payments.find({k: doc[k], "id": {"$ne": doc["id"]}, "status": {"$in": ["pending_approval", "approved"]}, "deleted": {"$ne": True}}, {"_id": 0}).to_list(200)
    left -= sum(settled_by(p, b) for p in waiting)
    if settled_by(doc, b) > left + 1:
        raise HTTPException(422, f"Only ₹{max(left, 0):,.2f} is left to pay on this bill" + (" (another payment is on its way)" if waiting else ""))


async def vp_action(name, new, old, user):
    if name != "pay":
        return None
    new["bank_account_id"] = await one_account(new.get("bank_account_id"), "paid from")
    coll, _, b = await bill_of(new)
    if b:
        b["paid"] = money(num(b.get("paid")) + settled_by(new, b))
        compute(ent(coll), b)
        done = num(b.get("balance")) <= 0.5
        b["status"] = "paid" if done else ("part_paid" if coll == "vendor_bills" else b.get("status"))
        await db[coll].update_one({"id": b["id"]}, {"$set": {k: b[k] for k in ("paid", "balance", "status")}})
    return {"paid_at": now_iso()}


hook("vendor_payments", before=vp_before, action=vp_action)


async def work_order_before(doc, old, user, creating):
    if doc.get("tds_pct") in (None, ""):
        v = await db.vendors.find_one({"id": doc.get("vendor_id")}, {"_id": 0, "pan": 1, "gstin": 1}) or {}
        pan = v.get("pan") or str(v.get("gstin") or "")[2:12]
        doc["tds_pct"] = ST.tds_contractor_pct(pan) if pan else 2.0  # no PAN on file yet: take 2% and show it, so it gets checked


hook("work_orders", before=work_order_before)


async def sc_bill_before(doc, old, user, creating):
    wo = await db.work_orders.find_one({"id": doc.get("work_order_id")}, {"_id": 0}) or {}
    doc["vendor_id"] = doc.get("vendor_id") or wo.get("vendor_id")
    doc["project_id"] = doc.get("project_id") or wo.get("project_id")
    for k in ("retention_pct", "tds_pct"):
        if doc.get(k) in (None, ""):
            doc[k] = wo.get(k)
    doc.setdefault("paid", 0)
    prev = await db.sc_bills.find({"work_order_id": doc.get("work_order_id"), "id": {"$ne": doc["id"]}, "status": {"$ne": "rejected"}, "deleted": {"$ne": True}}, {"_id": 0, "lines": 1}).to_list(200)
    done, order = {}, {}
    key = lambda ln: re.sub(r"\s+", " ", ln.get("description") or "").strip().lower()  # noqa: E731
    for b in prev:
        for ln in b.get("lines") or []:
            done[key(ln)] = done.get(key(ln), 0) + num(ln.get("this_qty"))
    for ln in wo.get("lines") or []:
        order[key(ln)] = order.get(key(ln), 0) + num(ln.get("qty"))
    now_ = {}
    for n, ln in enumerate(doc.get("lines") or [], 1):
        k = key(ln)
        if creating and not ln.get("prev_qty"):
            ln["prev_qty"] = done.get(k, 0)
        now_[k] = now_.get(k, 0) + num(ln.get("this_qty"))
        if k in order and done.get(k, 0) + now_[k] > order[k] + 1e-6:
            raise HTTPException(422, f"Line {n}: the work order has {order[k]:g} and {done.get(k, 0):g} is billed already. Change the work order first if more was agreed.")


hook("sc_bills", before=sc_bill_before)


async def vreg_after(doc, old, user, creating):
    if not creating and old and old.get("status") != "approved" and doc.get("status") == "approved" and not doc.get("vendor_id"):
        v = await create_record("vendors", user, {"name": doc["company"], "vtype": doc.get("vtype") or "supplier", "gstin": doc.get("gstin"),
                                                  "phone": doc.get("phone"), "email": doc.get("email"), "town": doc.get("town"),
                                                  "contact_person": doc.get("contact_person"), "licence_no": doc.get("licence_no")}, system=True)
        await db.vendor_registrations.update_one({"id": doc["id"]}, {"$set": {"vendor_id": v["id"]}})


hook("vendor_registrations", after=vreg_after)


# ====================================================================== finance
OPEN_INVOICE = {"status": {"$in": ["issued", "part_paid"]}, "itype": {"$ne": "proforma"}, "deleted": {"$ne": True}}


async def ra_invoice_values(ra):
    """What an invoice for a running bill says: the amount the client certified, and what he keeps back from it."""
    p = await db.projects.find_one({"id": ra["project_id"]}, {"_id": 0, "name": 1, "branch_id": 1, "account_id": 1}) or {}
    base = num(ra.get("certified_amount")) or num(ra.get("gross"))
    return {"account_id": p.get("account_id"), "project_id": ra["project_id"], "branch_id": p.get("branch_id"), "itype": "ra_bill",
            "lines": [{"description": f"RA bill {num(ra.get('bill_no')):g} — {p.get('name', '')} (up to {ra.get('period_to')})", "hsn": "9954",
                       "qty": 1, "unit": "ls", "rate": base, "gst_rate": ra.get("gst_rate") or "18"}],
            "retention": money(base * num(ra.get("retention_pct")) / 100), "tds_expected": money(base * num(ra.get("tds_pct")) / 100),
            "advance_adjusted": ra.get("advance_recovery") or 0, "other_deductions": ra.get("other_deductions") or 0}


async def invoice_before(doc, old, user, creating):
    if doc.get("ra_bill_id") and (creating or not doc.get("lines")):
        ra = await db.ra_bills.find_one({"id": doc["ra_bill_id"]}, {"_id": 0})
        if ra:
            other = await db.invoices.find_one({"ra_bill_id": ra["id"], "id": {"$ne": doc["id"]}, "status": {"$ne": "cancelled"}, "deleted": {"$ne": True}}, {"_id": 0, "code": 1})
            if other:
                raise HTTPException(409, f"This running bill is already on invoice {other['code']}")
            vals = await ra_invoice_values(ra)
            doc["project_id"], doc["itype"] = ra["project_id"], "ra_bill"
            doc["branch_id"] = vals["branch_id"] or doc.get("branch_id")
            for k in ("lines", "retention", "tds_expected", "advance_adjusted", "other_deductions"):
                if doc.get(k) in (None, "", []):  # what the person typed stays
                    doc[k] = vals[k]
    doc.setdefault("paid", 0)
    if not doc.get("due_date") and doc.get("date"):
        acc = await db.accounts.find_one({"id": doc.get("account_id")}, {"_id": 0, "credit_days": 1}) or {}
        days = acc.get("credit_days")
        doc["due_date"] = (d(doc["date"]) + timedelta(days=int(30 if days is None else days))).isoformat()


def invoice_status(inv):
    """issued / part paid / paid from the money on it; a draft or cancelled invoice keeps its status."""
    if inv.get("status") not in ("issued", "part_paid", "paid"):
        return inv.get("status")
    if num(inv.get("balance")) <= 0.5:
        return "paid"
    return "part_paid" if num(inv.get("paid")) or num(inv.get("credited")) or num(inv.get("retention_released")) else "issued"


async def save_invoice(inv):
    """Works out the amount to collect again after money, a credit note or retention changed it."""
    compute(ent("invoices"), inv)
    inv["status"] = invoice_status(inv)
    await db.invoices.update_one({"id": inv["id"]}, {"$set": {k: inv.get(k) for k in ("paid", "credited", "tds_booked", "retention_released", "receivable", "balance", "status")}})
    if inv.get("ra_bill_id") and inv["status"] in ("paid", "part_paid", "issued"):
        await db.ra_bills.update_one({"id": inv["ra_bill_id"], "status": {"$in": ["invoiced", "paid"]}}, {"$set": {"status": "paid" if inv["status"] == "paid" else "invoiced"}})
    return inv


async def invoice_action(name, new, old, user):
    if name == "issue":
        if num(new.get("total")) <= 0:
            raise HTTPException(422, "The invoice total is zero. Add the lines first.")
        on = d(new.get("date")) or today_ist()
        code = await (doc_number("PI", new.get("branch_id"), on) if new.get("itype") == "proforma" else gst_number("INV", new.get("branch_id"), on))
        if new.get("ra_bill_id"):
            await db.ra_bills.update_one({"id": new["ra_bill_id"]}, {"$set": {"status": "invoiced", "invoice_id": new["id"]}})
        return {"issued_at": now_iso(), "code": code, "draft_code": old.get("code")}
    if name == "release_retention":
        new["retention_released"] = new.get("retention")
        compute(ent("invoices"), new)
        return {"status": invoice_status({**new, "status": "part_paid"})}
    if name == "cancel":
        if num(old.get("paid")):
            raise HTTPException(409, "Money has been received against this invoice, so use a credit note instead")
        if new.get("ra_bill_id"):
            ra = await db.ra_bills.find_one({"id": new["ra_bill_id"]}, {"_id": 0, "certified_amount": 1}) or {}
            await db.ra_bills.update_one({"id": new["ra_bill_id"], "invoice_id": new["id"]}, {"$set": {"status": "certified" if ra.get("certified_amount") else "approved", "invoice_id": None}})


hook("invoices", before=invoice_before, action=invoice_action)


async def settle(receipt, allocs=None):
    """Puts a confirmed receipt against invoices: the ones named, or the client's oldest open ones. TDS the invoice already
    expected was left out of its balance, so it is ticked off there and does not pay anything else. What is left is an advance."""
    cash, tds = num(receipt.get("amount")), num(receipt.get("tds"))
    first = receipt.get("applied") is None
    if not first:  # a later "use the advance": only what is still unmatched
        cash, tds = num(receipt.get("unapplied")), 0.0
    out = [] if first else list(receipt.get("allocations") or [])
    if allocs:
        rows = [(await db.invoices.find_one({"id": a["invoice_id"]}, {"_id": 0}), num(a.get("amount"))) for a in allocs]
    else:
        rows = [(i, None) for i in await db.invoices.find({**OPEN_INVOICE, "account_id": receipt["account_id"]}, {"_id": 0}).sort([("date", 1), ("code", 1)]).to_list(1000)]
    for inv, want in rows:
        if not inv or cash + tds <= 0.005:
            continue
        seen = min(tds, max(num(inv.get("tds_expected")) - num(inv.get("tds_booked")), 0))
        tds -= seen
        take = min(cash + tds, num(inv.get("balance")), want if want is not None else 1e18)
        if take <= 0 and not seen:
            continue
        by_tds = min(tds, max(take, 0))
        tds -= by_tds
        cash -= max(take, 0) - by_tds
        inv["paid"] = money(num(inv.get("paid")) + max(take, 0))
        inv["tds_booked"] = money(num(inv.get("tds_booked")) + seen + by_tds)
        await save_invoice(inv)
        if take > 0:
            out.append({"invoice_id": inv["id"], "amount": money(take)})
    applied = money(sum(num(a["amount"]) for a in out))
    res = {"allocations": out, "applied": applied, "unapplied": money(max(cash + tds, 0))}
    await db.receipts.update_one({"id": receipt["id"]}, {"$set": res})
    return res


async def check_allocations(doc):
    rows = [a for a in doc.get("allocations") or [] if a.get("invoice_id") or num(a.get("amount"))]
    for n, a in enumerate(rows, 1):
        inv = await db.invoices.find_one({"id": a.get("invoice_id"), **OPEN_INVOICE}, {"_id": 0})
        if not inv or inv.get("account_id") != doc.get("account_id"):
            raise HTTPException(422, f"Line {n}: pick an open invoice of this client")
        if a.get("amount") in (None, ""):
            a["amount"] = num(inv.get("balance"))
        if num(a["amount"]) <= 0 or num(a["amount"]) > num(inv.get("balance")) + 0.5:
            raise HTTPException(422, f"Line {n}: {inv['code']} has ₹{num(inv.get('balance')):,.2f} open")
    if sum(num(a["amount"]) for a in rows) > num(doc.get("amount")) + num(doc.get("tds")) + 0.5:
        raise HTTPException(422, "The amounts against invoices add up to more than was received")
    doc["allocations"] = rows


async def receipt_before(doc, old, user, creating):
    if creating and user and user.get("role") not in ("client",):
        doc["status"] = "confirmed"
        doc["bank_account_id"] = await one_account(doc.get("bank_account_id"), "received into", must=False)
        await check_allocations(doc)


async def receipt_after(doc, old, user, creating):
    if creating and doc.get("status") == "confirmed":
        await settle(doc, doc.get("allocations"))
    if creating and doc.get("status") == "pending":
        await notify_roles(["accounts"], f"Client says they paid ₹{num(doc.get('amount')):,.0f}", doc.get("reference") or "", f"/erp/e/receipts/{doc['id']}", kind="alert")


async def receipt_action(name, new, old, user):
    if name == "confirm":
        new["bank_account_id"] = await one_account(new.get("bank_account_id"), "received into", must=False)
        return {**await settle(new, new.get("allocations")), "confirmed_by": user["id"], "confirmed_at": now_iso()}
    if name == "match":
        return await settle(new)


hook("receipts", before=receipt_before, after=receipt_after, action=receipt_action)


async def credit_note_before(doc, old, user, creating):
    inv = await db.invoices.find_one({"id": doc.get("invoice_id"), "status": {"$in": ["issued", "part_paid", "paid"]}, "itype": {"$ne": "proforma"}}, {"_id": 0})
    if not inv:
        raise HTTPException(422, "Pick an issued tax invoice")
    left = money(num(inv.get("total")) - num(inv.get("credited")))
    if num(doc.get("amount")) > left + 0.005:
        raise HTTPException(422, f"Only ₹{left:,.2f} of {inv['code']} is not credited yet")
    doc["account_id"], doc["branch_id"], doc["project_id"] = inv.get("account_id"), inv.get("branch_id"), inv.get("project_id")
    doc["interstate"] = bool(inv.get("interstate"))
    if doc.get("gst") in (None, ""):
        doc["gst"] = money(num(doc["amount"]) * num(inv.get("gst")) / num(inv.get("total"))) if num(inv.get("total")) else 0
    if num(doc["gst"]) > num(doc["amount"]):
        raise HTTPException(422, "The GST can't be more than the credit note")


async def credit_note_after(doc, old, user, creating):
    if creating:
        await credit_invoice(doc, 1)


async def credit_note_deleted(doc, user):
    await credit_invoice(doc, -1)


async def credit_invoice(doc, sign):
    inv = await db.invoices.find_one({"id": doc["invoice_id"]}, {"_id": 0})
    if inv:
        inv["credited"] = money(max(num(inv.get("credited")) + sign * num(doc.get("amount")), 0))
        await save_invoice(inv)


hook("credit_notes", before=credit_note_before, after=credit_note_after, deleted=credit_note_deleted)


async def transfer_before(doc, old, user, creating):
    if doc.get("from_account") and doc.get("from_account") == doc.get("to_account"):
        raise HTTPException(422, "Choose two different accounts")


hook("transfers", before=transfer_before)


async def expense_before(doc, old, user, creating):
    if num(doc.get("gst")) > num(doc.get("amount")):
        raise HTTPException(422, "The GST can't be more than the amount")


async def expense_action(name, new, old, user):
    if name == "reimburse":
        return {"paid_from": await one_account(new.get("paid_from"), "paid from"), "paid_on": today_ist().isoformat()}


hook("expenses", before=expense_before, action=expense_action)


# ====================================================================== service
async def sla_hours(priority, amc_id=None):
    s = await get_settings()
    sla = {**SLA_DEFAULTS, **(s.get("sla") or {})}
    reply, fix = sla.get(priority or "normal", SLA_DEFAULTS["normal"])
    if amc_id:
        amc = await db.amc_contracts.find_one({"id": amc_id}, {"_id": 0})
        if amc and priority in ("urgent", "high"):
            reply, fix = min(reply, amc.get("response_hours") or reply), min(fix, amc.get("restore_hours") or fix)
    return reply, fix


async def ticket_before(doc, old, user, creating):
    if creating or (old and old.get("priority") != doc.get("priority")):
        amc_id = None
        if doc.get("asset_id"):
            a = await db.installed_assets.find_one({"id": doc["asset_id"]}, {"_id": 0})
            if a:
                doc.setdefault("account_id", a.get("account_id")) if not doc.get("account_id") else None
                amc_id = a.get("amc_id")
        reply, fix = await sla_hours(doc.get("priority"), amc_id)
        base = datetime.fromisoformat(doc.get("created_at") or now_iso()) if not creating else now()
        doc["respond_by"] = (base + timedelta(hours=reply)).isoformat()
        doc["restore_by"] = (base + timedelta(hours=fix)).isoformat()
    if doc.get("assigned_to") and doc.get("status") == "new":
        doc["status"] = "assigned"
    if doc.get("status") in ("resolved", "closed") and not doc.get("resolved_at"):
        doc["resolved_at"] = now_iso()
    doc["sla_breached"] = past_target(doc)


def past_target(t):
    """Late if the first reply or the fix came after its target (or hasn't come and the time has passed). A late reply stays late
    after someone answers; the clock stands still while we wait for the customer."""
    at = lambda x: datetime.fromisoformat(str(x).replace("Z", "+00:00")) if x else None  # noqa: E731
    late = lambda due, done: bool(due) and (at(done) or now()) > at(due)  # noqa: E731
    if late(t.get("respond_by"), t.get("first_response_at")):
        return True
    return late(t.get("restore_by"), t.get("resolved_at") or t.get("waiting_since"))


async def ticket_after(doc, old, user, creating):
    if doc.get("assigned_to") and (creating or (old and old.get("assigned_to") != doc.get("assigned_to"))):
        await notify([doc["assigned_to"]], f"Service request {doc.get('code')}: {doc.get('title')}",
                     f"{(doc.get('priority') or 'normal').capitalize()} priority, fix by {ist_text(doc.get('restore_by'))}", f"/erp/e/tickets/{doc['id']}", kind="assigned")
    if creating and doc.get("priority") == "urgent":
        await notify_roles(["service_manager"], f"Urgent service request: {doc.get('title')}", "", f"/erp/e/tickets/{doc['id']}", kind="sla")


async def ticket_action(name, new, old, user):
    extra = {}
    if not old.get("first_response_at") and name in ("start", "wait", "resolve"):
        extra["first_response_at"] = now_iso()
    if name == "wait":
        extra["waiting_since"] = now_iso()
    elif old.get("waiting_since"):  # the time spent waiting is added to the fix-by target
        waited = now() - datetime.fromisoformat(old["waiting_since"])
        extra["waiting_since"] = None
        if old.get("restore_by"):
            extra["restore_by"] = (datetime.fromisoformat(old["restore_by"]) + waited).isoformat()
    if name == "resolve":
        extra["resolved_at"] = now_iso()
    if name == "reopen":
        extra["resolved_at"] = None
    extra["sla_breached"] = past_target({**new, **extra})
    return extra


hook("tickets", before=ticket_before, after=ticket_after, action=ticket_action)


async def asset_before(doc, old, user, creating):
    if creating and not doc.get("qr_token"):
        doc["qr_token"] = secrets.token_urlsafe(6)


hook("installed_assets", before=asset_before)


async def amc_action(name, new, old, user):
    if name == "activate":
        start, end = d(new["start"]), d(new["end"])
        days = (end - start).days + 1
        count = max(1, round(num(new.get("visits_per_year") or 1) * days / 365))  # half a year has half the visits
        gap = days / count
        for k in range(count):
            when = start + timedelta(days=int(gap * k + gap / 2))
            if when.weekday() == 6 and when < end:  # not on a Sunday
                when += timedelta(days=1)
            await create_record("pm_jobs", user, {"amc_id": new["id"], "account_id": new["account_id"], "asset_ids": new.get("asset_ids") or [],
                                                  "scheduled_on": when.isoformat()}, system=True)
        await db.installed_assets.update_many({"id": {"$in": new.get("asset_ids") or []}}, {"$set": {"amc_id": new["id"]}})
    if name == "renew":
        start = d(new["end"]) + timedelta(days=1)
        months = max(1, round(((d(new["end"]) - d(new["start"])).days + 1) / 30.4375))
        keep = {k: new.get(k) for k in ("account_id", "title", "scope", "asset_ids", "visits_per_year", "price", "billing", "response_hours", "restore_hours", "branch_id")}
        nxt = await create_record("amc_contracts", user, {**keep, "start": start.isoformat(), "end": (add_months(start, months) - timedelta(days=1)).isoformat(),
                                                          "renewed_from": new["id"]}, system=True)
        return {"renewed_to": nxt["id"], "_open": {"entity": "amc_contracts", "id": nxt["id"]}}
    return None


hook("amc_contracts", action=amc_action)


async def pm_action(name, new, old, user):
    if name == "complete":
        today = today_ist()
        amc = await db.amc_contracts.find_one({"id": new.get("amc_id")}, {"_id": 0}) or {}
        nxt = await db.pm_jobs.find({"amc_id": new.get("amc_id"), "id": {"$ne": new["id"]}, "status": "scheduled", "deleted": {"$ne": True}}, {"_id": 0, "scheduled_on": 1}).sort("scheduled_on", 1).to_list(1) if new.get("amc_id") else []
        due = nxt[0]["scheduled_on"] if nxt else (today + timedelta(days=int(365 / max(1, num(amc.get("visits_per_year") or 4))))).isoformat()
        await db.installed_assets.update_many({"id": {"$in": new.get("asset_ids") or []}}, {"$set": {"last_service_on": today.isoformat(), "next_service_on": due}})
        return {"completed_at": now_iso()}


hook("pm_jobs", action=pm_action)


# ====================================================================== HR
def haversine(a, b):
    R_ = 6371000
    la1, lo1, la2, lo2 = map(math.radians, (a["lat"], a["lng"], b["lat"], b["lng"]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * R_ * math.asin(math.sqrt(h))


async def attendance_before(doc, old, user, creating):
    site = None
    if doc.get("project_id"):
        p = await db.projects.find_one({"id": doc["project_id"]}, {"_id": 0, "gps": 1})
        site = (p or {}).get("gps")
    elif doc.get("branch_id_at"):
        b = await db.branches.find_one({"id": doc["branch_id_at"]}, {"_id": 0, "lat": 1, "lng": 1})
        if b and b.get("lat"):
            site = {"lat": b["lat"], "lng": b["lng"]}
    flag = ""
    if site and doc.get("in_gps"):
        dist = haversine(site, doc["in_gps"])
        doc["distance_m"] = round(dist)
        s = await get_settings()
        if dist > float(s.get("geofence_m") or 300):
            flag = "outside"
    if doc.get("check_in") and not flag:
        s = await get_settings()
        wh = s.get("working_hours") or {"start": "09:30", "days": [0, 1, 2, 3, 4, 5]}
        t = ist(doc["check_in"])
        h, m = map(int, str(wh.get("start") or "09:30").split(":"))
        if t.weekday() in (wh.get("days") or range(6)) and (t.hour * 60 + t.minute) > h * 60 + m + int(s.get("late_after_min") or 15):
            flag = "late"
    if doc.get("check_in") and doc.get("check_out"):
        a, b = datetime.fromisoformat(doc["check_in"]), datetime.fromisoformat(doc["check_out"])
        doc["hours"] = round(max((b - a).total_seconds(), 0) / 3600, 2)
    elif doc.get("check_in") and doc.get("date") and doc["date"] < today_ist().isoformat():
        flag = flag or "no_checkout"
    doc["flag"] = flag


hook("attendance", before=attendance_before)


async def payroll_action(name, new, old, user):
    """Paying the salaries: the money leaves an account, and advances are marked as recovered."""
    if name != "pay":
        return None
    acc = await one_account(new.get("paid_from"), "paid from")
    for ln in new.get("lines") or []:
        left = num(ln.get("advance"))
        for a in await db.advances.find({"employee_id": ln.get("employee_id"), "status": "approved", "deleted": {"$ne": True}}, {"_id": 0}).sort("date", 1).to_list(20):
            take = min(left, num(a.get("amount")) - num(a.get("recovered")))
            if take <= 0:
                continue
            got = money(num(a.get("recovered")) + take)
            left -= take
            await db.advances.update_one({"id": a["id"]}, {"$set": {"recovered": got, "status": "closed" if got >= num(a.get("amount")) - 0.5 else "approved"}})
    return {"paid_from": acc, "paid_on": new.get("paid_on") or today_ist().isoformat()}


hook("payroll_runs", action=payroll_action)


async def liaison_before(doc, old, user, creating):
    if old and old.get("stage") != doc.get("stage"):
        stages = doc.get("stages") or []
        for s in stages:
            if s.get("stage") == old.get("stage") and not s.get("done_on"):
                s["done_on"] = today_ist().isoformat()
        if not any(s.get("stage") == doc.get("stage") for s in stages):
            stages.append({"stage": doc.get("stage"), "expected_on": None, "done_on": today_ist().isoformat() if doc.get("stage") in ("energised", "closed") else None, "notes": ""})
        doc["stages"] = stages


hook("liaisons", before=liaison_before)


async def insight_before(doc, old, user, creating):
    if doc.get("status") == "published" and not doc.get("publish_at"):
        doc["publish_at"] = now_iso()[:16]
    if doc.get("status") == "scheduled" and not doc.get("publish_at"):
        raise HTTPException(422, "Set the publish time for a scheduled post")


hook("insights", before=insight_before)


async def testimonial_before(doc, old, user, creating):
    if doc.get("published") and not doc.get("permission"):
        raise HTTPException(422, "Only testimonials the client agreed to share can be published")


hook("testimonials", before=testimonial_before)
