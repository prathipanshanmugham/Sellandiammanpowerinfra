"""Generic record endpoints for every entity in the registry, plus files, approvals, search and exports."""
import csv
import io
import re
from datetime import date, datetime
from fastapi import APIRouter, Request, Depends, HTTPException, UploadFile, File, Form
from fastapi.responses import Response

import registry as REG
import engine as ENG
from catalog import OPTIONS, label_of
from core import (db, current_user, staff_user, can, get_settings, save_upload, sign_file, check_file_token, UPLOAD_DIR,
                  audit, now_iso, today_ist, ist, ist_day, new_id, rate_limit, verify_audit_chain, require)
from roles import HIDDEN_FIELD_TAGS, PORTAL_ROLES, MODULES, ROLES
from pdf import Letterhead, ind, plain, rs, when, words_inr

router = APIRouter()


# ------------------------------------------------------------------ meta
@router.get("/meta")
async def meta(user=Depends(current_user)):
    from roles import PERMS
    tags = HIDDEN_FIELD_TAGS.get(user["role"], [])
    perms = PERMS.get(user["role"], {})
    if user["role"] in PORTAL_ROLES:
        ents = {}
        for k, e in REG.E.items():
            if user["role"] in (e.get("portal") or {}):
                d = dict(e)
                d["fields"] = [ENG_strip(f, tags) for f in e["fields"] if f.get("hide") not in tags]
                d["perm"] = "r"
                ents[k] = d
    else:
        ents = REG.meta_for(user["role"], tags, perms)
    return {"entities": ents, "options": OPTIONS, "nav_order": REG.NAV_ORDER, "modules": MODULES,
            "roles": [{"value": k, "label": v} for k, v in ROLES.items()]}


def ENG_strip(f, tags):
    return REG._strip(f, tags)


# ------------------------------------------------------------------ records
@router.get("/e/{key}")
async def list_(key: str, request: Request, user=Depends(current_user)):
    params = dict(request.query_params)
    return await ENG.list_records(key, user, params)


@router.get("/e/{key}/{rid}")
async def get_(key: str, rid: str, user=Depends(current_user)):
    doc = await ENG.get_record(key, user, rid)
    e = ENG.ent(key)
    doc["_actions"] = ENG.available_actions(e, doc, user) if user["role"] not in PORTAL_ROLES else []
    if doc.get("approval_id"):
        ap = doc["_approval"] = await db.approvals.find_one({"id": doc["approval_id"]}, {"_id": 0})
        if ap and ap["status"] == "pending":  # the buttons are on the record too, not only in the inbox
            ap["can_decide"] = (await ENG.can_decide(user, ap))[0]
    return doc


@router.post("/e/{key}")
async def create_(key: str, body: dict, user=Depends(staff_user)):
    return await ENG.create_record(key, user, body)


@router.patch("/e/{key}/{rid}")
async def update_(key: str, rid: str, body: dict, user=Depends(staff_user)):
    return await ENG.update_record(key, user, rid, body)


@router.delete("/e/{key}/{rid}")
async def delete_(key: str, rid: str, reason: str = "", user=Depends(staff_user)):
    return await ENG.delete_record(key, user, rid, reason)


@router.post("/e/{key}/{rid}/action/{action}")
async def action_(key: str, rid: str, action: str, body: dict | None = None, user=Depends(staff_user)):
    out = await ENG.run_action(key, user, rid, action, body or {})
    out["_actions"] = ENG.available_actions(ENG.ent(key), out, user)
    return out


@router.get("/e/{key}/{rid}/children")
async def children_(key: str, rid: str, user=Depends(staff_user)):
    return await ENG.child_counts(key, user, rid)


@router.get("/e/{key}/{rid}/history")
async def history_(key: str, rid: str, user=Depends(staff_user)):
    return await ENG.history(key, user, rid)


@router.post("/e/{key}/bulk")
async def bulk_(key: str, body: dict, user=Depends(staff_user)):
    """Bulk change of one field (status for simple records, owner, etc.) or bulk delete."""
    ids = (body.get("ids") or [])[:500]
    done, errors = 0, []
    for rid in ids:
        try:
            if body.get("op") == "delete":
                await ENG.delete_record(key, user, rid, body.get("reason") or "")
            elif body.get("op") == "set":
                await ENG.update_record(key, user, rid, body.get("values") or {})
            done += 1
        except HTTPException as ex:
            errors.append({"id": rid, "error": ex.detail})
    return {"done": done, "errors": errors[:20]}


# ------------------------------------------------------------------ exports
def cell_text(e, f, v, refs):
    """What people read for a stored value. Numbers stay numbers and dates stay ISO (a time in Indian time), so the PDF, Excel
    and the screen can each show them their own way."""
    if v is None or v == "":
        return ""
    t = f["t"] if f else "text"
    if t in ("money", "number", "percent"):
        try:
            return int(float(v)) if float(v).is_integer() else float(v)
        except (TypeError, ValueError):
            return str(v)
    if t == "datetime":
        try:
            return ist(v).strftime("%Y-%m-%dT%H:%M")
        except ValueError:
            return str(v)
    if t in ("file", "files"):
        n = len(v) if isinstance(v, list) else 1
        return f"{n} file{'' if n == 1 else 's'}"
    if t in ("ref",):
        return (refs.get(f["ref"]) or {}).get(v, "")
    if t == "refs":
        return ", ".join((refs.get(f["ref"]) or {}).get(x, "") for x in v or [])
    if t == "select":
        o = ENG.opts_of(f)
        return next((x["label"] for x in o if x["value"] == v), v)
    if t == "multiselect":
        o = ENG.opts_of(f)
        return ", ".join(next((x["label"] for x in o if x["value"] == y), y) for y in v or [])
    if t == "bool":
        return "Yes" if v else "No"
    if t in ("lines", "json", "geo"):
        return f"{len(v)} line{'' if len(v) == 1 else 's'}" if isinstance(v, list) else ""
    return str(v)


def on_paper(f, v, unit=True):
    """A cell_text value as it is printed: money with paise, 5%, 8 hours."""
    if isinstance(v, str) or not f:
        return v
    if f["t"] == "money":
        return ind(v)
    if f["t"] == "percent":
        return f"{plain(v)}%"
    return f"{plain(v)} {f['unit']}" if unit and f.get("unit") else plain(v)


def csv_file(heads, rows):
    """CSV for Excel. A text that starts like a formula gets a quote in front, so nothing typed on the website can run in a sheet."""
    def safe(v):
        return f"'{v}" if isinstance(v, str) and re.match(r"[=@\t]|[+\-](?![\d .]*$)", v) else v
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(heads)
    w.writerows([[safe(v) for v in r] for r in rows])
    return buf.getvalue().encode("utf-8-sig")


@router.get("/e/{key}/export/{fmt}")
async def export_(key: str, fmt: str, request: Request, user=Depends(staff_user)):
    e = ENG.ent(key)
    if not can(user, e["module"], "e") and not can(user, "reports", "e"):
        raise HTTPException(403, "You don't have permission to export this")
    params = dict(request.query_params)
    params.update(size=ENG.MAX_ROWS, page=1)
    data = await ENG.list_records(key, user, params, cap=ENG.MAX_ROWS)
    fmap = {f["k"]: f for f in e["fields"]}
    cols = [c for c in (params.get("cols", "").split(",") if params.get("cols") else e["list"]) if c in fmap or c in ("code", "created_at", "status")]
    sf = ENG.status_field(e)
    heads = [("Code" if c == "code" else "Created" if c == "created_at" else "Status" if c == "status" else fmap[c]["l"]) for c in cols]
    rows = []
    for d in data["items"]:
        r = []
        for c in cols:
            if c == "status" and sf:
                st = next((s["label"] for s in e["status"]["states"] if s["value"] == d.get(sf)), d.get(sf))
                r.append(st or "")
            elif c == "created_at":
                r.append(ist_day(d.get("created_at")) or "")
            else:
                r.append(cell_text(e, fmap.get(c), d.get(c), data["refs"]))
        rows.append(r)
    await audit(user, "export", key, None, {"format": fmt, "rows": len(rows)})
    name = f"{key}-{today_ist().isoformat()}"
    if fmt == "csv":
        return Response(csv_file(heads, rows), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}.csv"'})
    kinds = [(fmap.get(c) or {}).get("t") for c in cols]
    if fmt == "xlsx":
        return Response(xlsx(heads, rows, e["plural"], [k == "money" for k in kinds]), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": f'attachment; filename="{name}.xlsx"'})
    if fmt == "pdf":
        s = await get_settings()
        doc = Letterhead(e["plural"], s, subtitle=f"{len(rows)} record{'' if len(rows) == 1 else 's'}, printed on {when(today_ist().isoformat())} by {user.get('name')}", landscape_mode=len(cols) > 6)
        rows = [[on_paper(fmap.get(c), v, unit=False) for c, v in zip(cols, r)] for r in rows]
        doc.fit(heads, rows)
        doc.table(heads, rows, align=["R" if k in ("money", "number", "percent") else "L" for k in kinds])
        return Response(doc.build(), media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{name}.pdf"'})
    raise HTTPException(404, "Unknown format")


def xlsx(heads, rows, title="Sheet", money=()):
    """An Excel file in which numbers are numbers and dates are dates, so they can be added up, sorted and filtered."""
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment
    wb = Workbook()
    ws = wb.active
    ws.title = re.sub(r"[^\w ]", "", title)[:30] or "Sheet"
    ws.append(heads)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="0E1726")
        c.alignment = Alignment(vertical="center")

    def typed(v):
        if isinstance(v, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?", v):
            try:
                return datetime.fromisoformat(v) if "T" in v else date.fromisoformat(v)
            except ValueError:
                return v
        return v
    for n, r in enumerate(rows, 2):
        for i, v in enumerate(map(typed, r), 1):
            c = ws.cell(n, i, None if v == "" else v)
            if isinstance(v, str) and v.startswith("="):
                c.data_type = "s"  # text typed by somebody, never a formula
            elif isinstance(v, datetime):
                c.number_format = "dd mmm yyyy hh:mm"
            elif isinstance(v, date):
                c.number_format = "dd mmm yyyy"
            elif isinstance(v, (int, float)) and i <= len(money) and money[i - 1]:
                c.number_format = "#,##0.00"
    for i, h in enumerate(heads, 1):
        width = max([len(str(h))] + [len(when(str(r[i - 1] or ""))) for r in rows[:200]]) + 2
        ws.column_dimensions[ws.cell(1, i).column_letter].width = min(48, width)
    ws.freeze_panes = "A2"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ------------------------------------------------------------------ record PDFs (invoice, PO, proposal, RA bill, test certificate...)
@router.get("/e/{key}/{rid}/pdf")
async def record_pdf(key: str, rid: str, user=Depends(current_user)):
    doc = await ENG.get_record(key, user, rid)
    s = await get_settings()
    pdf = await build_record_pdf(key, doc, s, user)
    await audit(user, "pdf", key, rid, {"code": doc.get("code")})
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{(doc.get("code") or key).replace("/", "-")}.pdf"'})


async def ref_name(coll, rid, field="name"):
    if not rid:
        return ""
    r = await db[coll].find_one({"id": rid}, {"_id": 0})
    if not r:
        return ""
    return r.get(field) or r.get("name") or r.get("title") or r.get("code") or ""


# papers that go to the client: our cost, margin and private notes are never printed on them, whoever prints
CLIENT_PAPERS = {"boqs", "proposals", "ra_bills", "variations", "projects", "pm_jobs", "tickets", "amc_contracts", "material_moves", "handovers", "inspections", "test_reports"}
# how the amounts of a paper add up, in the order people read them
SUMS = {
    "boqs": (("subtotal", "Subtotal"), ("discount", "Less discount"), ("taxable", "Without GST"), ("gst", "GST"), ("total", "Total")),
    "ra_bills": (("gross", "Work done in this bill"), ("retention", "Less retention"), ("advance_recovery", "Less advance recovered"), ("tds", "Less TDS"),
                 ("other_deductions", "Less other deductions"), ("gst", "GST"), ("net", "Net payable")),
    "sc_bills": (("gross", "Work done in this bill"), ("retention", "Less retention"), ("tds", "Less TDS"), ("advance_recovery", "Less advance recovered"),
                 ("material_recovery", "Less material given"), ("penalty", "Less penalty"), ("net", "Net payable")),
    "purchase_orders": (("subtotal", "Subtotal"), ("freight", "Freight"), ("gst", "GST"), ("total", "Total")),
}
NOT_PRINTED = {"purchase_orders": {"received_qty", "freight"}, "ra_bills": {"advance_recovery", "other_deductions"}, "sc_bills": {"advance_recovery", "material_recovery", "penalty"}}
TITLES = {"invoices": "Tax invoice", "purchase_orders": "Purchase order", "proposals": "Techno-commercial proposal", "ra_bills": "Running account bill",
          "test_reports": "Test certificate", "permits": "Permit to work", "work_orders": "Work order", "receipts": "Receipt", "boqs": "Estimate",
          "pm_jobs": "Maintenance report", "tickets": "Service report", "grns": "Goods receipt note", "material_moves": "Material movement",
          "variations": "Variation / extra items", "sc_bills": "Subcontractor bill", "rfqs": "Request for quotation", "dprs": "Daily progress report",
          "handovers": "Handover certificate", "vendor_payments": "Payment voucher", "credit_notes": "Credit note", "inspections": "Inspection report"}


async def build_record_pdf(key, doc, s, user):
    e = ENG.ent(key)
    refs = doc.get("_refs") or {}
    title = TITLES.get(key, e["label"])
    if key == "invoices" and doc.get("itype") == "proforma":
        title = "Proforma invoice"
    sf = ENG.status_field(e)
    watermark = None
    if sf and doc.get(sf) in ("draft", "pending_approval"):
        watermark = "DRAFT"
    if sf and doc.get(sf) in ("cancelled",):
        watermark = "CANCELLED"
    L = Letterhead(title, s, subtitle=doc.get("code") or await ENG.nice_title(e, doc), watermark=watermark)
    tags = [*HIDDEN_FIELD_TAGS.get(user["role"], []), *(["cost", "internal"] if key in CLIENT_PAPERS else [])]

    def unit(u):
        return label_of("units", u) if u else ""
    if key == "invoices":
        acc = await db.accounts.find_one({"id": doc.get("account_id")}, {"_id": 0}) or {}
        L.meta([("Invoice no.", doc.get("code")), ("Date", doc.get("date")), ("Bill to", acc.get("name")), ("Due date", doc.get("due_date")),
                ("Client GSTIN", acc.get("gstin")), ("Place of supply", doc.get("place_of_supply")), ("Address", acc.get("address")),
                ("Project", refs.get("projects", {}).get(doc.get("project_id"))), ("IRN", doc.get("irn")), ("E-way bill", doc.get("eway_bill"))])
        rows = [[n, ln.get("description"), ln.get("hsn"), ind(ln.get("qty"), 2), unit(ln.get("unit")), ind(ln.get("rate")), f"{ln.get('gst_rate')}%", ind(ln.get("amount"))]
                for n, ln in enumerate(doc.get("lines") or [], 1)]
        L.table(["#", "Description", "HSN/SAC", "Qty", "Unit", "Rate", "GST", "Amount"], rows, widths=[4, 40, 9, 8, 6, 11, 6, 13], align=list("LLLRLRRR"))
        tot = [("Taxable value", doc.get("subtotal"))]
        if doc.get("interstate"):
            tot.append(("IGST", doc.get("igst")))
        else:
            tot += [("CGST", doc.get("cgst")), ("SGST", doc.get("sgst"))]
        tot.append(("Total", doc.get("total")))
        less = [("Less retention", (doc.get("retention") or 0) - (doc.get("retention_released") or 0)), ("Less advance adjusted", doc.get("advance_adjusted")),
                ("Less TDS", doc.get("tds_expected")), ("Less other deductions", doc.get("other_deductions")), ("Less credit notes", doc.get("credited"))]
        less = [(lab, v) for lab, v in less if v]
        if less:
            tot += less + [("Amount to pay", doc.get("receivable"))]
        L.totals(tot, words_inr(doc.get("total")))
        if s.get("bank_details"):
            L.h("Bank details")
            L.p(s["bank_details"])
        L.signature("Received by (client)")
        return L.build()
    if key == "credit_notes":
        inv = await db.invoices.find_one({"id": doc.get("invoice_id")}, {"_id": 0}) or {}
        acc = await db.accounts.find_one({"id": doc.get("account_id") or inv.get("account_id")}, {"_id": 0}) or {}
        L.meta([("Credit note no.", doc.get("code")), ("Date", doc.get("date")), ("To", acc.get("name")), ("Client GSTIN", acc.get("gstin")), ("Address", acc.get("address")),
                ("Against invoice", f"{inv.get('code', '')} dated {inv.get('date', '')}"), ("Place of supply", inv.get("place_of_supply"))])
        L.h("Reason")
        L.p(doc.get("reason"))
        g = float(doc.get("gst") or 0)
        tot = [("Taxable value", round(float(doc.get("amount") or 0) - g, 2))]
        tot += [("IGST", g)] if doc.get("interstate") else [("CGST", round(g / 2, 2)), ("SGST", round(g - round(g / 2, 2), 2))]
        L.totals(tot + [("Total", doc.get("amount"))], words_inr(doc.get("amount")))
        L.signature("Received by (client)")
        return L.build()
    if key == "proposals":
        acc = await db.accounts.find_one({"id": doc.get("account_id")}, {"_id": 0}) or {}
        L.meta([("Proposal no.", doc.get("code")), ("Date", ist_day(doc.get("sent_at") or doc.get("created_at"))), ("To", acc.get("name")),
                ("Valid until", doc.get("valid_until")), ("Subject", doc.get("title"))])
        for k, h in (("cover_letter", None), ("scope", "Scope of work")):
            if doc.get(k):
                if h:
                    L.h(h)
                L.md(doc[k])
        if doc.get("boq_id"):
            b = await db.boqs.find_one({"id": doc["boq_id"]}, {"_id": 0}) or {}
            rows = [[n, ln.get("description"), ln.get("make") or "", ind(ln.get("qty"), 2), unit(ln.get("unit")), ind(ln.get("rate")), ind(ln.get("amount"))]
                    for n, ln in enumerate(doc.get("boq_lines") or b.get("lines") or [], 1)]
            L.h("Bill of quantities")
            L.table(["#", "Description", "Make", "Qty", "Unit", "Rate", "Amount"], rows, widths=[4, 44, 10, 8, 6, 12, 14], align=list("LLLRLRR"))
        tot = [("Subtotal", doc.get("subtotal"))]
        if doc.get("discount_pct"):
            tot.append((f"Discount {doc['discount_pct']:g}%", round(float(doc.get("subtotal") or 0) - float(doc.get("taxable") or 0), 2)))
        tot += [("GST", doc.get("gst")), ("Total", doc.get("total"))]
        L.totals(tot, words_inr(doc.get("total")))
        for k, h in (("exclusions", "Exclusions"), ("deviations", "Deviations"), ("payment_terms", "Payment terms"), ("compliance", "Compliance")):
            if doc.get(k):
                L.h(h)
                L.md(doc[k])
        terms = await db.templates.find_one({"kind": "terms", "name": {"$regex": doc.get("terms_set") or "standard", "$options": "i"}, "deleted": {"$ne": True}}, {"_id": 0})
        if terms:
            L.h("Terms & conditions")
            L.md(terms.get("body"))
        L.signature("Accepted by (client)")
        return L.build()
    if key == "test_reports":
        ins = await db.instruments.find_one({"id": doc.get("instrument_id")}, {"_id": 0}) or {}
        L.meta([("Certificate no.", doc.get("code")), ("Date of test", doc.get("date")), ("Test", label_of("test_types", doc.get("test_type"))),
                ("Equipment", doc.get("equipment")), ("Project", refs.get("projects", {}).get(doc.get("project_id"))),
                ("Instrument", ", ".join(x for x in (ins.get("name"), f"S/N {ins['serial_no']}" if ins.get("serial_no") else "", f"calibrated until {ins['calibration_due']}" if ins.get("calibration_due") else "") if x)),
                ("Result", (doc.get("result") or "").upper()), ("Witnessed by", doc.get("witnessed_by"))])
        rows = [[ln.get("point"), ln.get("value"), ln.get("unit"), ln.get("limit"), (ln.get("result") or "").upper()] for ln in doc.get("readings") or []]
        L.table(["Point / phase", "Measured", "Unit", "Acceptance limit", "Result"], rows, widths=[30, 18, 10, 26, 12])
        L.p(doc.get("remarks"))
        L.signature("Tested by: " + (refs.get("users", {}).get(doc.get("tested_by")) or ""), "Witness")
        return L.build()
    if key == "permits":
        L.meta([("Permit no.", doc.get("code")), ("Type", label_of("permit_types", doc.get("ptype"))), ("Project", refs.get("projects", {}).get(doc.get("project_id"))),
                ("Location", doc.get("location")), ("Equipment / circuit", doc.get("equipment")), ("Valid from", doc.get("valid_from")), ("Valid to", doc.get("valid_to")),
                ("Authorised person", refs.get("users", {}).get(doc.get("authorised_person_id"))), ("Status", ENG.state_label("permits", doc.get("status")))])
        L.h("Work")
        L.p(doc.get("description"))
        L.h("Precautions")
        L.table(["Check", "Done"], [[ln.get("check"), "Yes" if ln.get("done") else "No"] for ln in doc.get("precautions") or []], widths=[80, 20])
        if doc.get("isolations"):
            L.h("Isolation points (LOTO)")
            L.table(["Point", "Lock no.", "Tag no.", "Locked by"], [[x.get("point"), x.get("lock_no"), x.get("tag_no"), x.get("locked_by")] for x in doc["isolations"]])
        if doc.get("closure_note"):
            L.h("Closure")
            L.p(doc["closure_note"])
        L.signature("Permit receiver", "Permit issuer")
        return L.build()
    # generic: header fields + every lines table + money totals
    pairs, skip = [], NOT_PRINTED.get(key, set())
    for f in e["fields"]:
        if f["t"] in ("lines", "markdown", "files", "file", "json", "geo", "textarea") or f.get("hide") in tags or f["k"] in skip:
            continue
        v = doc.get(f["k"])
        if v in (None, "", [], False):
            continue
        if f["t"] == "money" and f.get("calc"):
            continue
        txt = rs(v) if f["t"] == "money" else on_paper(f, cell_text(e, f, v, refs))
        if f["k"] == "doc_entity":
            txt = REG.E[v]["label"] if v in REG.E else v
        if f["k"] == "month":
            pairs.append(("Month", ENG.month_words(v)))
        elif txt not in (None, "") and f["k"] != "doc_id":
            pairs.append((f["l"], txt))
        if f["k"] == "vendor_id" and key in ("purchase_orders", "work_orders"):  # an order names the vendor in full, and where to deliver
            x = await db.vendors.find_one({"id": v}, {"_id": 0}) or {}
            pairs += [("Vendor GSTIN", x.get("gstin")), ("Address", x.get("address") or x.get("town")), ("Phone", x.get("phone"))]
        if f["k"] == "store_id" and key == "purchase_orders":
            x = await db.stores.find_one({"id": v}, {"_id": 0}) or {}
            pairs.append(("Delivery address", x.get("address") or x.get("location")))
    pairs = [(a, b) for a, b in pairs if b not in (None, "")]
    if sf:
        pairs.insert(0, ("Status", ENG.state_label(key, doc.get(sf))))
    tables = []
    for f in e["fields"]:
        if f["t"] != "lines" or not doc.get(f["k"]) or f.get("hide") in tags:
            continue
        sub = [x for x in f["fields"] if x.get("hide") not in tags and x["t"] not in ("files", "file") and x["k"] not in skip]
        if all(ln.get("description") for ln in doc[f["k"]]):  # the description already says which item it is
            sub = [x for x in sub if x["k"] != "item_id"]
        sub = [x for x in sub if any(ln.get(x["k"]) not in (None, "", []) for ln in doc[f["k"]])] or sub  # a column nobody filled in is left out
        rows = [[on_paper(x, cell_text(e, x, ln.get(x["k"]), refs), unit=False) for x in sub] for ln in doc[f["k"]]]
        tables.append((f["l"], [x["l"] for x in sub], rows, ["R" if x["t"] in ("money", "number", "percent") else "L" for x in sub]))
        L.fit(*tables[-1][1:3])
    L.meta(pairs[:24])
    for f in e["fields"]:
        if f["t"] in ("textarea", "markdown") and doc.get(f["k"]) and f.get("hide") not in tags:
            L.h(f["l"])
            L.md(doc[f["k"]])
    for title, heads, rows, align in tables:
        L.h(title)
        L.table(heads, rows, align=align)
    if key in SUMS:
        shown = [(lab, float(doc.get(k) or 0)) for k, lab in SUMS[key]]
        shown = [(lab, v) for lab, v in shown if v]
        if key == "boqs" and not doc.get("discount"):
            shown = [x for x in shown if x[0] != "Without GST"]
        if shown:
            L.totals(shown, words_inr(shown[-1][1]))
    else:
        money_calc = [(f["l"], doc.get(f["k"])) for f in e["fields"] if f["t"] == "money" and f.get("calc") and f.get("hide") not in tags and doc.get(f["k"]) not in (None, 0)]
        if money_calc:
            L.totals(money_calc[-6:])
    L.signature()
    return L.build()


# ------------------------------------------------------------------ files
@router.post("/files")
async def upload(file: UploadFile = File(...), public: bool = Form(False), user=Depends(staff_user)):
    rec = await save_upload(file, public=public)
    return {"id": rec["id"], "name": rec["original_name"], "type": rec["content_type"], "size": rec["size"],
            "url": f"/api/public/media/{rec['id']}" if public else None}


@router.post("/portal/files")
async def portal_upload(request: Request, file: UploadFile = File(...), user=Depends(current_user)):
    rate_limit(request, "pupload", 30, 600)
    rec = await save_upload(file, max_bytes=15 * 1024 * 1024)
    return {"id": rec["id"], "name": rec["original_name"], "type": rec["content_type"], "size": rec["size"]}


@router.get("/files/{fid}/link")
async def file_link(fid: str, user=Depends(current_user)):
    f = await db.files.find_one({"id": fid}, {"_id": 0})
    if not f:
        raise HTTPException(404, "File not found")
    return {"url": f"/api/files/get/{sign_file(fid)}"}


@router.get("/files/get/{token}")
async def file_get(token: str):
    fid = check_file_token(token)
    f = await db.files.find_one({"id": fid}, {"_id": 0})
    p = UPLOAD_DIR / fid
    if not f or not p.exists():
        raise HTTPException(404, "File not found")
    return Response(p.read_bytes(), media_type=f["content_type"],
                    headers={"Content-Disposition": f'inline; filename="{f["original_name"]}"', "Cache-Control": "private, max-age=600"})


@router.get("/public/media/{fid}")
async def media(fid: str):
    f = await db.files.find_one({"id": fid, "public": True}, {"_id": 0})
    p = UPLOAD_DIR / fid
    if not f or not p.exists():
        raise HTTPException(404, "Not found")
    return Response(p.read_bytes(), media_type=f["content_type"], headers={"Cache-Control": "public, max-age=31536000, immutable"})


# ------------------------------------------------------------------ approvals inbox
@router.get("/approvals/inbox")
async def approvals_inbox(user=Depends(staff_user), status: str = "pending"):
    rows = await db.approvals.find({"status": status} if status != "all" else {}, {"_id": 0}).sort("created_at", -1).to_list(500)
    mine, others = [], []
    for r in rows:
        ok, why = await ENG.can_decide(user, r)
        r["can_decide"] = ok
        r["why_not"] = why
        r["entity_label"] = REG.E.get(r["doc_entity"], {}).get("label")
        (mine if ok else others).append(r)
    asked = [r for r in rows if r.get("requested_by") == user["id"]]
    names = {u["id"]: u["name"] for u in await db.users.find({"id": {"$in": list({r["requested_by"] for r in rows})}}, {"_id": 0, "id": 1, "name": 1}).to_list(500)}
    for r in rows:
        r["requested_by_name"] = names.get(r["requested_by"])
    # the name and what is asked, read from the records themselves so they are never out of date
    for key in {r["doc_entity"] for r in rows if r["doc_entity"] in REG.E}:
        e, some = REG.E[key], [r for r in rows if r["doc_entity"] == key]
        docs = {d["id"]: d for d in await db[key].find({"id": {"$in": [r["doc_id"] for r in some]}}, {"_id": 0}).to_list(500)}
        said = await ENG.about(e, list(docs.values()), user)
        for r in some:
            d = docs.get(r["doc_id"])
            if d:
                r["name"], r["about"], r["code"] = await ENG.nice_title(e, d), said.get(d["id"]), d.get("code")
    return {"to_decide": mine, "my_requests": asked, "count": len(mine)}


@router.post("/approvals/{aid}/decide")
async def approvals_decide(aid: str, body: dict, user=Depends(staff_user)):
    return await ENG.decide(user, aid, body.get("decision"), body.get("reason") or "")


# ------------------------------------------------------------------ global search (Ctrl+K)
SEARCHABLE = ["leads", "accounts", "contacts", "projects", "proposals", "boqs", "tenders", "purchase_orders", "invoices", "vendors", "items",
              "tickets", "installed_assets", "employees", "documents", "liaisons", "drawings", "cable_drums", "serial_items", "workers"]


@router.get("/search")
async def search(q: str, user=Depends(staff_user)):
    q = (q or "").strip()
    if len(q) < 2:
        return []
    out = []
    for key in SEARCHABLE:
        e = REG.E[key]
        if not can(user, e["module"], "r"):
            continue
        try:
            res = await ENG.list_records(key, user, {"q": q, "size": "5"})
        except HTTPException:
            continue
        for d in res["items"]:
            out.append({"entity": key, "entity_label": e["label"], "id": d["id"], "title": ENG.title_of(e, d), "code": d.get("code"),
                        "icon": e.get("icon")})
    return out[:40]


# ------------------------------------------------------------------ saved views
@router.get("/views/{key}")
async def views(key: str, user=Depends(staff_user)):
    return await db.saved_views.find({"entity": key, "$or": [{"user_id": user["id"]}, {"shared": True}]}, {"_id": 0}).to_list(50)


@router.post("/views/{key}")
async def save_view(key: str, body: dict, user=Depends(staff_user)):
    doc = {"id": new_id(), "entity": key, "user_id": user["id"], "name": str(body.get("name") or "View")[:40],
           "params": {k: str(v)[:100] for k, v in (body.get("params") or {}).items()}, "cols": (body.get("cols") or [])[:20],
           "shared": bool(body.get("shared")), "created_at": now_iso()}
    await db.saved_views.insert_one(dict(doc))
    return doc


@router.delete("/views/{key}/{vid}")
async def delete_view(key: str, vid: str, user=Depends(staff_user)):
    await db.saved_views.delete_one({"id": vid, "user_id": user["id"]})
    return {"ok": True}


# ------------------------------------------------------------------ activity log
@router.get("/audit")
async def audit_log(user=Depends(require("audit", "r")), entity: str = "", q: str = "", page: int = 1):
    f = {}
    if entity:
        f["entity"] = entity
    if q:
        rx = {"$regex": re.escape(q[:40]), "$options": "i"}
        f["$or"] = [{"user_name": rx}, {"action": rx}, {"details.code": rx}]
    total = await db.audit_logs.count_documents(f)
    rows = await db.audit_logs.find(f, {"_id": 0}).sort("seq", -1).skip((page - 1) * 100).limit(100).to_list(100)
    return {"items": rows, "total": total}


@router.get("/audit/verify")
async def audit_verify(user=Depends(require("audit", "r"))):
    return await verify_audit_chain()
