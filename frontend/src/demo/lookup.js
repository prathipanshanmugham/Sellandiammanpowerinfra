// The preview's version of backend/lookup.py: the choices for every "choose a record" box, and what a choice fills in.
import { coll, ent, listRecords, me, refs, roleMeta, titleOf } from "./store";

const SUB = {
  accounts: ["town", "phone"], contacts: ["designation", "phone"], leads: ["company", "town", "phone"], projects: ["code", "town"], vendors: ["vtype", "town"], items: ["code", "make", "unit"], employees: ["code", "designation"],
  purchase_orders: ["vendor_id", "date", "total"], purchase_requests: ["project_id", "required_by"], work_orders: ["vendor_id", "project_id"], invoices: ["account_id", "date", "balance"], vendor_bills: ["vendor_id", "bill_date", "balance"],
  sc_bills: ["vendor_id", "period_to"], ra_bills: ["project_id", "period_to", "gross"], boqs: ["code", "account_id", "total"], proposals: ["code", "account_id", "total"], installed_assets: ["code", "account_id", "serial_no"], bank_accounts: ["bank", "account_last4"],
};
const FOR = {
  "grns:purchase_orders": ["sent", "partly_received", "approved"], "vendor_bills:purchase_orders": ["sent", "partly_received", "received", "closed"], "purchase_orders:purchase_requests": ["approved", "ordered"], "rfqs:purchase_requests": ["approved", "ordered"],
  "receipts:invoices": ["issued", "part_paid"], "credit_notes:invoices": ["issued", "part_paid", "paid"], "invoices:ra_bills": ["approved", "submitted", "certified"], "invoices:amc_contracts": ["active"], "vendor_payments:vendor_bills": ["verified", "part_paid"],
  "vendor_payments:sc_bills": ["approved"], "sc_bills:work_orders": ["approved", "active", "completed"], "projects:proposals": ["accepted", "sent"],
};
const GOODS = ["purchase_requests", "purchase_orders", "rfqs", "vendor_quotes", "rate_contracts", "grns", "material_moves", "cable_drums", "serial_items", "dprs", "pm_jobs", "tickets"];
const BUYING = ["purchase_orders", "rfqs", "vendor_quotes", "purchase_requests", "grns", "vendor_bills", "rate_contracts", "rate_analyses", "material_moves"];
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(v * 100) / 100;
const byId = (k, id) => coll(k).find((x) => x.id === id);
const pick = (r, ...ks) => Object.fromEntries(ks.filter((k) => r[k] !== null && r[k] !== undefined && r[k] !== "").map((k) => [k, r[k]]));
const key = (ln) => String(ln.description || "").trim().toLowerCase();
const hidesCost = () => !(roleMeta().entities.items?.fields || []).some((f) => f.k === "cost_rate");

function lastRate(it) {
  const po = coll("purchase_orders").filter((p) => !p.deleted && ["approved", "sent", "partly_received", "received", "closed"].includes(p.status) && (p.lines || []).some((l) => l.item_id === it.id)).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
  return po ? po.lines.find((l) => l.item_id === it.id).rate : it.cost_rate;
}
function itemFill(it, target) {
  const buy = BUYING.includes(target);
  return { description: buy ? it.name : [it.name, it.spec].filter(Boolean).join(", "), unit: it.unit, make: it.make, hsn: it.hsn, gst_rate: it.gst_rate, rate: buy ? (hidesCost() ? null : lastRate(it)) : it.std_rate, ...(hidesCost() ? {} : { cost: it.cost_rate }) };
}
function sums(rows, k) { const o = {}; for (const b of rows) for (const ln of b.lines || []) o[key(ln)] = (o[key(ln)] || 0) + n(ln[k]); return o; }

function fillFor(ref, r, target) {
  if (ref === "items") return itemFill(r, target);
  if (ref === "projects") {
    if (target !== "ra_bills") return pick(r, "account_id");
    const last = coll("ra_bills").filter((b) => b.project_id === r.id && !b.deleted && b.status !== "rejected").sort((a, b) => n(b.bill_no) - n(a.bill_no))[0];
    return { ...pick(r, "account_id", "retention_pct"), lines: (last?.lines || []).map((l) => pick(l, "description", "unit", "rate")) };
  }
  if (ref === "purchase_requests") {
    return { ...pick(r, "project_id", "store_id"), delivery_by: r.required_by, lines: (r.lines || []).map((l) => { const it = byId("items", l.item_id); return { ...pick(l, "item_id", "qty", "unit"), description: l.description || it?.name, ...(it && target === "purchase_orders" ? { rate: hidesCost() ? null : lastRate(it), gst_rate: it.gst_rate, make: it.make } : {}) }; }) };
  }
  if (ref === "rfqs") return target === "vendor_quotes" ? { lines: (r.lines || []).map((l) => pick(l, "item_id", "description", "qty", "unit")) } : pick(r, "project_id", "pr_id");
  if (ref === "purchase_orders") {
    const f = pick(r, "vendor_id", "project_id", "store_id");
    if (target === "grns") f.lines = (r.lines || []).map((l) => [l, n(l.qty) - n(l.received_qty)]).filter(([l, left]) => l.item_id && left > 0).map(([l, left]) => ({ item_id: l.item_id, ordered_qty: left, received_qty: left, accepted_qty: left, rate: l.rate }));
    if (target === "vendor_bills") {
      const done = sums(coll("vendor_bills").filter((b) => b.po_id === r.id && !b.deleted), "qty");
      f.lines = (r.lines || []).map((l) => [l, n(l.received_qty) - (done[key(l)] || 0)]).filter(([, left]) => left > 0).map(([l, left]) => ({ ...pick(l, "description", "rate", "gst_rate"), qty: left }));
    }
    return f;
  }
  if (ref === "work_orders") {
    const done = sums(coll("sc_bills").filter((b) => b.work_order_id === r.id && !b.deleted && b.status !== "rejected"), "this_qty");
    return { ...pick(r, "vendor_id", "project_id", "retention_pct", "tds_pct"), lines: (r.lines || []).map((l) => ({ ...pick(l, "description", "unit", "rate"), prev_qty: done[key(l)] || 0 })) };
  }
  if ((ref === "vendor_bills" || ref === "sc_bills") && target === "vendor_payments") return { ...pick(r, "vendor_id"), amount: r2(Math.max(n(ref === "vendor_bills" ? r.payable : r.net) - n(r.paid), 0)) };
  if (ref === "ra_bills" && target === "invoices") return { itype: "ra_bill", project_id: r.project_id, account_id: byId("projects", r.project_id)?.account_id, retention: r.retention, lines: [{ description: `Running bill ${r.bill_no || ""} (${r.code})`, hsn: "995461", qty: 1, unit: "ls", rate: n(r.certified_amount) || r.gross, gst_rate: r.gst_rate || "18" }] };
  if (ref === "amc_contracts") return { ...pick(r, "account_id"), ...(target === "pm_jobs" ? pick(r, "asset_ids") : {}), ...(target === "invoices" ? { itype: "amc", lines: [{ description: `${r.title} (${r.start} to ${r.end})`, hsn: "9987", qty: 1, unit: "ls", rate: r2(n(r.price) / ({ half_yearly: 2, quarterly: 4, monthly: 12 }[r.billing] || 1)), gst_rate: "18" }] } : {}) };
  if (ref === "invoices" && target === "receipts") return { amount: r.balance };
  if (ref === "installed_assets") return pick(r, "account_id", "project_id");
  if (ref === "boqs") return pick(r, "account_id", "lead_id", "title");
  if (ref === "proposals" && target === "projects") return { ...pick(r, "account_id", "contact_id", "lead_id"), name: r.title, contract_value: r.taxable };
  if (ref === "leads") return { ...pick(r, "account_id"), title: r.company || r.name, address: r.town };
  if (ref === "tenders") return target === "bank_guarantees" ? { beneficiary: r.authority, amount: r.emd_amount } : pick(r, "title");
  if (ref === "tickets") return pick(r, "account_id", "asset_id", "project_id");
  return null;
}

const say = (e, k, r, names) => {
  const f = e.fields.find((x) => x.k === k);
  const v = r[k];
  if (v === null || v === undefined || v === "") return "";
  if (f?.t === "ref") return names[f.ref]?.[v] || "";
  if (f?.t === "money") return `₹${Math.round(v).toLocaleString("en-IN")}${k === "balance" ? " left" : ""}`;
  if (f?.t === "select") { const o = Array.isArray(f.opts) ? f.opts : roleMeta().options?.[f.opts] || []; return o.find((x) => x.value === v)?.label || v; }
  return String(v).slice(0, 40);
};

export function lookup(ref, params, roles) {
  const q = String(params.q || "").trim().toLowerCase();
  if (ref === "users") return coll("users").filter((u) => u.active !== false && !roles.portal.includes(u.role) && (!params.id || u.id === params.id) && (!q || u.name.toLowerCase().includes(q))).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 30).map((u) => ({ id: u.id, title: u.name, sub: roles.names[u.role] }));
  const e = ent(ref);
  if (!e || !me()) return [];
  const target = params.for || "";
  const has = (k) => e.fields.some((f) => f.k === k);
  let rows = coll(ref).filter((r) => !r.deleted);
  if (params.id) rows = rows.filter((r) => r.id === params.id);
  else {
    const only = FOR[`${target}:${ref}`];
    rows = rows.filter((r) => (!has("active") || r.active !== false) && (!only || only.includes(r.status)) && !(ref === "items" && GOODS.includes(target) && r.category && r.category !== "material"));
    for (const k of ["account_id", "vendor_id", "project_id"]) if (params[k] && has(k)) rows = rows.filter((r) => r[k] === params[k] || (k === "project_id" && !r[k]));
    if (q) rows = rows.filter((r) => [titleOf(e, r), r.code, ...(e.search || []).map((k) => r[k]), byId("vendors", r.vendor_id)?.name, byId("accounts", r.account_id)?.name].some((x) => String(x || "").toLowerCase().includes(q)));
  }
  const names = refs(e, rows.slice(0, 200));
  const named = ["name", "title"].includes(e.title || "name") && ref !== "leads";
  rows = [...rows].sort((a, b) => (named ? titleOf(e, a).localeCompare(titleOf(e, b)) : String(b.created_at || "").localeCompare(String(a.created_at || "")))).slice(0, 30);
  return rows.map((r) => {
    const out = { id: r.id, title: titleOf(e, r), sub: (SUB[ref] || ["code"]).map((k) => say(e, k, r, names)).filter(Boolean).join(", ") };
    const f = params.id || (ref === "items" && !BUYING.includes(target)) ? fillFor(ref, r, target) : null;
    if (f) { if (ref !== "items" && ent(target)) f._refs = refs(ent(target), [f]); out.fill = f; }
    return out;
  });
}

// how many records hang on this one, for the tabs of its page
export function childCounts(k, id) {
  const open = roleMeta().entities;
  return Object.fromEntries((ent(k).children || []).filter((c) => (open[c.entity]?.perm || "").includes("r")).map((c) => [c.entity, listRecords(c.entity, { [c.field]: id, size: 1 }).total]));
}
