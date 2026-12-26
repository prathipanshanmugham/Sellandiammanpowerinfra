"""One picker for every "choose a record" box in the forms.

GET /api/lookup/{ref}?q=&for=purchase_orders&account_id=...  ->  [{id, title, sub, fill}]

  * title / sub: what the person reads (name first, then the few details that tell two similar records apart)
  * fill: values to put in the empty boxes of the form once it is chosen (the vendor of a purchase order, the unit and rate of
    an item, the lines still to be received...); asked for with ?id=. The form uses only the boxes it has, and never overwrites
    what was typed.

A person may pick from a list if they can open it, or if they write any record that points to it (a store keeper picks items
although the item master belongs to estimation)."""
import math
import re
from datetime import date
from fastapi import APIRouter, Depends, HTTPException, Request

import engine as ENG
import registry as REG
from catalog import label_of
from core import db, staff_user, branch_filter
from hooks import num, ra_invoice_values
from pdf import ind
from roles import PORTAL_ROLES, ROLES
import statutory as ST

router = APIRouter()
SIZE = 30

# what to show under the title
SUB = {
    "accounts": ["town", "phone"], "contacts": ["designation", "phone"], "leads": ["company", "town", "phone"], "projects": ["code", "town"], "vendors": ["vtype", "town"],
    "items": ["code", "make", "unit"], "employees": ["code", "designation"], "workers": ["trade", "contractor_id"], "purchase_orders": ["vendor_id", "date", "total"],
    "purchase_requests": ["project_id", "required_by"], "rfqs": ["project_id", "due_on"], "work_orders": ["vendor_id", "project_id", "total"], "invoices": ["account_id", "date", "balance"],
    "vendor_bills": ["vendor_id", "bill_date", "balance"], "sc_bills": ["vendor_id", "period_to", "balance"], "ra_bills": ["project_id", "period_to", "gross"], "grns": ["vendor_id", "date"],
    "boqs": ["code", "account_id", "total"], "proposals": ["code", "account_id", "total"], "tenders": ["code", "authority", "due_on"], "installed_assets": ["code", "account_id", "serial_no"],
    "amc_contracts": ["code", "account_id", "end"], "tickets": ["code", "account_id"], "instruments": ["serial_no", "calibration_due"], "cable_drums": ["item_id", "remaining_length", "store_id"],
    "bank_accounts": ["bank", "account_last4"], "stores": ["stype"], "vehicles": ["vtype", "driver_name"], "milestones": ["project_id", "planned_end"], "liaisons": ["code", "authority", "application_no"],
    "campaigns": ["channel"], "partners": ["phone", "town"], "jobs": ["location"],
}
# records that no longer make sense to choose
OPEN_ONLY = {
    "employees": {"status": {"$ne": "left"}}, "vehicles": {"status": {"$ne": "sold"}}, "instruments": {"status": {"$ne": "damaged"}}, "leads": {"stage": {"$nin": ["lost"]}},
    "projects": {"status": {"$nin": ["cancelled"]}}, "cable_drums": {"remaining_length": {"$gt": 0}},
}
# ...and what fits when the choice is made for a certain record type
FOR = {
    ("grns", "purchase_orders"): {"status": {"$in": ["sent", "partly_received", "approved"]}},
    ("vendor_bills", "purchase_orders"): {"status": {"$in": ["sent", "partly_received", "received", "closed"]}},
    ("purchase_orders", "purchase_requests"): {"status": {"$in": ["approved", "ordered"]}},
    ("rfqs", "purchase_requests"): {"status": {"$in": ["approved", "ordered"]}},
    ("vendor_quotes", "rfqs"): {"status": {"$in": ["sent", "compared"]}},
    ("receipts", "invoices"): {"status": {"$in": ["issued", "part_paid"]}, "itype": {"$ne": "proforma"}},
    ("credit_notes", "invoices"): {"status": {"$in": ["issued", "part_paid", "paid"]}, "itype": {"$ne": "proforma"}},
    ("invoices", "ra_bills"): {"status": {"$in": ["approved", "submitted", "certified"]}},
    ("invoices", "amc_contracts"): {"status": "active"},
    ("pm_jobs", "amc_contracts"): {"status": "active"},
    ("vendor_payments", "vendor_bills"): {"status": {"$in": ["verified", "part_paid"]}},
    ("vendor_payments", "sc_bills"): {"status": "approved"},
    ("sc_bills", "work_orders"): {"status": {"$in": ["approved", "active", "completed"]}},
    ("work_orders", "vendors"): {"vtype": {"$in": ["subcontractor", "labour_contractor", "service", None]}},
    ("projects", "proposals"): {"status": {"$in": ["accepted", "sent"]}},
    ("bank_guarantees", "tenders"): {"status": {"$nin": ["cancelled"]}},
    # labour and hire rates sit in the same item list, but a store can't stock them
    **{(k, "items"): {"category": {"$in": ["material", None]}} for k in ("purchase_requests", "purchase_orders", "rfqs", "vendor_quotes", "rate_contracts", "grns", "material_moves", "cable_drums", "serial_items", "dprs", "pm_jobs", "tickets")},
}
# a choice already made on the form narrows the next one (this client's invoices, this vendor's bills, this project's milestones)
NARROW = ("account_id", "vendor_id", "project_id")
BUYING = ("purchase_orders", "rfqs", "vendor_quotes", "purchase_requests", "grns", "vendor_bills", "rate_contracts", "rate_analyses", "material_moves")


def refs_of(e):
    for f in e["fields"]:
        if f["t"] in ("ref", "refs") and not f.get("ro"):
            yield f["ref"]
        for x in f.get("fields") or []:
            if x["t"] in ("ref", "refs"):
                yield x["ref"]


def may_pick(user, ref):
    if ref in ("users", "branches"):
        return True
    if ENG.may(user, REG.E[ref], "r"):
        return True
    return any(ENG.may(user, e, "w") and ref in refs_of(e) for e in REG.E.values())


@router.get("/lookup/{ref}")
async def lookup(ref: str, request: Request, user=Depends(staff_user), q: str = "", id: str = ""):
    if ref not in REG.E and ref != "users":
        raise HTTPException(404, "Unknown list")
    if user["role"] in PORTAL_ROLES or not may_pick(user, ref):
        raise HTTPException(403, "You can't choose from this list")
    q = (q or "").strip()[:60]
    if ref == "users":
        f = {"active": True, "role": {"$nin": list(PORTAL_ROLES)}, **({"id": id} if id else {}), **({"name": {"$regex": re.escape(q), "$options": "i"}} if q else {})}
        rows = await db.users.find(f, {"_id": 0, "id": 1, "name": 1, "role": 1}).sort("name", 1).to_list(SIZE)
        return [{"id": r["id"], "title": r["name"], "sub": ROLES.get(r["role"], "")} for r in rows]
    e = REG.E[ref]
    target = request.query_params.get("for") or ""
    fields = {f["k"]: f for f in e["fields"]}
    # a list the person can open keeps its own limits; one they only pick from is limited by branch
    parts = [await ENG.scope_filter(e, user) if ENG.may(user, e, "r") else {"deleted": {"$ne": True}, **(branch_filter(user) if e.get("branch") else {})}]
    if id:
        parts.append({"id": id})
    else:
        if "active" in fields:
            parts.append({"active": {"$ne": False}})
        parts += [x for x in (OPEN_ONLY.get(ref), FOR.get((target, ref))) if x]
        for k in NARROW:
            v = request.query_params.get(k)
            if v and k in fields:  # the main store and drums that belong to no project yet can go to any project
                parts.append({k: {"$in": [v, None, ""]} if k == "project_id" else v})
        if q:
            rx = {"$regex": re.escape(q), "$options": "i"}
            keys = list(dict.fromkeys((e.get("search") or []) + [e.get("title") or "name"] + (["code"] if e.get("number") else [])))
            ors = [{k: rx} for k in keys if (fields.get(k) or {"t": "text"})["t"] not in ("ref", "refs")]
            for k in [k for k, f in fields.items() if f["t"] == "ref" and k in NARROW]:  # "Annai" finds the orders of Annai Cables
                ids = [r["id"] for r in await db[fields[k]["ref"]].find({"name": rx, "deleted": {"$ne": True}}, {"_id": 0, "id": 1}).to_list(50)]
                if ids:
                    ors.append({k: {"$in": ids}})
            parts.append({"$or": ors})
    by_name = (e.get("title") or "name") in ("name", "title") and ref not in ("leads",)
    sort = [("name" if "name" in fields else e.get("title") or "created_at", 1)] if by_name else [("created_at", -1)]
    rows = await db[ref].find({"$and": parts}, {"_id": 0}).sort(sort).to_list(SIZE)
    refs = await ENG.ref_titles(e, rows)
    out = []
    for r in rows:
        x = {"id": r["id"], "title": str((refs.get(fields[e["title"]]["ref"]) or {}).get(r.get(e["title"])) if (fields.get(e.get("title")) or {}).get("t") == "ref" else ENG.title_of(e, r)), "sub": subtitle(e, fields, r, refs)}
        # in the list only what costs nothing to work out; the form asks again with the chosen id for the rest
        f = await fill_for(ref, r, target, user) if id or (ref == "items" and target not in BUYING) else None
        if f:
            if target in REG.E and ref != "items":  # names of the records it fills in, so the form can show them
                names = await ENG.ref_titles(REG.E[target], [f])
                f["_refs"] = {k: v for k, v in names.items() if v}
            x["fill"] = f
        out.append(x)
    return out


def subtitle(e, fields, r, refs):
    bits = []
    for k in SUB.get(e["key"], ["code"]):
        f, v = fields.get(k), r.get(k)
        if v in (None, "", []):
            continue
        if not f:
            bits.append(str(v))
        elif f["t"] == "ref":
            bits.append((refs.get(f["ref"]) or {}).get(v) or "")
        elif f["t"] == "money":
            bits.append(f"₹{ind(v, 0)}" + (" left" if k == "balance" else ""))
        elif f["t"] == "select":
            bits.append(next((o["label"] for o in ENG.opts_of(f) if o["value"] == v), str(v)))
        elif f["t"] == "number":
            bits.append(f"{num(v):g} {f.get('unit') or ''}".strip() + (" left" if k == "remaining_length" else ""))
        else:
            bits.append(str(v)[:40])
    return ", ".join(b for b in bits if b)


# ------------------------------------------------------------------ what to fill in
async def last_rate(item):
    """The price of the last purchase order for an item, else its cost in the item list."""
    po = await db.purchase_orders.find_one({"lines.item_id": item["id"], "status": {"$in": ["approved", "sent", "partly_received", "received", "closed"]}, "deleted": {"$ne": True}}, {"_id": 0, "lines": 1}, sort=[("date", -1)])
    if po:
        return next(ln.get("rate") for ln in po["lines"] if ln.get("item_id") == item["id"])
    return item.get("cost_rate")


async def item_fill(it, target, user):
    f = {"description": ", ".join(x for x in (it.get("name"), it.get("spec")) if x), "unit": it.get("unit"), "make": it.get("make"), "hsn": it.get("hsn"), "gst_rate": it.get("gst_rate"), "rate": it.get("std_rate")}
    hidden = "cost" in ENG.hidden_tags(user)
    if target in BUYING:
        f["rate"] = None if hidden else await last_rate(it)
        f["description"] = it.get("name")
    if not hidden:
        f["cost"] = it.get("cost_rate")
    return f


async def billed_on_po(po):
    """Quantity of a purchase order that vendor bills have covered already, by description."""
    done = {}
    for b in await db.vendor_bills.find({"po_id": po["id"], "deleted": {"$ne": True}}, {"_id": 0, "lines": 1}).to_list(500):
        for ln in b.get("lines") or []:
            k = (ln.get("description") or "").strip().lower()
            done[k] = done.get(k, 0) + num(ln.get("qty"))
    return done


async def ra_items(p):
    """The items of the next running bill: those of the last one, or of the estimate the project was won with. Only this bill's
    quantity is left to type; what was billed before is worked out when it is saved."""
    alive = {"deleted": {"$ne": True}}
    last = await db.ra_bills.find_one({"project_id": p["id"], "status": {"$ne": "rejected"}, **alive}, {"_id": 0, "lines": 1}, sort=[("bill_no", -1)])
    if last and last.get("lines"):
        return [{k: ln.get(k) for k in ("description", "unit", "rate")} for ln in last["lines"]]
    offer = await db.proposals.find_one({"id": p.get("proposal_id"), **alive}, {"_id": 0, "boq_id": 1}) if p.get("proposal_id") else None
    b = await db.boqs.find_one({"$or": [{"id": (offer or {}).get("boq_id") or "-"}, {"project_id": p["id"], "status": "approved"}], **alive}, {"_id": 0, "lines": 1, "discount_pct": 1})
    off = 1 - num((b or {}).get("discount_pct")) / 100
    return [{"description": ln.get("description"), "unit": ln.get("unit"), "rate": round(num(ln.get("rate")) * off, 2)} for ln in (b or {}).get("lines") or []]


async def on_the_way(kind, bill):
    """Payments already asked for on a bill but not paid yet."""
    rows = await db.vendor_payments.find({kind: bill["id"], "status": {"$in": ["draft", "pending_approval", "approved"]}, "deleted": {"$ne": True}}, {"_id": 0, "amount": 1}).to_list(100)
    return sum(num(r.get("amount")) for r in rows)


async def fill_for(ref, r, target, user):
    pick = lambda *ks: {k: r.get(k) for k in ks if r.get(k) not in (None, "")}  # noqa: E731
    if ref == "items":
        return await item_fill(r, target, user)
    if ref == "projects":
        return pick("account_id") | ({"retention_pct": r.get("retention_pct"), "lines": await ra_items(r)} if target == "ra_bills" else {})
    if ref == "vendors" and target == "work_orders":
        pan = r.get("pan") or str(r.get("gstin") or "")[2:12]
        return {"tds_pct": ST.tds_contractor_pct(pan) if pan else 2}
    if ref == "purchase_requests":
        lines = []
        for ln in r.get("lines") or []:
            it = await db.items.find_one({"id": ln.get("item_id")}, {"_id": 0}) if ln.get("item_id") else None
            x = {k: ln.get(k) for k in ("item_id", "description", "qty", "unit")}
            x["description"] = x.get("description") or (it or {}).get("name")
            if it and target == "purchase_orders":
                x |= {"rate": None if "cost" in ENG.hidden_tags(user) else await last_rate(it), "gst_rate": it.get("gst_rate"), "make": it.get("make")}
            lines.append(x)
        return pick("project_id", "store_id") | {"delivery_by": r.get("required_by"), "lines": lines}
    if ref == "rfqs":
        return {"lines": [{k: ln.get(k) for k in ("item_id", "description", "qty", "unit")} for ln in r.get("lines") or []]} if target == "vendor_quotes" else pick("project_id", "pr_id")
    if ref == "purchase_orders":
        f = pick("vendor_id", "project_id", "store_id")
        if target == "grns":
            f["lines"] = []
            for ln in r.get("lines") or []:
                left = round(num(ln.get("qty")) - num(ln.get("received_qty")), 3)
                if ln.get("item_id") and left > 0:
                    f["lines"].append({"item_id": ln["item_id"], "ordered_qty": left, "received_qty": left, "accepted_qty": left, **({} if "cost" in ENG.hidden_tags(user) else {"rate": ln.get("rate")})})
        if target == "vendor_bills":
            done, f["lines"] = await billed_on_po(r), []
            for ln in r.get("lines") or []:
                k = (ln.get("description") or "").strip().lower()
                left = round(num(ln.get("received_qty")) - done.get(k, 0), 3)
                if left > 0:
                    f["lines"].append({"description": ln.get("description"), "qty": left, "rate": ln.get("rate"), "gst_rate": ln.get("gst_rate")})
        return f
    if ref == "work_orders":
        done = {}
        for b in await db.sc_bills.find({"work_order_id": r["id"], "status": {"$ne": "rejected"}, "deleted": {"$ne": True}}, {"_id": 0, "lines": 1}).to_list(200):
            for ln in b.get("lines") or []:
                k = (ln.get("description") or "").strip().lower()
                done[k] = done.get(k, 0) + num(ln.get("this_qty"))
        return pick("vendor_id", "project_id", "retention_pct", "tds_pct") | {
            "lines": [{"description": ln.get("description"), "unit": ln.get("unit"), "prev_qty": done.get((ln.get("description") or "").strip().lower(), 0), "rate": ln.get("rate")} for ln in r.get("lines") or []]}
    if ref in ("vendor_bills", "sc_bills") and target == "vendor_payments":
        left = num(r.get("payable") if ref == "vendor_bills" else r.get("net")) - num(r.get("paid")) - await on_the_way("vendor_bill_id" if ref == "vendor_bills" else "sc_bill_id", r)
        return pick("vendor_id") | {"amount": round(max(left, 0), 2)}
    if ref == "ra_bills" and target == "invoices":
        return await ra_invoice_values(r)
    if ref == "amc_contracts":
        f = pick("account_id")
        if target == "pm_jobs":
            return f | pick("asset_ids")
        if target == "invoices":
            months = max(1, round((date.fromisoformat(r["end"]) - date.fromisoformat(r["start"])).days / 30.4375))
            bills = math.ceil(months / {"yearly": 12, "half_yearly": 6, "quarterly": 3, "monthly": 1}.get(r.get("billing"), 12))
            return f | {"itype": "amc", "lines": [{"description": f"{r.get('title')} ({r.get('start')} to {r.get('end')})", "hsn": "9987", "qty": 1, "unit": "ls", "rate": round(num(r.get("price")) / bills, 2), "gst_rate": "18"}]}
        return f
    if ref == "invoices" and target == "receipts":
        return {"amount": r.get("balance")}
    if ref == "installed_assets":
        return pick("account_id", "project_id") | ({"equipment": " ".join(x for x in (label_of("asset_kinds", r.get("kind")), r.get("make"), r.get("rating")) if x)} if target == "test_reports" else {})
    if ref == "boqs":
        return pick("account_id", "lead_id", "title")
    if ref == "proposals" and target == "projects":
        return pick("account_id", "contact_id", "lead_id") | {"name": r.get("title"), "contract_value": r.get("taxable")}
    if ref == "leads":
        return pick("account_id") | {"title": r.get("company") or r.get("name"), "address": r.get("town")}
    if ref == "tenders" and target == "bank_guarantees":
        return {"beneficiary": r.get("authority"), "amount": r.get("emd_amount")}
    if ref == "tenders" and target == "boqs":
        return pick("title")
    if ref == "tickets":
        return pick("account_id", "asset_id", "project_id")
    return None
