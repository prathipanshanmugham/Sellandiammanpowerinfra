// What usually comes next with a record. The first button on its page is this step, whoever opens it.
//   add:  open a new record of another kind with this one filled in
//   go:   open another screen
//   set:  move a plain status on
//   run:  one of the record's own actions
//   do:   something the page itself does (asks a question first)
import { FLOW } from "./guide";

const add = (entity, label, values) => ({ add: entity, label, values });
export const NEXT = {
  leads: (d) => ({
    new: add("activities", "Log the first call", { lead_id: d.id, kind: "call", done: true, subject: "First call" }),
    contacted: add("surveys", "Book a site survey", { lead_id: d.id }),
    survey_scheduled: add("activities", "Log a call or visit", { lead_id: d.id }),
    survey_done: add("boqs", "Make the estimate", { lead_id: d.id }),
    estimating: add("boqs", "Make the estimate", { lead_id: d.id }),
    quoted: { do: "convert", label: "Won: open a project" },
    negotiation: { do: "convert", label: "Won: open a project" },
    won: d.project_id ? { go: `/erp/e/projects/${d.project_id}`, label: "Open the project" } : { do: "convert", label: "Open a project" },
  }),
  surveys: (d) => ({ scheduled: { set: "done", label: "Mark as done" }, done: d.lead_id ? add("boqs", "Make the estimate", { lead_id: d.lead_id }) : null }),
  boqs: (d) => ({ approved: add("proposals", "Make the proposal", { boq_id: d.id }) }),
  // an offer made to a lead first turns that lead into a client, the same way as from the lead's own page
  proposals: (d) => ({ accepted: d.project_id ? { go: `/erp/e/projects/${d.project_id}`, label: "Open the project" } : d.lead_id && !d.account_id ? { do: "convert", needs: "leads", label: "Open a project" } : add("projects", "Open a project", { proposal_id: d.id }) }),
  projects: (d) => ({ planned: { set: "mobilising", label: "Start mobilising" }, mobilising: add("dprs", "Add daily report", { project_id: d.id }), in_progress: add("dprs", "Add daily report", { project_id: d.id }), testing: add("test_reports", "Add test report", { project_id: d.id }),
    on_hold: { set: "in_progress", label: "Start work again" }, handed_over: { set: "closed", label: "Close the project" } }),
  purchase_requests: (d) => ({ approved: add("purchase_orders", "Order this material", { pr_id: d.id }), ordered: null }),
  purchase_orders: (d) => ({ sent: add("grns", "Receive goods", { po_id: d.id }), partly_received: add("grns", "Receive goods", { po_id: d.id }), received: add("vendor_bills", "Enter the vendor's bill", { po_id: d.id }) }),
  grns: (d) => ({ posted: d.po_id ? add("vendor_bills", "Enter the vendor's bill", { po_id: d.po_id }) : null }),
  vendor_bills: (d) => ({ verified: add("vendor_payments", "Pay this bill", { vendor_bill_id: d.id }), part_paid: add("vendor_payments", "Pay the rest", { vendor_bill_id: d.id }) }),
  work_orders: (d) => ({ active: add("sc_bills", "Enter a bill", { work_order_id: d.id }), completed: add("sc_bills", "Enter the last bill", { work_order_id: d.id }) }),
  sc_bills: (d) => ({ approved: add("vendor_payments", "Pay this bill", { sc_bill_id: d.id }) }),
  ra_bills: (d) => ({ certified: add("invoices", "Make the invoice", { ra_bill_id: d.id, itype: "ra_bill" }) }),
  invoices: (d) => { const got = add("receipts", "Enter money received", { account_id: d.account_id, amount: d.balance, allocations: [{ invoice_id: d.id, amount: d.balance }] }); return { issued: d.itype === "proforma" ? null : got, part_paid: got }; },
  amc_contracts: (d) => ({ active: add("invoices", "Make the invoice", { amc_id: d.id, itype: "amc" }) }),
  tasks: () => ({ open: { set: "done", label: "Mark as done" }, in_progress: { set: "done", label: "Mark as done" } }),
  milestones: () => ({ not_started: { set: "in_progress", label: "Mark as started" }, in_progress: { set: "done", label: "Mark as done" } }),
};

// Other things people often do from a record. They wait in its More menu.
export const ALSO = {
  leads: (d) => [add("activities", "Log a call or visit", { lead_id: d.id }), add("surveys", "Book a site survey", { lead_id: d.id }), add("boqs", "Make the estimate", { lead_id: d.id }), !d.project_id && { do: "convert", label: "Won: open a project" }],
  accounts: (d) => [add("boqs", "Make an estimate", { account_id: d.id }), add("projects", "Open a project", { account_id: d.id }), add("invoices", "Make an invoice", { account_id: d.id }), add("receipts", "Enter money received", { account_id: d.id }),
    add("tickets", "New service request", { account_id: d.id }), add("amc_contracts", "New AMC contract", { account_id: d.id }), add("contacts", "Add a person to contact", { account_id: d.id })],
  projects: (d) => [add("dprs", "Add daily report", { project_id: d.id }), add("purchase_requests", "Ask for material", { project_id: d.id }), add("expenses", "Enter an expense", { project_id: d.id }), add("ra_bills", "Make an RA bill", { project_id: d.id }),
    { do: "ra_from_mb", label: "RA bill from the measurements", needs: "ra_bills" }, { do: "handover_pack", label: "Handover papers (PDF)" }],
  vendors: (d) => [add("purchase_orders", "Order from them", { vendor_id: d.id }), add("vendor_bills", "Enter their bill", { vendor_id: d.id }), add("vendor_payments", "Pay them", { vendor_id: d.id })],
  purchase_requests: (d) => (d.status === "approved" ? [{ do: "to_rfq", label: "Ask vendors for prices", needs: "rfqs" }] : []),
  items: (d) => [add("purchase_requests", "Ask for this item", { lines: [{ item_id: d.id, unit: d.unit }] })],
  installed_assets: (d) => [add("tickets", "New service request", { asset_id: d.id, account_id: d.account_id }), add("test_reports", "Add test report", { asset_id: d.id })],
  invoices: (d) => (["issued", "part_paid", "paid"].includes(d.status) ? [add("credit_notes", "Make a credit note", { invoice_id: d.id, account_id: d.account_id })] : []),
  employees: (d) => [add("advances", "Give a salary advance", { employee_id: d.id }), add("leaves", "Enter leave", { employee_id: d.id })],
  vehicles: (d) => [add("trips", "Log a trip", { vehicle_id: d.id })],
  tickets: (d) => [add("test_reports", "Add test report", { ticket_id: d.id }), add("purchase_requests", "Ask for spare parts", { project_id: d.project_id })],
};

// Steps that are a "no" or an ending never take the main button
const NO = /cancel|reject|decline|lost|void|suspend|close|revise|reopen|wait/i;

// The buttons for a record: main (yellow), second (beside it) and the rest for the ⋯ menu
export function stepsFor(e, doc, meta, sf) {
  const may = (k) => (meta?.entities?.[k]?.perm || "").includes("w") && !meta.entities[k].readonly;
  const has = (k, f) => meta?.entities?.[k]?.fields.some((x) => x.k === f);
  const acts = (doc._actions || []).map((a) => ({ ...a, run: a.key }));
  const at = doc[sf];
  // a step this person may take, with the address of the form it opens
  const real = (s) => {
    if (!s) return null;
    if (s.needs && !may(s.needs)) return null;
    if (!s.add) return s;
    if (!may(s.add)) return null;
    return { ...s, go: `/erp/e/${s.add}?new=1&${new URLSearchParams(Object.fromEntries(Object.entries(s.values).filter(([k, v]) => v && has(s.add, k)).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : v])))}` };
  };
  let next = real(NEXT[e.key]?.(doc)?.[at]);
  const canWrite = (e.perm || "").includes("w") && !e.readonly && !(e.locked || []).includes(at);
  if ((next?.set || (next?.do && !next.needs)) && !canWrite) next = null;
  if (next === null && !acts.length && canWrite && !e.approval && !e.actions && sf) { // plain status: offer the next one on the path
    const line = FLOW[e.key] || [];
    const to = line[line.indexOf(at) + 1];
    const label = (e.status.states || []).find((s) => s.value === to)?.label;
    if (line.includes(at) && to && label) next = { set: to, label: `Mark as ${label.charAt(0).toLowerCase()}${label.slice(1)}` };
  }
  // closing a permit is how its work ends, so it counts as the next step; closing an order half-way does not
  const path = FLOW[e.key] || [];
  const ends = (a) => path.includes(at) && !!a.key && e.actions?.[a.key]?.to === path[path.indexOf(at) + 1];
  const yes = acts.filter((a) => !NO.test(a.key) || ends(a));
  const no = acts.filter((a) => !yes.includes(a));
  const main = next || yes[0] || null;
  const left = [...(next ? yes : yes.slice(1)), ...no];
  // a yes/no choice (client accepted or declined, received or not) needs both buttons in sight
  const pair = !next && main && no.find((a) => /reject|decline/.test(a.key));
  const second = next ? yes[0] || null : pair || yes[1] || null;
  const also = (ALSO[e.key]?.(doc) || []).map(real).filter((s) => s && (s.do !== "convert" || canWrite) && s.go !== main?.go && !(s.do && s.do === main?.do));
  return { main, second, also, rest: left.filter((a) => a !== second) };
}
