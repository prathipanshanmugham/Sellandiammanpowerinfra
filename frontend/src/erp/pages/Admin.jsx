import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Plus, Trash2, Save, Copy, ShieldCheck, ShieldAlert, Eye, Upload, RotateCcw, Link2, KeyRound, Search, CheckCircle2, XCircle, ChevronDown, ChevronRight } from "lucide-react";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, lower } from "@/lib/utils";
import { fmtDate, fmtDateTime, ago, num } from "@/lib/format";
import { Button, Badge, Skeleton, Input, Textarea, Select, Field, Switch, Tabs, TabPanel, Alert, Dialog, Sheet, Checkbox, Popover, PopoverTrigger, PopoverContent } from "@/components/ui/kit";
import { toast } from "sonner";
import { useApi } from "../lib";
import { RefPicker } from "../fields";
import { PageHead, Panel, Table, usePageTitle } from "../ui";

// ------------------------------------------------------------------ company settings
const PT_HINT = "Income is counted for six months. Leave the last limit blank: it covers everything above.";
const chip = (on) => cn("min-h-9 rounded-md px-3 text-[14.5px]", on ? "bg-ink font-semibold text-white" : "bg-fg/[.06] text-fg/85 hover:bg-fg/10");

export function SettingsPage() {
  const { meta, can } = useAuth();
  const { data, isLoading, refetch } = useApi("/settings");
  const [v, setV] = useState(null);
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") || "company";
  const setTab = (t) => setSp(t === "company" ? {} : { tab: t }, { replace: true });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setV(JSON.parse(JSON.stringify(data))); }, [data]);
  usePageTitle("Company settings");
  if (isLoading || !v) return <Skeleton className="h-96" />;
  const set = (k) => (x) => setV((s) => ({ ...s, [k]: x?.target ? x.target.value : x }));
  const writable = can("settings", "w");
  const dirty = JSON.stringify(v) !== JSON.stringify(data);
  async function save() {
    setBusy(true);
    try {
      const { integrations: _i, roles: _r, payroll_defaults: _p, ...body } = v; // eslint-disable-line no-unused-vars
      for (const k of ["first_response_minutes", "geofence_m", "late_after_min"]) if (body[k] !== undefined && body[k] !== null && body[k] !== "") body[k] = Number(body[k]);
      await api.put("/settings", body); toast.success("Saved"); refetch();
    } catch (ex) { toast.error(errMsg(ex)); } finally { setBusy(false); }
  }
  const roles = (v.roles || meta.roles).filter((r) => !["client", "consultant", "vendor", "subcontractor", "partner"].includes(r.value));
  const sample = (f, doc) => (f || "").replace("{co}", v.company_code || "SPI").replace("{br}", "PDR").replace("{doc}", doc).replace("{fy}", "26-27").replace("{seq}", "0042");
  const inv = v.invoice_number_format || "{br}/{fy}/{seq}";
  return (
    <div className="pb-24">
      <PageHead title="Company settings" sub="Set these once. Change them only when a rule in the company changes." />
      <Tabs value={tab} onValueChange={setTab} tabs={[{ value: "company", label: "Company" }, { value: "approvals", label: "Approvals" }, { value: "payroll", label: "Payroll" }, { value: "routing", label: "New leads" }, { value: "calc", label: "Calculator rates" }, { value: "integrations", label: "Connections" }]}>
        <TabPanel value="company">
          <div className="grid items-start gap-5 lg:grid-cols-2">
            <Panel title="Numbers on papers">
              <div className="space-y-4">
                <Field label="Company code"><Input value={v.company_code || ""} onChange={set("company_code")} className="w-40" /></Field>
                <Field label="Tax invoice number" hint={`Next one looks like ${sample(inv, "")}. GST allows at most 16 letters and digits.`}><Input value={inv} onChange={set("invoice_number_format")} className="font-mono text-[15px]" /></Field>
                <Field label="Every other number" hint={`Looks like ${sample(v.number_format, "PO")}. {co} company, {br} branch, {doc} type, {fy} financial year, {seq} running number`}><Input value={v.number_format || ""} onChange={set("number_format")} className="font-mono text-[15px]" /></Field>
              </div>
            </Panel>
            <Panel title="Printed on invoices">
              <div className="space-y-4">
                <Field label="UPI ID for the payment QR"><Input value={v.upi_id || ""} onChange={set("upi_id")} placeholder="name@bank" /></Field>
                <Field label="Bank details"><Textarea value={v.bank_details || ""} onChange={set("bank_details")} rows={3} /></Field>
                <Field label="Company name in Tally"><Input value={v.tally_company || ""} onChange={set("tally_company")} /></Field>
              </div>
            </Panel>
            <Panel title="Attendance">
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Work starts"><Input type="time" value={v.working_hours?.start || ""} onChange={(e) => setV((s) => ({ ...s, working_hours: { ...s.working_hours, start: e.target.value } }))} /></Field>
                  <Field label="Work ends"><Input type="time" value={v.working_hours?.end || ""} onChange={(e) => setV((s) => ({ ...s, working_hours: { ...s.working_hours, end: e.target.value } }))} /></Field>
                  <Field label="Late after (minutes)"><Input inputMode="numeric" value={v.late_after_min ?? ""} onChange={set("late_after_min")} placeholder="15" /></Field>
                  <Field label="Check in within (metres)" hint="Of the office or the site"><Input inputMode="numeric" value={v.geofence_m ?? ""} onChange={set("geofence_m")} /></Field>
                </div>
              </div>
            </Panel>
            <Panel title="Signing in and messages">
              <div className="space-y-4">
                <Field label="Who must use a code from their phone as well (2-step sign-in)"><RolePick roles={roles} value={v.mfa_required_roles || []} onChange={set("mfa_required_roles")} empty="Nobody has to" /></Field>
                <Switch checked={!!v.email_notifications} onChange={set("email_notifications")} label="Send notifications by email too" />
              </div>
            </Panel>
          </div>
        </TabPanel>
        <TabPanel value="approvals"><ApprovalRules v={v} setV={setV} meta={meta} roles={roles.filter((x) => !["employee", "auditor"].includes(x.value))} /></TabPanel>
        <TabPanel value="payroll"><PayrollSettings v={v} setV={setV} defaults={data.payroll_defaults} /></TabPanel>
        <TabPanel value="routing">
          <div className="space-y-5">
            <Panel title="Calling back">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Call a new lead within (working minutes)"><Input inputMode="numeric" value={v.first_response_minutes ?? ""} onChange={set("first_response_minutes")} /></Field>
                <Field label="What the website promises"><Input value={v.first_response_text || ""} onChange={set("first_response_text")} /></Field>
              </div>
            </Panel>
            <Routing />
          </div>
        </TabPanel>
        <TabPanel value="calc"><CalcConstants /></TabPanel>
        <TabPanel value="integrations">
          <Panel title="Connections" sub="These are switched on in the server's settings file." bodyClass="p-0">
            <ul className="divide-y divide-edge">
              {Object.entries({ email: "Email", whatsapp: "WhatsApp Business messages", turnstile: "Spam protection on website forms", lead_webhooks: "Leads from IndiaMART, JustDial, Meta and Google", vault: "Password vault", ga4: "Google Analytics" }).map(([k, l]) => (
                <li key={k} className="flex min-h-12 items-center gap-3 px-4 py-2 text-[15.5px]">{v.integrations?.[k] ? <CheckCircle2 className="h-5 w-5 text-good" aria-hidden="true" /> : <XCircle className="h-5 w-5 text-muted" aria-hidden="true" />}{l}<span className="ml-auto text-[14px] text-muted">{v.integrations?.[k] ? "On" : "Off"}</span></li>
              ))}
            </ul>
          </Panel>
        </TabPanel>
      </Tabs>
      {writable && dirty && (
        <div className="fixed inset-x-0 bottom-[calc(58px+env(safe-area-inset-bottom))] z-20 border-t border-edge bg-surface px-4 py-3 lg:bottom-0 lg:left-[232px]">
          <div className="mx-auto flex max-w-[1320px] items-center justify-end gap-3"><span className="mr-auto text-[15px]">You changed something.</span><Button variant="outline" onClick={() => setV(JSON.parse(JSON.stringify(data)))}>Undo</Button><Button data-tour="save" loading={busy} onClick={save}><Save className="h-4 w-4" />Save</Button></div>
        </div>
      )}
    </div>
  );
}

// Several roles at once, shown as text; the list opens on a tap
function RolePick({ roles, value, onChange, empty = "Choose" }) {
  const name = (r) => roles.find((x) => x.value === r)?.label.split(" (")[0];
  return (
    <Popover>
      <PopoverTrigger asChild><button type="button" className="flex min-h-10 w-full items-center justify-between gap-2 rounded-md border border-edge bg-surface px-3 py-1.5 text-left text-[15px]"><span className={cn(!value.length && "text-muted")}>{value.map(name).filter(Boolean).join(", ") || empty}</span><ChevronDown className="h-4 w-4 shrink-0 text-muted" /></button></PopoverTrigger>
      <PopoverContent className="max-h-80 w-72 space-y-1 overflow-y-auto">{roles.map((r) => <div key={r.value} className="py-1"><Checkbox checked={value.includes(r.value)} onChange={(x) => onChange(x ? [...value, r.value] : value.filter((y) => y !== r.value))} label={r.label} /></div>)}</PopoverContent>
    </Popover>
  );
}

// Limits by kind of paper: "up to this much, these people say yes"
function ApprovalRules({ v, setV, meta, roles }) {
  const docs = Object.entries(meta.entities).filter(([, e]) => e.approval).map(([k, e]) => ({ value: k, label: e.plural }));
  const rules = (v.approval_rules || []).map((r, i) => ({ ...r, i }));
  const put = (list) => setV((s) => ({ ...s, approval_rules: list }));
  const change = (i, p) => put(v.approval_rules.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const add = (doc) => { const list = [...v.approval_rules]; let at = list.length; for (let j = list.length - 1; j >= 0; j -= 1) if (list[j].doc === doc) { at = list[j].up_to === null || list[j].up_to === undefined ? j : j + 1; break; } list.splice(at, 0, { doc, up_to: null, roles: ["director"] }); put(list); };
  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-[15px] text-muted">The first line that fits the amount counts. A paper with no line needs no approval. Nobody approves their own request, unless one person runs the whole company.</p>
      <div className="grid items-start gap-5 xl:grid-cols-2">
        {docs.map((d) => {
          const mine = rules.filter((r) => r.doc === d.value);
          return (
            <Panel key={d.value} title={d.label} actions={<Button size="sm" variant="ghost" onClick={() => add(d.value)}><Plus className="h-4 w-4" />Add a limit</Button>} bodyClass="p-0">
              {!mine.length ? <p className="px-4 py-3 text-[15px] text-muted">No approval needed.</p> : (
                <ul className="divide-y divide-edge">
                  {mine.map((r) => (
                    <li key={r.i} className="px-4 py-3">
                      <div className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[150px_1fr_auto]">
                        <label className="relative"><span className="sr-only">Up to</span><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px] text-muted">₹</span><Input value={r.up_to === null || r.up_to === undefined ? "" : num(r.up_to, 0)} placeholder="Any amount" inputMode="numeric" className="pl-7 tabular" onChange={(e) => { const n = e.target.value.replace(/\D/g, ""); change(r.i, { up_to: n === "" ? null : Number(n) }); }} /></label>
                        <div className="order-last col-span-2 sm:order-none sm:col-span-1"><RolePick roles={roles} value={r.roles || []} onChange={(x) => change(r.i, { roles: x })} empty="Who approves?" /></div>
                        <button type="button" onClick={() => put(v.approval_rules.filter((_, j) => j !== r.i))} className="flex h-10 w-10 items-center justify-center rounded-md text-muted hover:bg-bad/10 hover:text-bad" aria-label="Remove this limit"><Trash2 className="h-4 w-4" /></button>
                      </div>
                      {r.when && <Condition text={r.when} onChange={(x) => change(r.i, { when: x })} />}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          );
        })}
      </div>
    </div>
  );
}

// "margin_pct < 12 or discount_pct > 5" as words with a number to change; anything else stays as it is written
const TERM = /^\s*(margin_pct|discount_pct)\s*([<>])\s*(\d+(?:\.\d+)?)\s*$/;
const TERM_SAY = { "margin_pct<": "the margin is under", "discount_pct>": "the discount is over", "margin_pct>": "the margin is over", "discount_pct<": "the discount is under" };
function Condition({ text, onChange }) {
  const parts = String(text).split(/\s+or\s+/).map((x) => TERM.exec(x));
  if (parts.some((x) => !x)) return <p className="mt-2 flex flex-wrap items-center gap-2 text-[14.5px] text-muted">Only when <Input value={text} onChange={(e) => onChange(e.target.value)} className="w-64 font-mono text-[14px]" aria-label="Condition" /></p>;
  const set = (i, v) => onChange(parts.map((x, j) => `${x[1]} ${x[2]} ${j === i ? v : x[3]}`).join(" or "));
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[14.5px] text-muted">
      {parts.map((x, i) => <span key={i} className="inline-flex items-center gap-2">{i === 0 ? "Only when" : "or"} {TERM_SAY[x[1] + x[2]]}<Input defaultValue={x[3]} inputMode="decimal" aria-label="Per cent" onChange={(e) => /^\d+(\.\d+)?$/.test(e.target.value) && set(i, e.target.value)} className="h-9 w-16 px-2 text-center tabular" />%</span>)}
    </p>
  );
}

const CUTS = [["pf", "Provident fund (PF)", "12% of basic pay from the person, and the same from the company"], ["esi", "ESI", "0.75% from the person and 3.25% from the company, for salaries up to ₹21,000"], ["pt", "Professional tax", "By the half-year income slabs below"], ["tds", "Income tax (TDS)", "The monthly amount entered on each employee"]];
function PayrollSettings({ v, setV, defaults }) {
  const p = v.payroll_statutory || {};
  const set = (k, x) => setV((s) => ({ ...s, payroll_statutory: { ...s.payroll_statutory, [k]: x } }));
  const slabs = p.pt_slabs || defaults?.pt_slabs || [];
  const none = !CUTS.some(([k]) => p[k]);
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <Panel title="What to take off salaries" bodyClass="p-0">
        {none && <p className="border-b border-edge bg-amber-soft/70 px-4 py-3 text-[15px] text-amber-ink">Nothing is switched on, so salaries are paid without PF, ESI or tax. Switch on what applies to your company.</p>}
        <ul className="divide-y divide-edge">{CUTS.map(([k, l, d]) => <li key={k} className="flex items-start gap-4 px-4 py-3"><span className="min-w-0 flex-1"><span className="block text-[15.5px] font-medium">{l}</span><span className="block text-[14px] text-muted">{d}</span></span><Switch checked={!!p[k]} onChange={(x) => set(k, x)} label={<span className="sr-only">{l}</span>} /></li>)}</ul>
        <p className="border-t border-edge px-4 py-3 text-[14px] text-muted">Each employee's own page says whether PF and ESI apply to them.</p>
      </Panel>
      <div className="space-y-5">
        <Panel title="PF limit"><Field label="Basic pay that PF is counted on (₹ a month)" hint={`Blank follows the law: ₹${Number(defaults?.pf_ceiling || 0).toLocaleString("en-IN")} now`}><Input inputMode="numeric" value={p.pf_ceiling ?? ""} onChange={(e) => set("pf_ceiling", e.target.value.replace(/\D/g, ""))} placeholder={String(defaults?.pf_ceiling || "")} className="w-44" /></Field></Panel>
        <Panel title="Professional tax slabs" sub={PT_HINT} actions={p.pt_slabs && <Button size="sm" variant="ghost" onClick={() => set("pt_slabs", null)}><RotateCcw className="h-4 w-4" />Use the standard ones</Button>}>
          <ul className="space-y-2">
            {slabs.map(([upto, amt], i) => (
              <li key={i} className="flex items-center gap-2 text-[15px]">
                <Input inputMode="numeric" aria-label="Six-month income up to" value={upto ?? ""} placeholder="Above that" className="w-36 tabular" onChange={(e) => set("pt_slabs", slabs.map((r, j) => (j === i ? [e.target.value === "" ? null : Number(e.target.value.replace(/\D/g, "")), r[1]] : r)))} />
                <span className="text-muted">pays</span>
                <Input inputMode="numeric" aria-label="Tax for six months" value={amt ?? ""} className="w-28 tabular" onChange={(e) => set("pt_slabs", slabs.map((r, j) => (j === i ? [r[0], Number(e.target.value.replace(/\D/g, "") || 0)] : r)))} />
                <button type="button" onClick={() => set("pt_slabs", slabs.filter((_, j) => j !== i))} className="flex h-10 w-10 items-center justify-center rounded-md text-muted hover:bg-bad/10 hover:text-bad" aria-label="Remove this line"><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
          <Button size="sm" variant="outline" className="mt-3" onClick={() => set("pt_slabs", [...slabs.slice(0, -1), [Number(slabs[slabs.length - 2]?.[0] || 0) + 10000, 0], slabs[slabs.length - 1] || [null, 0]])}><Plus className="h-4 w-4" />Add a line</Button>
        </Panel>
      </div>
    </div>
  );
}

function Routing() {
  const { data, refetch } = useApi("/crm/routing");
  const [rules, setRules] = useState(null);
  const [refs, setRefs] = useState({ users: {}, branches: {} });
  const { data: br } = useApi("/branches/all");
  const { data: users } = useApi("/users/lookup");
  useEffect(() => { if (data) setRules(JSON.parse(JSON.stringify(data.rules || []))); }, [data]);
  useEffect(() => { if (users) setRefs((r) => ({ ...r, users: Object.fromEntries(users.map((u) => [u.id, u.name])) })); }, [users]);
  if (!rules) return <Skeleton className="h-40" />;
  const put = (i, p) => setRules(rules.map((x, j) => (j === i ? { ...x, ...p } : x)));
  async function save() { try { await api.put("/crm/routing", { rules }); toast.success("Saved"); refetch(); } catch (ex) { toast.error(errMsg(ex)); } }
  return (
    <Panel title="Who gets a new lead" sub="By the town on the enquiry. People in the same team take turns. Any other town goes to the head office sales team." actions={<Button size="sm" onClick={save}><Save className="h-4 w-4" />Save these</Button>}>
      <div className="space-y-4">
        {rules.map((r, i) => (
          <div key={i} className="grid gap-4 border-b border-edge pb-4 last:border-b-0 md:grid-cols-2">
            <Field label="Area"><Input value={r.name} onChange={(e) => put(i, { name: e.target.value })} /></Field>
            <Field label="Branch"><Select value={r.branch_id || ""} onChange={(e) => put(i, { branch_id: e.target.value })} options={(br || []).map((b) => ({ value: b.id, label: b.name }))} /></Field>
            <Field label="Towns, with commas between"><Input value={(r.towns || []).join(", ")} onChange={(e) => put(i, { towns: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })} /></Field>
            <Field label="Team">
              <div className="flex flex-wrap gap-1.5">{(r.team || []).map((u) => <span key={u} className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-fg/[.06] px-2.5 text-[15px]">{refs.users[u] || "…"}<button type="button" onClick={() => put(i, { team: r.team.filter((y) => y !== u) })} aria-label={`Remove ${refs.users[u] || ""}`} className="text-muted hover:text-bad">×</button></span>)}</div>
              <RefPicker f={{ k: "user", ref: "users" }} value={null} onChange={(u) => u && put(i, { team: [...new Set([...(r.team || []), u])] })} refs={refs} onRefTitle={(e, id, t) => setRefs((s) => ({ ...s, users: { ...s.users, [id]: t } }))} placeholder="Add a person" className="mt-1.5 h-10" />
            </Field>
            <button type="button" onClick={() => setRules(rules.filter((_, j) => j !== i))} className="tap justify-self-start text-[14.5px] text-muted hover:text-bad"><Trash2 className="mr-1.5 h-4 w-4" />Remove this area</button>
          </div>
        ))}
        <Button size="sm" variant="outline" onClick={() => setRules([...rules, { name: "New area", towns: [], branch_id: br?.[0]?.id, team: [] }])}><Plus className="h-4 w-4" />Add an area</Button>
      </div>
    </Panel>
  );
}

function CalcConstants() {
  const { data, refetch } = useApi("/settings/calc-constants");
  const [text, setText] = useState("");
  const [ref, setRef] = useState("");
  const [from, setFrom] = useState("");
  useEffect(() => { if (data) { setText(JSON.stringify(data.overrides || {}, null, 2)); setRef(data.reference || ""); setFrom(data.effective_from || ""); } }, [data]);
  if (!data) return <Skeleton className="h-40" />;
  const t = data.merged.tariffs || {};
  async function save() {
    let values;
    try { values = JSON.parse(text || "{}"); } catch { toast.error("That isn't valid JSON"); return; }
    try { await api.put("/settings/calc-constants", { values, reference: ref, effective_from: from }); toast.success("Rates saved; every calculator checked"); refetch(); } catch (ex) { toast.error(errMsg(ex)); }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
      <Panel title="Rates in use" sub={`In force from ${fmtDate(data.merged.rates_as_of)}`} bodyClass="p-0">
        <Table dense columns={[{ label: "Tariff", render: (r) => r.label }, { label: "Energy ₹/kWh", right: true, render: (r) => r.energy ?? r.energy_rate ?? "—" }, { label: "Demand / fixed", right: true, render: (r) => (r.demand ? `₹${r.demand}/kVA` : r.fixed_slabs ? `₹${r.fixed_slabs[0][1]}–${r.fixed_slabs[r.fixed_slabs.length - 1][1]}/kW` : "—") }]}
          rows={Object.entries(t).map(([k, x]) => ({ id: k, ...x }))} />
      </Panel>
      <Panel title="Change a rate" sub="Only needed when TNERC changes the tariff before the app is updated. Type just the values that differ. Saving tests every calculator first." actions={<Button size="sm" onClick={save}><Save className="h-4 w-4" />Save</Button>}>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tariff order"><Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. TNERC T.O. No. 6 of 2025" /></Field>
            <Field label="In force from"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          </div>
          <Field label="Values that differ (JSON)" hint="Ask your software person to fill this in"><Textarea value={text} onChange={(e) => setText(e.target.value)} rows={12} className="font-mono text-xs" /></Field>
          {data.history?.length > 0 && <p className="text-xs text-muted">Last changed {ago(data.history[0].at)} by {data.history[0].by}</p>}
        </div>
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------ users
const LINK = { client: ["account_id", "accounts", "Client"], consultant: ["contact_id", "contacts", "Contact"], vendor: ["vendor_id", "vendors", "Vendor"], subcontractor: ["vendor_id", "vendors", "Subcontractor"], partner: ["partner_id", "partners", "Referral partner"] };
export function UsersPage() {
  const { can, user: me } = useAuth();
  const [q, setQ] = useState("");
  const [portal, setPortal] = useState("staff");
  const { data, isLoading, refetch } = useApi("/users", { portal: portal === "portal" });
  const { data: roles } = useApi("/roles");
  const { data: br } = useApi("/branches/all");
  const [edit, setEdit] = useState(null);
  const [link, setLink] = useState(null);
  usePageTitle("Logins & roles");
  const [sp, setSp] = useSearchParams();
  useEffect(() => { if (sp.get("new") === "1") { setEdit({ role: "employee", branch_ids: [], active: true }); setSp({}, { replace: true }); } }, [sp]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = (data || []).filter((u) => !q || `${u.name} ${u.email}`.toLowerCase().includes(q.toLowerCase()));
  const brName = Object.fromEntries((br || []).map((b) => [b.id, b.name]));
  return (
    <div className="pb-10">
      <PageHead title="Logins & roles" sub="Who can sign in, and what they can see. A role decides the screens a person gets."
        actions={can("users", "w") && <Button size="lg" className="min-h-11 px-5 text-[15px]" data-tour="list-new" onClick={() => setEdit({ role: portal === "portal" ? "client" : "employee", branch_ids: [], active: true })}><Plus className="h-5 w-5" />New login</Button>} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex gap-1.5" role="group" aria-label="Which logins">{[["staff", "Staff"], ["portal", "Clients, vendors, partners"]].map(([k, l]) => <button key={k} type="button" aria-pressed={portal === k} onClick={() => setPortal(k)} className={chip(portal === k)}>{l}</button>)}</div>
        <label className="relative min-w-[180px] flex-[1_1_220px] sm:max-w-sm"><span className="sr-only">Search logins</span><Search className="pointer-events-none absolute left-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search logins" className="pl-10 text-[15px]" /></label>
      </div>
      {isLoading ? <Skeleton className="h-64" /> : (
        <div className="overflow-hidden rounded-xl border border-edge bg-surface">
          <Table columns={[
            { label: "Name", render: (u) => <span><span className="block font-semibold">{u.name}{!u.active && <Badge tone="red" className="ml-2">Switched off</Badge>}</span><span className="text-[13.5px] font-normal text-muted">{u.email}</span></span> },
            { label: "Role", render: (u) => u.role_label },
            ...(portal === "staff" ? [{ label: "Branches", render: (u) => (u.branch_ids?.length ? u.branch_ids.map((b) => brName[b] || "…").join(", ").replace(/Head office — /g, "") : <span className="text-muted">All</span>) }] : []),
            { label: "Last sign-in", render: (u) => (u.last_login ? ago(u.last_login) : <span className="text-muted">Never</span>) },
          ]} rows={rows} onRow={can("users", "w") ? (u) => setEdit(u) : undefined} />
        </div>
      )}
      {edit && <UserSheet u={edit} roles={roles?.roles || []} branches={br || []} me={me} onClose={() => setEdit(null)} onSaved={(r) => { setEdit(null); refetch(); if (r?.set_password_link) setLink(r.set_password_link); }} onLink={setLink} />}
      <Dialog open={!!link} onOpenChange={(x) => !x && setLink(null)} title="Set-password link" description="Valid for 7 days. It has also been emailed if email is set up.">
        <div className="flex gap-2"><Input readOnly value={link || ""} className="font-mono text-xs" /><Button variant="outline" onClick={() => { navigator.clipboard?.writeText(link); toast.success("Copied"); }}><Copy className="h-4 w-4" /></Button></div>
      </Dialog>
    </div>
  );
}

function UserSheet({ u, roles, branches, onClose, onSaved, onLink, me }) {
  const [v, setV] = useState({ ...u });
  const [refs, setRefs] = useState({});
  const [busy, setBusy] = useState(false);
  const isNew = !u.id;
  const lk = LINK[v.role];
  async function save() {
    setBusy(true);
    try {
      const body = { name: v.name, email: v.email, role: v.role, phone: v.phone, branch_ids: v.branch_ids || [], designation: v.designation, active: v.active, ...(lk ? { [lk[0]]: v[lk[0]] } : {}) };
      const r = isNew ? (await api.post("/users", body)).data : (await api.patch(`/users/${u.id}`, body)).data;
      toast.success(isNew ? "Login added" : "Saved");
      onSaved(r);
    } catch (ex) { toast.error(errMsg(ex)); } finally { setBusy(false); }
  }
  return (
    <Sheet open onOpenChange={(x) => !x && onClose()} title={isNew ? "New login" : v.name} description={!isNew ? v.email : undefined}
      footer={<><Button variant="outline" size="lg" className="min-h-11 px-5 text-[15px]" onClick={onClose}>Cancel</Button><Button data-tour="save" size="lg" className="min-h-11 px-6 text-[15px]" loading={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-4">
        {isNew && <p className="text-[15px] text-muted">After saving you get a link. Send it to the person: they choose their own password with it.</p>}
        <Field label="Name" required><Input value={v.name || ""} onChange={(e) => setV((s) => ({ ...s, name: e.target.value }))} /></Field>
        <Field label="Email" required><Input type="email" value={v.email || ""} disabled={!isNew} onChange={(e) => setV((s) => ({ ...s, email: e.target.value }))} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <div data-tour="login-role"><Field label="Role"><Select value={v.role} onChange={(e) => setV((s) => ({ ...s, role: e.target.value }))} options={roles.filter((r) => r.value !== "super_admin" || me.role === "super_admin")} /></Field></div>
          <Field label="Phone"><Input value={v.phone || ""} onChange={(e) => setV((s) => ({ ...s, phone: e.target.value }))} /></Field>
        </div>
        {lk ? <Field label={`Linked ${lk[2].toLowerCase()}`} required hint="The portal shows only this record's projects, bills and requests"><RefPicker f={{ ref: lk[1] }} value={v[lk[0]] || null} onChange={(x) => setV((s) => ({ ...s, [lk[0]]: x }))} refs={refs} onRefTitle={(e, id, t) => setRefs((r) => ({ ...r, [e]: { ...(r[e] || {}), [id]: t } }))} /></Field> : (
          <>
            <Field label="Designation"><Input value={v.designation || ""} onChange={(e) => setV((s) => ({ ...s, designation: e.target.value }))} /></Field>
            <Field label="Branches they work for" hint="Leave all blank for every branch (directors and auditors)">
              <div className="flex flex-wrap gap-x-6 gap-y-2.5 py-1">{branches.map((b) => <Checkbox key={b.id} checked={(v.branch_ids || []).includes(b.id)} onChange={(x) => setV((s) => ({ ...s, branch_ids: x ? [...(s.branch_ids || []), b.id] : s.branch_ids.filter((y) => y !== b.id) }))} label={b.name} />)}</div>
            </Field>
          </>
        )}
        <Switch checked={v.active !== false} onChange={(x) => setV((s) => ({ ...s, active: x }))} label={v.active !== false ? "Login active" : "Login switched off"} />
        {!isNew && (
          <div className="flex flex-wrap gap-2 border-t border-edge pt-3">
            <Button size="sm" variant="outline" onClick={async () => { try { onLink((await api.post(`/users/${u.id}/link`)).data.set_password_link); } catch (ex) { toast.error(errMsg(ex)); } }}><Link2 className="h-4 w-4" />New set-password link</Button>
            {u.mfa_enabled && <Button size="sm" variant="outline" onClick={async () => { try { await api.post(`/users/${u.id}/reset-mfa`); toast.success("2-step sign-in reset"); } catch (ex) { toast.error(errMsg(ex)); } }}><KeyRound className="h-4 w-4" />Reset 2-step sign-in</Button>}
          </div>
        )}
      </div>
    </Sheet>
  );
}

// ------------------------------------------------------------------ activity log
// what the log calls things, in words
const DID = {
  create: "Added", update: "Changed", delete: "Deleted", submitted: "Sent for approval", needs_new_approval: "Changed, so it needs approval again", auto_approved: "Approved by the limits", approve: "Approved", reject: "Rejected",
  login: "Signed in", login_failed: "Wrong password", password_changed: "Changed the password", password_set: "Set a password", set_password_link: "Sent a password link", permission_denied: "Tried to open something not allowed",
  mfa_enabled: "Turned on 2-step sign-in", mfa_disabled: "Turned off 2-step sign-in", mfa_reset: "Reset 2-step sign-in", user_created: "Added a login", user_updated: "Changed a login", settings_updated: "Changed the settings",
  routing_updated: "Changed who gets new leads", calc_constants_updated: "Changed the calculator rates", website_published: "Published the website", export: "Downloaded a list", report: "Downloaded a report", ceo_report: "Downloaded the company summary",
  pdf: "Opened as PDF", handover_pack: "Made the handover papers", tally_export: "Downloaded for Tally", lead_converted: "Turned the lead into a project", lead_merged: "Joined two leads", public_lead: "Enquiry from the website",
  ticket_rated: "Client rated the service", rfi_answered: "Client answered a question", portal_accept: "Client accepted", portal_decline: "Client declined", portal_approve: "Client approved", portal_reject: "Client rejected", alert_status: "Changed an alert",
  vault_unlocked: "Opened the password vault", vault_unlock_failed: "Wrong vault password", vault_view: "Looked at a password", vault_copy: "Copied a password", vault_view_old_password: "Looked at an old password", vault_code: "Took a sign-in code",
  vault_item_created: "Added to the vault", vault_item_updated: "Changed a vault entry", vault_item_deleted: "Deleted a vault entry", ai_agent_created: "Added an AI agent", ai_agent_paused: "Paused an AI agent", ai_agent_revoked: "Removed an AI agent", ai_agent_new_key: "Made a new key for an AI agent",
};
const didWhat = (r, e) => DID[r.action] || (r.action.startsWith("action:") && e?.actions?.[r.action.slice(7)]?.label) || r.action.replace(/^action:/, "").replace(/_/g, " ").replace(/^\w/, (x) => x.toUpperCase());
export function AuditPage() {
  const { meta } = useAuth();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const { data, isLoading } = useApi("/audit", { q: q || undefined, page });
  const [check, setCheck] = useState(null);
  usePageTitle("Activity log");
  return (
    <div className="pb-10">
      <PageHead title="Activity log" sub="Who added, changed, deleted or approved what, and when. Nobody can edit this list."
        actions={<Button variant="outline" onClick={async () => { try { setCheck((await api.get("/audit/verify")).data); } catch (ex) { toast.error(errMsg(ex)); } }}><ShieldCheck className="h-4 w-4" />Check nobody changed it</Button>} />
      {check && <Alert tone={check.ok ? "green" : "red"} icon={check.ok ? ShieldCheck : ShieldAlert} className="mb-3" title={check.ok ? "Nobody has changed the log" : `Entry ${check.broken_at} was changed or removed`}>{num(check.entries)} entries checked.</Alert>}
      <div className="mb-3"><label className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Person, action or number" className="w-80 max-w-full pl-9 text-[15px]" /></label></div>
      {isLoading ? <Skeleton className="h-64" /> : (
        <div className="overflow-hidden rounded-xl border border-edge bg-surface">
          <Table dense columns={[
            { label: "When", render: (r) => <span className="whitespace-nowrap tabular">{fmtDateTime(r.at)}</span> },
            { label: "Who", render: (r) => <span>{r.user_name}<span className="block text-[13px] text-muted">{meta.roles.find((x) => x.value === r.role)?.label || ""}</span></span> },
            { label: "What", render: (r) => didWhat(r, meta.entities[r.entity]) },
            { label: "Record", render: (r) => {
              const e = meta.entities[r.entity];
              const name = r.details?.title || r.details?.code || r.details?.name || "";
              return e && r.entity_id ? <span><Link to={`/erp/e/${r.entity}/${r.entity_id}`} className="tap hover:underline">{name || `Open the ${lower(e.label)}`}</Link><span className="block text-[13px] text-muted">{e.label}{name && r.details?.code && r.details.code !== name ? ` ${r.details.code}` : ""}</span></span> : name || "—";
            } },
          ]} rows={data.items} />
          <div className="flex items-center justify-end gap-2 border-t border-edge px-3 py-2 text-sm"><span className="mr-auto text-muted">{num(data.total)} entries</span>
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button><Button size="sm" variant="outline" disabled={page * 100 >= data.total} onClick={() => setPage(page + 1)}>Older</Button></div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ website editor
const LIST_FIELDS = { trust: [["value", "Number"], ["label", "What it means"]], process: [["step", "Step"], ["text", "Description"]], values: [["title", "Title"], ["text", "Text"]], group_companies: [["name", "Name"], ["text", "What they do"], ["url", "Website"]] };
export function WebsiteEditor() {
  const { can } = useAuth();
  const { data, isLoading, refetch } = useApi("/cms/site");
  const { data: versions, refetch: rv } = useApi("/cms/versions");
  const [v, setV] = useState(null);
  const [busy, setBusy] = useState("");
  const [tab, setTab] = useState("contact");
  useEffect(() => { if (data) setV(JSON.parse(JSON.stringify(data.draft))); }, [data]);
  usePageTitle("Website editor");
  if (isLoading || !v) return <Skeleton className="h-96" />;
  const set = (k, sub) => (e) => { const x = e?.target ? (e.target.type === "checkbox" ? e.target.checked : e.target.value) : e; setV((s) => (sub ? { ...s, [k]: { ...(s[k] || {}), [sub]: x } } : { ...s, [k]: x })); };
  const dirty = JSON.stringify(v) !== JSON.stringify(data.draft);
  async function saveDraft() { setBusy("save"); try { await api.put("/cms/site", { values: v }); toast.success("Saved. Not on the website yet"); refetch(); } catch (ex) { toast.error(errMsg(ex)); } finally { setBusy(""); } }
  async function publish() { setBusy("pub"); try { if (dirty) await api.put("/cms/site", { values: v }); await api.post("/cms/publish"); toast.success("Now on the website"); refetch(); rv(); } catch (ex) { toast.error(errMsg(ex)); } finally { setBusy(""); } }
  const ListEditor = ({ k }) => (
    <div className="space-y-2">
      {(v[k] || []).map((row, i) => (
        <div key={i} className="flex flex-wrap gap-2 sm:flex-nowrap">
          {LIST_FIELDS[k].map(([f, l]) => <Input key={f} value={row[f] || ""} placeholder={l} aria-label={l} onChange={(e) => setV((s) => ({ ...s, [k]: s[k].map((x, j) => (j === i ? { ...x, [f]: e.target.value } : x)) }))} className={f === "text" ? "flex-[1_1_100%] sm:flex-[2]" : "flex-[1_1_40%] sm:flex-1"} />)}
          <button type="button" onClick={() => setV((s) => ({ ...s, [k]: s[k].filter((_, j) => j !== i) }))} className="flex h-9 w-9 shrink-0 items-center justify-center rounded text-muted hover:text-bad" aria-label="Remove"><Trash2 className="h-4 w-4" /></button>
        </div>
      ))}
      <Button size="sm" variant="outline" onClick={() => setV((s) => ({ ...s, [k]: [...(s[k] || []), {}] }))}><Plus className="h-4 w-4" />Add</Button>
    </div>
  );
  const writes = can("cms", "w");
  const big = "min-h-11 px-5 text-[15px]";
  return (
    <div className="pb-24">
      <PageHead title="Website editor" sub="Change the words on the website. Nothing shows to visitors until you press Publish."
        actions={<>
          <Button size="lg" variant="outline" className={big} as="a" href="/?preview=1" target="_blank" rel="noreferrer"><Eye className="h-4 w-4" />See it first</Button>
          {can("cms", "p") && <Button size="lg" className={big} data-tour="publish" loading={busy === "pub"} disabled={!dirty && !data.has_draft} onClick={publish}><Upload className="h-4 w-4" />Publish</Button>}
        </>} />
      {data.has_draft && !dirty && <Alert tone="amber" className="mb-4">Changes saved {ago(data.draft_at)} by {data.draft_by} are not on the website yet.</Alert>}
      <Tabs value={tab} onValueChange={setTab} tabs={[{ value: "contact", label: "Contact" }, { value: "home", label: "Home page" }, { value: "about", label: "About us" }, { value: "lists", label: "Services, photos, articles" }, { value: "old", label: "Earlier versions" }]}>
        <TabPanel value="contact">
          <Panel title="Contact details" sub="Shown at the top and bottom of every page">
            <div className="grid gap-4 sm:grid-cols-2">
              {[["phone", "Phone"], ["whatsapp", "WhatsApp"], ["emergency_phone", "Breakdown line (day and night)"], ["email", "Email"], ["gstin", "GST number"], ["elb_licence", "Electrical contractor licence"]].map(([k, l]) => <Field key={k} label={l}><Input value={v[k] || ""} onChange={set(k)} /></Field>)}
              <Field label="Address" className="sm:col-span-2"><Textarea value={v.address || ""} onChange={set("address")} rows={2} /></Field>
            </div>
          </Panel>
        </TabPanel>
        <TabPanel value="home">
          <div className="space-y-5">
            <Panel title="Top of the page">
              <div className="space-y-4">
                <Field label="Title"><Input value={v.hero?.title || ""} onChange={set("hero", "title")} /></Field>
                <Field label="Text"><Textarea value={v.hero?.text || ""} onChange={set("hero", "text")} rows={3} /></Field>
                <Field label="Small line above the title"><Input value={v.hero?.eyebrow || ""} onChange={set("hero", "eyebrow")} /></Field>
              </div>
            </Panel>
            <Panel title="Announcement" sub="A thin bar above the menu, for news such as a new branch">
              <div className="grid gap-4 sm:grid-cols-[1fr_200px_auto] sm:items-end">
                <Field label="Text"><Input value={v.announcement?.text || ""} onChange={set("announcement", "text")} /></Field>
                <Field label="Opens (optional)"><Input value={v.announcement?.link || ""} onChange={set("announcement", "link")} placeholder="/amc" /></Field>
                <Switch checked={!!v.announcement?.active} onChange={set("announcement", "active")} label="Show" />
              </div>
            </Panel>
            <Panel title="Numbers" sub="Only facts you can prove">{ListEditor({ k: "trust" })}</Panel>
            <Panel title="How a project runs">{ListEditor({ k: "process" })}</Panel>
          </div>
        </TabPanel>
        <TabPanel value="about">
          <Panel>
            <div className="space-y-4">
              <Field label="Our story"><Textarea value={v.about?.story || ""} onChange={set("about", "story")} rows={6} /></Field>
              <Field label="Mission"><Textarea value={v.about?.mission || ""} onChange={set("about", "mission")} rows={2} /></Field>
              <Field label="How we work">{ListEditor({ k: "values" })}</Field>
              <Field label="Group companies">{ListEditor({ k: "group_companies" })}</Field>
            </div>
          </Panel>
        </TabPanel>
        <TabPanel value="lists">
          <Panel bodyClass="p-0">
            <ul className="divide-y divide-edge">
              {[["services", "Services", "What we do"], ["products", "Products", "Transformers, panels, solar and more"], ["industries", "Industries", "Who we work for"], ["projects", "Projects", "Open a project and switch on “Show on website”"], ["gallery", "Photos and videos", "The gallery"], ["testimonials", "What clients say", "Quotes from clients"], ["insights", "Articles", "Write and publish"], ["faqs", "Questions and answers", "Help for visitors"], ["downloads", "Guides to download", "PDFs"], ["jobs", "Job openings", "The careers page"], ["town_pages", "Towns", "A page for each town we work in"]].map(([k, l, d]) => (
                <li key={k}><Link to={`/erp/e/${k}`} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-canvas"><span className="min-w-0 flex-1"><span className="block text-[15.5px] font-medium">{l}</span><span className="block text-[14px] text-muted">{d}</span></span><ChevronRight className="h-4 w-4 text-muted" aria-hidden="true" /></Link></li>
              ))}
            </ul>
          </Panel>
        </TabPanel>
        <TabPanel value="old">
          <Panel sub="Loading one puts it in the editor. Press Publish to put it on the website again." title="Earlier versions" bodyClass="p-0">
            {!versions?.length ? <p className="px-4 py-6 text-[15px] text-muted">None yet. The last 15 are kept.</p> : (
              <ul className="divide-y divide-edge">
                {versions.map((x) => (
                  <li key={x.id} className="flex min-h-12 items-center justify-between gap-2 px-4 py-2 text-[15px]"><span><span className="block">{fmtDateTime(x.at)}</span><span className="text-[13.5px] text-muted">{x.by}</span></span>
                    {can("cms", "p") && <Button size="sm" variant="ghost" onClick={async () => { try { const r = await api.post(`/cms/versions/${x.id}/restore`); toast.success(r.data.message); refetch(); } catch (ex) { toast.error(errMsg(ex)); } }}><RotateCcw className="h-3.5 w-3.5" />Load</Button>}</li>
                ))}
              </ul>
            )}
          </Panel>
        </TabPanel>
      </Tabs>
      {writes && dirty && (
        <div className="fixed inset-x-0 bottom-[calc(58px+env(safe-area-inset-bottom))] z-20 border-t border-edge bg-surface px-4 py-3 lg:bottom-0 lg:left-[232px]">
          <div className="mx-auto flex max-w-[1320px] items-center justify-end gap-3"><span className="mr-auto text-[15px]">You changed something.</span><Button variant="outline" onClick={() => setV(JSON.parse(JSON.stringify(data.draft)))}>Undo</Button><Button variant="dark" loading={busy === "save"} onClick={saveDraft}><Save className="h-4 w-4" />Save for later</Button></div>
        </div>
      )}
    </div>
  );
}
