// The staff app in a few areas, named after the work people do. Every area shows its daily screens first; registers that
// are needed now and then wait under "More" on the area's own page. Only what a role may open is ever shown.
import { ENTITIES, SCREENS } from "./guide";

// Screens that are not a plain list. need: [module, letter] the role must have.
export const SPECIAL = {
  "@crm": { to: "/erp/crm", label: "Leads", icon: "route", need: ["crm", "r"], add: "leads", also: ["leads"] },
  "@marketing": { to: "/erp/marketing", label: "Marketing results", icon: "megaphone", need: ["marketing", "r"] },
  "@stock": { to: "/erp/stores", label: "Stock", icon: "boxes", need: ["stores", "r"] },
  "@service": { to: "/erp/service", label: "Service desk", icon: "life-buoy", need: ["service", "r"], add: "tickets" },
  "@money": { to: "/erp/finance", label: "Money overview", icon: "landmark", need: ["finance", "r"], full: true },
  "@reports": { to: "/erp/reports", label: "Reports", icon: "file-spreadsheet", need: ["reports", "r"] },
  "@ceo": { to: "/erp/ceo", label: "CEO view", icon: "activity", need: ["ceo", "r"] },
  "@calendar": { to: "/erp/calendar", label: "Expiry calendar", icon: "calendar-clock", need: ["dashboard", "r"] },
  "@tools": { to: "/erp/tools", label: "Calculators", icon: "calculator", need: ["calculators", "r"] },
  "@vault": { to: "/erp/vault", label: "Password vault", icon: "file-lock-2", need: ["vault", "r"] },
  "@website": { to: "/erp/website", label: "Website editor", icon: "newspaper", need: ["cms", "r"] },
  "@settings": { to: "/erp/settings", label: "Company settings", icon: "cog", need: ["settings", "r"] },
  "@users": { to: "/erp/users", label: "Logins & roles", icon: "users-round", need: ["users", "r"] },
  "@audit": { to: "/erp/audit", label: "Activity log", icon: "list-checks", need: ["audit", "r"] },
  "@ai": { to: "/erp/ai", label: "AI agents & MCP", icon: "bot", need: ["ai", "r"] },
};
export const APPROVALS = { to: "/erp/approvals", label: "Approvals", icon: "stamp", need: ["approvals", "r"] };
export const LEARN = { to: "/erp/learn", label: "Learn", icon: "book-open" };

export const AREAS = [
  { key: "sales", label: "Sales", icon: "handshake", d: "From the first call to a signed order.",
    main: ["@crm", "accounts", "boqs", "proposals", "tenders"],
    more: [["Calls and visits", ["activities", "surveys", "contacts"]], ["Prices", ["items", "rate_analyses", "sor_items"]], ["Tender papers", ["bank_guarantees", "prequal_docs"]],
      ["Marketing", ["@marketing", "campaigns", "qr_codes", "partners"]]] },
  { key: "projects", label: "Projects", icon: "hard-hat", d: "Every job from start to handover: site work, bills and approvals.",
    main: ["projects", "dprs", "ra_bills", "liaisons", "permits"],
    more: [["Site registers", ["milestones", "mb_entries", "variations", "drawings", "rfis", "hindrances", "snags", "handovers"]], ["Quality and testing", ["inspections", "ncrs", "test_reports", "instruments"]],
      ["Safety", ["toolbox_talks", "ppe_issues", "incidents", "authorised_persons", "trainings", "hse_manhours"]]] },
  { key: "materials", label: "Materials", icon: "boxes", d: "Ask for material, buy it, receive it and send it to site.",
    main: ["@stock", "purchase_requests", "purchase_orders", "grns", "material_moves", "vendors"],
    more: [["Buying", ["rfqs", "rate_contracts", "vendor_registrations"]], ["Stores", ["stores", "cable_drums", "serial_items", "stock_moves"]], ["Subcontractors", ["work_orders", "sc_bills"]],
      ["Tools and vehicles", ["tools", "vehicles", "trips", "hires"]]] },
  { key: "service", label: "Service", icon: "life-buoy", d: "Breakdown calls, maintenance visits and AMC contracts.",
    main: ["@service", "tickets", "pm_jobs", "amc_contracts", "installed_assets"], more: [] },
  { key: "money", label: "Money", icon: "landmark", d: "Bills to clients, money received, bills from vendors and payments.",
    main: ["@money", "invoices", "receipts", "vendor_bills", "vendor_payments", "expenses"], more: [["Accounts", ["bank_accounts", "transfers", "credit_notes"]]] },
  { key: "people", label: "People", icon: "users-round", d: "Staff, site workers, attendance, leave and salaries.",
    main: ["employees", "attendance", "leaves", "payroll_runs", "workers"], more: [["Also here", ["advances", "labour_attendance", "job_applications"]]] },
  { key: "reports", label: "Reports", icon: "file-spreadsheet", d: "Ready reports, the owner's view and what expires soon.",
    main: ["@reports", "@ceo", "@calendar"], more: [] },
  { key: "office", label: "Office", icon: "briefcase-business", d: "Tasks, papers, passwords, the website and set-up.",
    main: ["tasks", "documents", "compliance_items", "@tools", "@vault", "@website"],
    more: [["Set-up", ["@settings", "@users", "branches", "templates", "@audit", "@ai"]],
      ["On the website", ["services", "products", "industries", "gallery", "testimonials", "insights", "faqs", "downloads", "jobs", "town_pages"]]] },
];

const may = (user, need) => !need || (user?.permissions?.[need[0]] || "").includes(need[1]);

function itemFor(id, meta, user) {
  if (id.startsWith("@")) {
    const s = SPECIAL[id];
    // a role that reads only some lists of a module (purchase in finance) has no overview of it
    if (!may(user, s.need) || (s.full && !meta.entities.bank_accounts)) return null;
    const add = s.add && (meta.entities[s.add]?.perm || "").includes("w") ? s.add : null;
    return { ...s, id, d: SCREENS[s.to]?.d || "", add, addLabel: add ? meta.entities[add].label : null };
  }
  const e = meta.entities[id];
  if (!e) return null;
  return { id, key: id, to: `/erp/e/${id}`, label: e.plural, icon: e.icon, d: e.help || ENTITIES[id]?.d || "", add: (e.perm || "").includes("w") && !e.readonly ? id : null, addLabel: e.label };
}

// What this person sees: areas with something in them, their daily screens and the rest grouped
export function buildAreas(meta, user) {
  if (!meta || !user) return [];
  return AREAS.map((a) => {
    let main = a.main.map((id) => itemFor(id, meta, user)).filter(Boolean);
    let more = a.more.map(([name, ids]) => ({ name, items: ids.map((id) => itemFor(id, meta, user)).filter(Boolean) })).filter((g) => g.items.length);
    const same = (i) => (i.label === a.label ? { ...i, label: `All ${i.label.toLowerCase()}` } : i); // "Projects" inside Projects
    main = main.map(same);
    const extra = more.reduce((n, g) => n + g.items.length, 0);
    if (extra && main.length + extra <= 5) { main = [...main, ...more.flatMap((g) => g.items)]; more = []; } // few enough to show together
    return { ...a, main, more, to: main.length === 1 && !more.length ? main[0].to : `/erp/area/${a.key}` };
  }).filter((a) => a.main.length || a.more.length);
}

export const allItems = (areas) => areas.flatMap((a) => [...a.main, ...a.more.flatMap((g) => g.items)].map((i) => ({ ...i, area: a.label })));

// The area an address belongs to, so the menu stays open at the right place
export function areaOf(areas, pathname) {
  const direct = pathname.match(/^\/erp\/area\/([a-z]+)/);
  if (direct) return areas.find((a) => a.key === direct[1]) || null;
  const ent = pathname.match(/^\/erp\/e\/([a-z_]+)/)?.[1];
  const hit = (i) => (ent ? i.key === ent || i.also?.includes(ent) : pathname === i.to || pathname.startsWith(`${i.to}/`));
  return areas.find((a) => a.main.some(hit)) || areas.find((a) => a.more.some((g) => g.items.some(hit))) || (ent ? areas.find((a) => AREA_OF_HIDDEN[ent] === a.key) : null) || null;
}
const AREA_OF_HIDDEN = { vendor_quotes: "materials", approvals: "office" }; // reached from their parent record

// The special screen for this address (if any), so the layout can say "no access" instead of showing a broken page
export function specialFor(pathname) {
  const all = [...Object.values(SPECIAL), APPROVALS];
  return all.find((x) => x.to === pathname) || all.filter((x) => pathname.startsWith(`${x.to}/`)).sort((a, b) => b.to.length - a.to.length)[0] || null;
}

// Phones: the two areas beside the + in the bottom bar, the ones each job opens most
const BAR = {
  sales: ["sales", "office"], estimator: ["sales", "projects"], tender_exec: ["sales", "office"], project_manager: ["projects", "materials"], site_engineer: ["projects", "materials"], liaison: ["projects", "office"],
  qaqc: ["projects", "office"], safety: ["projects", "people"], purchase: ["materials", "money"], store: ["materials", "projects"], accounts: ["money", "reports"], hr: ["people", "office"],
  service_manager: ["service", "materials"], technician: ["service", "projects"], marketing: ["sales", "office"], employee: ["office"],
};
export function barAreas(areas, role) {
  const want = (BAR[role] || ["sales", "projects"]).map((k) => areas.find((a) => a.key === k)).filter(Boolean);
  return [...want, ...areas.filter((a) => !want.includes(a))].slice(0, 2);
}

// "+ New": what each job adds most, then the rest through search
const ADD = {
  sales: ["leads", "activities", "surveys", "proposals", "accounts", "tasks"], estimator: ["boqs", "proposals", "items", "surveys", "tasks"], tender_exec: ["tenders", "bank_guarantees", "prequal_docs", "tasks"],
  project_manager: ["dprs", "purchase_requests", "ra_bills", "mb_entries", "variations", "snags", "projects", "tasks"], site_engineer: ["dprs", "purchase_requests", "mb_entries", "permits", "snags", "toolbox_talks"],
  liaison: ["liaisons", "documents", "tasks"], qaqc: ["test_reports", "inspections", "ncrs", "tasks"], safety: ["permits", "toolbox_talks", "incidents", "ppe_issues"], purchase: ["purchase_orders", "rfqs", "vendors", "tasks"],
  store: ["grns", "material_moves", "cable_drums", "trips", "tasks"], accounts: ["invoices", "receipts", "vendor_bills", "vendor_payments", "expenses", "transfers"], hr: ["employees", "attendance", "leaves", "payroll_runs", "advances", "tasks"],
  service_manager: ["tickets", "amc_contracts", "pm_jobs", "installed_assets", "tasks"], technician: ["tickets", "test_reports", "tasks"], marketing: ["insights", "campaigns", "gallery", "testimonials", "tasks"], employee: ["tasks"],
};
export function addList(meta, role) {
  const keys = ADD[role] || ["leads", "accounts", "projects", "dprs", "purchase_requests", "invoices", "expenses", "tasks"];
  return keys.map((k) => ({ k, e: meta?.entities?.[k] })).filter((x) => (x.e?.perm || "").includes("w") && !x.e.readonly).map(({ k, e }) => ({ key: k, label: e.label, icon: e.icon }));
}
