"""One-time fixes to records saved by an older version. Each step runs once (marked in db.run_marks) and is safe to run again.

2026-12: the money rules changed (credit notes reduce an invoice, a receipt remembers what is still an advance, TDS counts once,
won and lost leads keep their date), so older records get the values the new rules need. No amount that a person typed changes."""
import logging
from datetime import datetime, timezone

from core import db, now_iso

log = logging.getLogger("spi.migrate")
ALIVE = {"deleted": {"$ne": True}}


async def credit_notes():
    from hooks import num, money, save_invoice
    total = {}
    for c in await db.credit_notes.find(ALIVE, {"_id": 0}).to_list(100000):
        inv = await db.invoices.find_one({"id": c.get("invoice_id")}, {"_id": 0})
        if not inv:
            continue
        upd = {k: inv.get(k) for k in ("account_id", "branch_id", "project_id") if not c.get(k)} | {"interstate": bool(inv.get("interstate"))}
        if c.get("gst") in (None, "") and num(inv.get("total")):
            upd["gst"] = money(num(c["amount"]) * num(inv.get("gst")) / num(inv["total"]))
        await db.credit_notes.update_one({"id": c["id"]}, {"$set": upd})
        total[inv["id"]] = total.get(inv["id"], 0) + num(c["amount"])
    for iid, amt in total.items():
        inv = await db.invoices.find_one({"id": iid}, {"_id": 0})
        if not inv.get("credited"):
            inv["credited"] = money(min(amt, num(inv.get("total"))))
            await save_invoice(inv)


async def receipts():
    from hooks import num, money
    for r in await db.receipts.find({**ALIVE, "status": "confirmed", "applied": {"$exists": False}}, {"_id": 0}).to_list(100000):
        applied = money(sum(num(a.get("amount")) for a in r.get("allocations") or []))
        await db.receipts.update_one({"id": r["id"]}, {"$set": {"applied": applied, "unapplied": money(max(num(r.get("amount")) - applied, 0))}})


async def paid_bills():
    """What was paid on each bill, counted again from the payments themselves."""
    from engine import compute, ent
    from hooks import num, money, settled_by
    for key, coll in (("vendor_bill_id", "vendor_bills"), ("sc_bill_id", "sc_bills")):
        pays = {}
        for p in await db.vendor_payments.find({**ALIVE, "status": "paid", key: {"$nin": [None, ""]}}, {"_id": 0}).to_list(100000):
            pays.setdefault(p[key], []).append(p)
        for b in await db[coll].find(ALIVE, {"_id": 0}).to_list(100000):
            if b["id"] in pays:
                b["paid"] = money(sum(settled_by(p, b) for p in pays[b["id"]]))
            compute(ent(coll), b)
            upd = {"paid": b.get("paid") or 0, "balance": b["balance"]}
            if b["id"] in pays and num(b["balance"]) <= 0.5:
                upd["status"] = "paid"
            await db[coll].update_one({"id": b["id"]}, {"$set": upd})


async def leads():
    for l in await db.leads.find(ALIVE, {"_id": 0, "id": 1, "stage": 1, "won_at": 1, "lost_at": 1, "updated_at": 1, "response_due_at": 1}).to_list(200000):
        upd = {}
        if l.get("stage") in ("won", "lost") and not l.get(f"{l['stage']}_at"):
            moved = await db.audit_logs.find_one({"entity": "leads", "entity_id": l["id"], "details.changes.stage.1": l["stage"]}, {"_id": 0, "at": 1}, sort=[("seq", -1)])
            upd[f"{l['stage']}_at"] = (moved or {}).get("at") or l.get("updated_at")
        due = str(l.get("response_due_at") or "")
        if due and not due.endswith("+00:00"):
            t = datetime.fromisoformat(due.replace("Z", "+00:00"))
            if t.tzinfo:
                upd["response_due_at"] = t.astimezone(timezone.utc).isoformat()
        if upd:
            await db.leads.update_one({"id": l["id"]}, {"$set": upd})


async def sent_proposals():
    """A copy of the estimate lines the client was offered, where the estimate has not changed since."""
    for p in await db.proposals.find({**ALIVE, "status": {"$in": ["sent", "accepted", "declined", "expired"]}, "boq_id": {"$nin": [None, ""]}, "boq_lines": {"$exists": False}}, {"_id": 0}).to_list(20000):
        b = await db.boqs.find_one({"id": p["boq_id"]}, {"_id": 0})
        if b and abs(float(b.get("total") or 0) - float(p.get("total") or 0)) <= 0.5:
            lines = [{k: ln.get(k) for k in ("section", "description", "make", "qty", "unit", "rate", "gst_rate", "amount")} for ln in b.get("lines") or []]
            await db.proposals.update_one({"id": p["id"]}, {"$set": {"boq_lines": lines}})


STEPS = [("2026-12-credit-notes", credit_notes), ("2026-12-receipts", receipts), ("2026-12-paid-bills", paid_bills), ("2026-12-leads", leads), ("2026-12-sent-proposals", sent_proposals)]


async def move_marks():
    """"This has run" marks used to be kept in `jobs`, which is the Careers list too: there they showed as empty rows."""
    for m in await db.jobs.find({"id": {"$exists": False}}).to_list(100000):
        await db.run_marks.update_one({"_id": m["_id"]}, {"$set": {"at": m.get("at")}}, upsert=True)
        await db.jobs.delete_one({"_id": m["_id"]})


async def migrate():
    await move_marks()
    for name, step in STEPS:
        key = f"migration:{name}"
        if await db.run_marks.find_one({"_id": key}):
            continue
        try:
            await step()
            await db.run_marks.insert_one({"_id": key, "at": now_iso()})
        except Exception:  # the app still starts; the step is tried again next time
            log.exception("Migration step %s failed", name)
