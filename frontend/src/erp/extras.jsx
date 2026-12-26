// Extra panels and tabs on particular record pages (lead timeline, project numbers, quote comparison, UPI QR…)
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MessageCircle, FileText, AlertTriangle, Send, PhoneCall, Users, ClipboardList, Calendar, Mail, Clock, Phone, ChevronRight, ChevronDown, QrCode } from "lucide-react";
import { api, errMsg, openFile, IN_FRAME } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { inr, num, pct, fmtDate, fmtDateTime, todayIST, telLink } from "@/lib/format";
import { Button, Badge, Dialog, Field, Input, Select, Alert, Skeleton, SwipeHint } from "@/components/ui/kit";
import { toast } from "sonner";
import { useApi, optionsFor } from "./lib";
import { RefPicker } from "./fields";
import { Panel, Table, PlanBar } from "./ui";
import { ChartPanel } from "./charts";

// ------------------------------------------------------------------ leads
const KIND_ICON = { call: PhoneCall, whatsapp: MessageCircle, meeting: Users, email: Mail, survey: Calendar, proposal: FileText, created: ClipboardList };
function LeadExtra({ doc }) {
  const { data: tl } = useApi(`/crm/leads/${doc.id}/timeline`);
  async function wa() {
    try {
      const r = await api.get(`/crm/leads/${doc.id}/whatsapp`);
      if (!IN_FRAME) { window.open(r.data.url, "_blank", "noopener"); return; }
      toast("WhatsApp message ready", { description: <a href={r.data.url} target="_blank" rel="noopener noreferrer" className="font-semibold link">Open WhatsApp</a>, duration: 10000 });
    } catch (ex) { toast.error(errMsg(ex)); }
  }
  const overdue = doc.response_due_at && !doc.first_response_at && doc.response_due_at < new Date().toISOString();
  return (
    <>
      {overdue && <Alert tone="red" icon={AlertTriangle} title="Nobody has called yet">The first call was due by {fmtDateTime(doc.response_due_at)}.</Alert>}
      <div className="flex flex-wrap gap-2" data-tour="lead-contact">
        {doc.phone && <Button as="a" href={telLink(doc.phone)} variant="outline" size="lg" className="min-h-11 px-4 text-[15px]"><Phone className="h-4 w-4" />Call {doc.phone}</Button>}
        {doc.phone && <Button variant="outline" size="lg" className="min-h-11 px-4 text-[15px]" onClick={wa}><MessageCircle className="h-4 w-4" />WhatsApp</Button>}
      </div>
      <Panel title="What happened so far" bodyClass="p-0">
        {!tl ? <Skeleton className="m-4 h-24" /> : (
          <ol className="divide-y divide-edge">
            {tl.map((t, i) => {
              const I = KIND_ICON[t.kind] || Clock;
              return (
                <li key={i} className="flex gap-3 px-4 py-3">
                  <I className="mt-0.5 h-[18px] w-[18px] shrink-0 text-muted" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px]">{t.entity ? <Link to={`/erp/e/${t.entity}/${t.id}`} className="tap hover:underline">{t.title}</Link> : t.title}</p>
                    {t.text && <p className="text-[14.5px] text-muted">{t.text}</p>}
                    <p className="text-[13px] text-muted">{fmtDateTime(t.at)}{t.by ? `, ${t.by}` : ""}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </Panel>
    </>
  );
}

// Losing a lead asks why; putting it on hold asks until when
export function StageDialog({ stage, onClose, onSave }) {
  const { meta } = useAuth();
  const [v, setV] = useState({});
  const lost = stage === "lost";
  return (
    <Dialog open onOpenChange={(x) => !x && onClose()} title={lost ? "Why was it lost?" : "Put on hold"}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={lost ? !v.lost_reason : !v.hold_until} onClick={() => onSave(v)}>Save</Button></>}>
      {lost ? (
        <div className="space-y-4">
          <Field label="Reason" required><Select value={v.lost_reason || ""} onChange={(e) => setV((a) => ({ ...a, lost_reason: e.target.value }))} options={meta.options.lost_reasons || []} placeholder="Choose" /></Field>
          <Field label="Note"><Input value={v.lost_note || ""} onChange={(e) => setV((a) => ({ ...a, lost_note: e.target.value }))} /></Field>
        </div>
      ) : <Field label="Call them again on" required><Input type="date" min={todayIST()} value={v.hold_until || ""} onChange={(e) => setV((a) => ({ ...a, hold_until: e.target.value }))} /></Field>}
    </Dialog>
  );
}

export function ConvertDialog({ leadId, ...p }) {
  const { data: lead } = useApi(leadId && !p.lead ? `/e/leads/${leadId}` : null);
  const l = p.lead || lead;
  return p.open && l ? <WonDialog {...p} lead={l} /> : null;
}
function WonDialog({ open, onClose, lead, onDone }) {
  const [v, setV] = useState({ account_id: lead.account_id || null, project_name: "", manager_id: null, start_date: todayIST(), create_project: true });
  const [refs, setRefs] = useState({ accounts: lead._refs?.accounts || {}, users: {} });
  const [busy, setBusy] = useState(false);
  const addRef = (e, id, t) => setRefs((r) => ({ ...r, [e]: { ...(r[e] || {}), [id]: t } }));
  async function go() {
    setBusy(true);
    try { const r = await api.post(`/crm/leads/${lead.id}/convert`, v); toast.success("Project opened"); onDone(r.data); } catch (ex) { toast.error(errMsg(ex)); } finally { setBusy(false); }
  }
  return (
    <Dialog open={open} onOpenChange={(x) => !x && onClose()} title="Won: open the project" description="The client, site surveys, estimates and accepted proposal come along."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={go}>Open the project</Button></>}>
      <div className="space-y-4">
        <Field label="Client" hint="Leave it as it is for a new client: the app makes one from this lead"><RefPicker f={{ k: "account_id", ref: "accounts" }} value={v.account_id} onChange={(x) => setV((s) => ({ ...s, account_id: x }))} refs={refs} onRefTitle={addRef} placeholder={`New client: ${lead.company || lead.name}`} /></Field>
        <Field label="Project name"><Input value={v.project_name} onChange={(e) => setV((s) => ({ ...s, project_name: e.target.value }))} placeholder={`${lead.company || lead.name}: name of the job`} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Project manager"><RefPicker f={{ k: "manager_id", ref: "users" }} value={v.manager_id} onChange={(x) => setV((s) => ({ ...s, manager_id: x }))} refs={refs} onRefTitle={addRef} /></Field>
          <Field label="Start"><Input type="date" value={v.start_date} onChange={(e) => setV((s) => ({ ...s, start_date: e.target.value }))} /></Field>
        </div>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ projects
const OPEN = { hindrances: ["Holding the site up", "site"], snags: ["Snags to fix", "site"], rfis: ["Questions waiting for an answer", "site"], variations: ["Extra work waiting for a yes", "site"], purchase_requests: ["Material requests moving", "materials"],
  ncrs: ["Quality problems open", "quality-safety"], permits: ["Work permits active", "quality-safety"], drawings: ["Drawings with the client", "papers"] };
function ProjectExtra({ doc, setTab }) {
  const { data, isLoading } = useApi(`/projects/${doc.id}/hub`);
  const [more, setMore] = useState(false);
  if (isLoading || !data) return <Skeleton className="h-48" />;
  const n = data.numbers || {};
  const c = (v) => inr(v, { compact: true });
  const plan = n.planned_percent;
  const behind = plan !== null && plan !== undefined && n.percent_complete < plan - 5;
  const open = Object.entries(data.counts || {}).filter(([, v]) => v > 0);
  const cell = "bg-surface p-4";
  const big = "mt-1 font-display text-[24px] font-semibold leading-tight";
  return (
    <>
      {data.risks?.length > 0 && (
        <ul className="overflow-hidden rounded-xl border border-edge bg-surface" aria-label="Needs attention">
          {data.risks.map((r, i) => (
            <li key={i} className="border-b border-edge last:border-b-0">
              <button type="button" disabled={!r.tab} onClick={() => setTab(r.tab)} className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-[15.5px] enabled:hover:bg-canvas">
                <AlertTriangle className={cn("h-[18px] w-[18px] shrink-0", r.tone === "red" ? "text-bad" : "text-warn")} aria-hidden="true" /><span className="min-w-0 flex-1">{r.text}</span>{r.tab && <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <section aria-label="Numbers" data-tour="project-numbers" className="overflow-hidden rounded-xl border border-edge">
        <dl className="grid grid-cols-2 gap-px bg-edge lg:grid-cols-4">
          <div className={cell}><dt className="text-[14px] text-muted">Work done</dt><dd className={cn(big, behind && "text-bad")}>{pct(n.percent_complete, 0)}</dd><dd className="mt-2"><PlanBar done={n.percent_complete || 0} plan={plan} behind={behind} /></dd>{plan !== null && plan !== undefined && <dd className="mt-1.5 text-[13.5px] text-muted">Plan for today: {pct(plan, 0)}</dd>}</div>
          <div className={cell}><dt className="text-[14px] text-muted">Contract value</dt><dd className={big}>{c(n.contract_value)}</dd>{n.approved_variations > 0 && <dd className="mt-1 text-[13.5px] text-muted">with {c(n.approved_variations)} extra work</dd>}</div>
          <div className={cell}><dt className="text-[14px] text-muted">Billed so far</dt><dd className={big}>{c(n.billed)}</dd><dd className="mt-1 text-[13.5px] text-muted">Received {c(n.received)}</dd></div>
          {n.forecast_margin !== undefined
            ? <div className={cell}><dt className="text-[14px] text-muted">Likely profit</dt><dd className={cn(big, n.forecast_margin_pct < 8 && "text-bad")}>{n.forecast_margin_pct === null ? "—" : pct(n.forecast_margin_pct, 0)}</dd><dd className="mt-1 text-[13.5px] text-muted">{c(n.forecast_margin)}</dd></div>
            : <div className={cell}><dt className="text-[14px] text-muted">Retention held</dt><dd className={big}>{c(n.retention_held)}</dd></div>}
        </dl>
        {n.actual_cost !== undefined && (
          <div className="border-t border-edge bg-surface">
            <button type="button" aria-expanded={more} onClick={() => setMore((x) => !x)} className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-[14.5px] text-cable hover:bg-canvas"><ChevronDown className={cn("h-4 w-4 text-muted transition-transform", !more && "-rotate-90")} aria-hidden="true" />How the profit is worked out</button>
            {more && (
              <dl className="grid gap-x-8 px-4 pb-4 text-[15px] sm:grid-cols-2">
                {[["Contract value with extra work", n.contract_value], ["Budget", n.budget], ["Spent so far", n.actual_cost], ["Material", n.cost_breakup?.material, 1], ["Subcontractors", n.cost_breakup?.subcontract, 1], ["Labour", n.cost_breakup?.labour, 1], ["Hire", n.cost_breakup?.hire, 1], ["Expenses", n.cost_breakup?.expenses, 1],
                  ["Still to spend (estimate)", n.cost_to_complete], ["Ordered from vendors", n.committed], ["Value of the work done", n.earned_value], [n.over_under_billed < 0 ? "Done but not billed" : "Billed ahead of the work", Math.abs(n.over_under_billed || 0)], ["Retention held by the client", n.retention_held]]
                  .map(([l, v, sub]) => <div key={l} className="flex items-baseline justify-between gap-4 border-b border-edge py-1.5"><dt className={cn(sub ? "pl-4 text-muted" : "")}>{l}</dt><dd className="tabular">{inr(v, { noPaise: true })}</dd></div>)}
              </dl>
            )}
          </div>
        )}
      </section>
      <div className="grid items-start gap-5 lg:grid-cols-[1.35fr_1fr]">
        <ChartPanel title="Progress against the plan" kind="line" rows={data.s_curve} max={100} fmt={(v) => `${num(v)}%`} short={(v) => `${v}%`} empty="Add milestones with dates to see the plan here."
          series={[{ key: "actual", label: "Done", color: 1 }, { key: "planned", label: "Plan", color: 3, dashed: true }]} />
        <Panel title="Open now" bodyClass="p-0">
          {!open.length ? <p className="px-4 py-6 text-sm text-muted">Nothing is open on this project.</p> : (
            <ul className="divide-y divide-edge">{open.map(([k, v]) => <li key={k}><button type="button" onClick={() => setTab(OPEN[k]?.[1] || "site")} className="flex min-h-11 w-full items-center gap-3 px-4 text-left text-[15px] hover:bg-canvas"><span className="min-w-0 flex-1">{OPEN[k]?.[0] || k}</span><span className="font-semibold tabular">{v}</span><ChevronRight className="h-4 w-4 text-muted" aria-hidden="true" /></button></li>)}</ul>
          )}
        </Panel>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title="Coming up" bodyClass="p-0">
          <ul className="divide-y divide-edge">
            {!data.upcoming.length && <li className="px-4 py-6 text-sm text-muted">No milestones are open.</li>}
            {data.upcoming.slice(0, 4).map((m) => <li key={m.id}><Link to={`/erp/e/milestones/${m.id}`} className="flex min-h-11 items-center justify-between gap-3 px-4 py-2 text-[15px] hover:bg-canvas"><span className="min-w-0 truncate">{m.name}</span><span className={cn("shrink-0 text-[14px] tabular", m.planned_end < todayIST() ? "font-semibold text-bad" : "text-muted")}>{fmtDate(m.planned_end)}</span></Link></li>)}
          </ul>
        </Panel>
        <Panel title="Latest daily reports" bodyClass="p-0">
          <ul className="divide-y divide-edge">
            {!data.dprs.length && <li className="px-4 py-6 text-sm text-muted">No reports yet.</li>}
            {data.dprs.slice(0, 4).map((x) => <li key={x.id}><Link to={`/erp/e/dprs/${x.id}`} className="flex min-h-11 items-center gap-3 px-4 py-2 text-[15px] hover:bg-canvas"><span className="w-[92px] shrink-0 text-[14px] text-muted tabular">{fmtDate(x.date)}</span><span className="min-w-0 truncate">{Array.isArray(x.work_done) ? x.work_done.map((w) => w.description).filter(Boolean).join("; ") || "—" : x.work_done || x.summary || "—"}</span></Link></li>)}
          </ul>
        </Panel>
      </div>
    </>
  );
}

function ScheduleTab({ doc }) {
  const { meta } = useAuth();
  const { data } = useApi(`/projects/${doc.id}/gantt`);
  if (!data) return <Skeleton className="h-48" />;
  const canAdd = (meta.entities.milestones?.perm || "").includes("w");
  const add = canAdd && <Button as={Link} to={`/erp/e/milestones?new=1&project_id=${doc.id}`} variant="outline">New milestone</Button>;
  if (!data.length) return <div className="rounded-xl border border-edge bg-surface px-4 py-12 text-center"><p className="font-medium">No milestones yet</p><p className="mt-1 text-sm text-muted">Add the main steps of the job with their dates. The plan and the progress line come from them.</p><div className="mt-4">{add}</div></div>;
  const start = Math.min(...data.map((m) => +new Date(m.planned_start || doc.start_date)));
  const end = Math.max(...data.map((m) => +new Date(m.planned_end || doc.end_date)));
  const span = Math.max(1, end - start);
  const today = +new Date(todayIST());
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3"><SwipeHint /><span className="ml-auto">{add}</span></div>
      <div data-hscroll="" className="overflow-x-auto rounded-xl border border-edge bg-surface p-4">
        <div className="relative min-w-[640px] space-y-2">
          {today >= start && today <= end && <div className="absolute bottom-0 top-0 z-10 w-0.5 bg-signal" style={{ left: `calc(200px + (100% - 200px) * ${(today - start) / span})` }} title="Today" />}
          {data.map((m) => {
            const s = +new Date(m.planned_start); const e = +new Date(m.planned_end);
            const late = m.status !== "done" && m.planned_end < todayIST();
            return (
              <div key={m.id} className="grid grid-cols-[200px_1fr] items-center gap-0 text-[14.5px]">
                <Link to={`/erp/e/milestones/${m.id}`} className="truncate pr-3 hover:underline [@media(pointer:coarse)]:py-2.5">{m.wbs ? `${m.wbs}. ` : ""}{m.name}</Link>
                <div className="relative h-6 rounded bg-canvas" title={`${fmtDate(m.planned_start)} to ${fmtDate(m.planned_end)}, ${pct(m.percent, 0)} done`}>
                  <div className={cn("absolute top-0 h-6 overflow-hidden rounded", late ? "bg-bad/20" : "bg-fg/15")} style={{ left: `${((s - start) / span) * 100}%`, width: `${Math.max(1.5, ((e - s) / span) * 100)}%` }}>
                    <div className={cn("h-full", late ? "bg-bad" : m.status === "done" ? "bg-good" : "bg-ink")} style={{ width: `${m.percent || 0}%` }} />
                  </div>
                </div>
              </div>
            );
          })}
          <div className="grid grid-cols-[200px_1fr] pt-1 text-xs text-muted"><span /><span className="flex justify-between"><span>{fmtDate(new Date(start).toISOString().slice(0, 10))}</span><span>{fmtDate(new Date(end).toISOString().slice(0, 10))}</span></span></div>
        </div>
      </div>
      <p className="mt-2 text-[13.5px] text-muted">Dark: work done. Green: finished. Red: late. The yellow line is today.</p>
    </>
  );
}

function MaterialsTab({ doc }) {
  const { data } = useApi(`/projects/${doc.id}/materials`);
  if (!data) return <Skeleton className="h-48" />;
  const over = data.filter((r) => r.balance_at_site < 0);
  return (
    <div className="space-y-4">
      {over.length > 0 && <Alert tone="amber" icon={AlertTriangle} title="More was used than was sent">The daily reports used more {over.map((r) => r.name).slice(0, 2).join(" and ")} than the store sent here. Enter what went to the site under Issues & transfers.</Alert>}
      <Panel title="Material sent and used" sub="Sent to site, brought back, used (from the daily reports) and what the estimate allowed" bodyClass="p-0">
        <Table columns={[{ label: "Item", key: "name" }, { label: "Estimate", right: true, render: (r) => num(r.boq) }, { label: "Sent", right: true, render: (r) => num(r.issued) }, { label: "Brought back", right: true, render: (r) => num(r.returned) },
          { label: "Used", right: true, render: (r) => num(r.used) }, { label: "At site", right: true, render: (r) => <span className={cn(r.balance_at_site < 0 && "font-semibold text-bad")}>{num(r.balance_at_site)}</span> }, { label: "Unit", key: "unit" },
          { label: "Wastage", right: true, render: (r) => <span className={cn(r.wastage_pct > 5 && "font-semibold text-bad")}>{r.wastage_pct == null ? "—" : pct(r.wastage_pct)}</span> }]} rows={data} empty="No material sent to this site yet" />
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------ buying
function RfqExtra({ doc }) {
  const { data } = useApi(`/rfqs/${doc.id}/comparison`);
  const nav = useNavigate();
  const { can } = useAuth();
  const [busy, setBusy] = useState("");
  if (!data) return <Skeleton className="h-32" />;
  if (!data.totals.length) return <Alert tone="blue" icon={Send} title="Waiting for prices">Vendors you asked can send their price from their own login. If they told you on the phone, enter it under Vendor quotes.</Alert>;
  async function award(q) {
    setBusy(q.quote_id);
    try { const po = (await api.post(`/rfqs/${doc.id}/award`, { quote_id: q.quote_id })).data; toast.success(`Purchase order ${po.code} ready to check`); nav(`/erp/e/purchase_orders/${po.id}`); } catch (ex) { toast.error(errMsg(ex)); } finally { setBusy(""); }
  }
  const freight = data.totals.some((t) => t.freight);
  return (
    <Panel title="Prices side by side" sub="The lowest price for each item is green" bodyClass="p-0">
      {data.totals.length > 1 && <SwipeHint className="px-4 pt-3">Swipe sideways to compare every vendor</SwipeHint>}
      <div data-hscroll="" className="overflow-x-auto">
        <table className="w-full text-[15px]">
          <thead className="border-b border-edge text-left text-[13.5px] text-muted">
            <tr><th className="px-4 py-2 font-medium">Item</th><th className="px-3 py-2 text-right font-medium">Qty</th>{data.totals.map((t) => <th key={t.quote_id} className="px-3 py-2 text-right font-medium text-fg">{t.vendor}{t.rank === "L1" && <Badge tone="green" className="ml-1.5">Lowest</Badge>}{t.missing > 0 && <Badge tone="amber" className="ml-1.5">{t.missing} not quoted</Badge>}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-edge">
            {data.rows.map((r) => (
              <tr key={r.line}><td className="px-4 py-2">{r.description}</td><td className="whitespace-nowrap px-3 py-2 text-right tabular">{num(r.qty)} {r.unit}</td>
                {data.totals.map((t, i) => { const c = r.quotes.filter((x) => x.vendor_id === t.vendor_id)[data.totals.slice(0, i).filter((x) => x.vendor_id === t.vendor_id).length] || r.quotes.find((x) => x.vendor_id === t.vendor_id) || {}; return <td key={t.quote_id} className={cn("px-3 py-2 text-right tabular", c.lowest && "bg-good/10 font-semibold text-good")}>{c.rate ? inr(c.rate) : <span className="font-normal text-muted">not quoted</span>}{c.make ? <span className="block text-[13px] font-normal text-muted">{c.make}</span> : null}</td>; })}
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-edge">
            {freight && <tr className="text-[14px] text-muted"><td className="px-4 pt-2" colSpan={2}>Transport</td>{data.totals.map((t) => <td key={t.quote_id} className="px-3 pt-2 text-right tabular">{t.freight ? inr(t.freight) : "—"}</td>)}</tr>}
            <tr className="font-semibold"><td className="px-4 py-2" colSpan={2}>Total before GST</td>{data.totals.map((t) => <td key={t.quote_id} className="px-3 py-2 text-right tabular">{inr(t.total)}</td>)}</tr>
            <tr className="text-[13.5px] text-muted"><td className="px-4 py-1" colSpan={2}>Payment, price valid until</td>{data.totals.map((t) => <td key={t.quote_id} className="px-3 py-1 text-right">{t.payment_terms || "—"}, {fmtDate(t.valid_until)}</td>)}</tr>
            {doc.status !== "closed" && can("procurement", "w") && <tr><td colSpan={2} />{data.totals.map((t) => <td key={t.quote_id} className="px-3 py-3 text-right"><Button size="sm" variant={t.rank === "L1" ? "primary" : "outline"} loading={busy === t.quote_id} onClick={() => award(t)}>Order from them</Button></td>)}</tr>}
          </tfoot>
        </table>
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ money
function InvoiceExtra({ doc }) {
  const [qr, setQr] = useState(null);
  if (!["issued", "part_paid"].includes(doc.status) || !(doc.balance > 0)) return null;
  const late = doc.due_date && doc.due_date < todayIST();
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-xl border border-edge bg-surface p-4" aria-label="Still to come">
      <div className="min-w-0 flex-1"><p className="text-[14px] text-muted">Still to come from the client</p><p className="font-display text-[26px] font-semibold leading-tight">{inr(doc.balance)}</p>{doc.due_date && <p className={cn("text-[14px]", late ? "font-semibold text-bad" : "text-muted")}>{late ? "Was due" : "Due"} {fmtDate(doc.due_date)}</p>}</div>
      <Button variant="outline" onClick={async () => { try { setQr((await api.get(`/finance/upi/${doc.id}`)).data); } catch (ex) { toast.error(errMsg(ex)); } }}><QrCode className="h-4 w-4" />Show UPI QR</Button>
      <Dialog open={!!qr} onOpenChange={(x) => !x && setQr(null)} title={`Pay ${inr(qr?.amount)}`} description="Scan with any UPI app">
        {qr && <div className="space-y-3 text-center"><div className="mx-auto w-56 rounded-lg bg-white p-2 [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: qr.qr_svg }} /><p className="break-all text-xs text-muted">{qr.upi_uri}</p>{qr.bank_details && <p className="text-sm">{qr.bank_details}</p>}</div>}
      </Dialog>
    </section>
  );
}

function PartnerExtra({ doc }) {
  const { data } = useApi(`/crm/partners/${doc.id}/statement`);
  if (!data) return null;
  return (
    <Panel title="Leads they sent and what we owe them" bodyClass="p-0">
      <Table dense columns={[{ label: "Lead", render: (r) => <Link to={`/erp/e/leads/${r.id}`} className="tap hover:underline">{r.name || r.code}</Link> }, { label: "Stage", render: (r) => (r.stage || "").replace(/_/g, " ") }, { label: "Value", right: true, render: (r) => inr(r.value) }, { label: "Commission", right: true, render: (r) => inr(r.commission) }]}
        rows={data.rows || data.referrals || []} empty="No leads from them yet" foot={["Total", "", "", inr(data.commission_total || data.total)]} />
    </Panel>
  );
}

// Everybody's pay for the month, with a payslip for each
function PayrollExtra({ doc }) {
  const rows = doc.lines || [];
  if (!rows.length || rows[0].net === undefined) return null; // pay is hidden from this person
  const cuts = (r) => ["pf", "esi", "pt", "tds", "advance"].reduce((a, k) => a + (Number(r[k]) || 0), 0);
  const slip = (r) => openFile(`/hr/payslip/${doc.id}?employee_id=${r.employee_id}`, { name: `payslip-${doc.month}.pdf`, type: "application/pdf", kind: "payslip" });
  const why = (r) => [["PF", r.pf], ["ESI", r.esi], ["professional tax", r.pt], ["income tax", r.tds], ["advance", r.advance]].filter(([, v]) => Number(v)).map(([k, v]) => `${k} ${inr(v)}`).join(", ");
  return (
    <Panel title="Pay for the month" bodyClass="p-0" tour="payslips">
      <Table columns={[
        { label: "Name", render: (r) => <span className="font-medium">{doc._refs?.employees?.[r.employee_id] || "—"}</span> }, { label: "Days paid", right: true, render: (r) => num(r.days_paid) },
        { label: "Salary", right: true, render: (r) => inr(r.gross) }, { label: "Taken off", right: true, render: (r) => <span title={why(r)}>{cuts(r) ? inr(cuts(r)) : "—"}</span> }, { label: "To pay", right: true, render: (r) => <span className="font-semibold">{inr(r.net)}</span> },
        { label: "", right: true, render: (r) => <Button size="sm" variant="ghost" onClick={() => slip(r)}><FileText className="h-4 w-4" />Payslip</Button> },
      ]} rows={rows.map((r, i) => ({ ...r, id: r.employee_id || i }))} foot={["Total", "", inr(doc.gross_total), inr(rows.reduce((a, r) => a + cuts(r), 0)), inr(doc.net_total), ""]} />
    </Panel>
  );
}
// line tables a panel above already shows better
export const OWN_LINES = { payroll_runs: ["lines"] };

export const DETAIL_EXTRAS = { leads: LeadExtra, projects: ProjectExtra, rfqs: RfqExtra, invoices: InvoiceExtra, partners: PartnerExtra, payroll_runs: PayrollExtra };
// in: the group of tabs a panel belongs to ("@key" in EntityDetail's GROUPS); without it the panel is a tab of its own
export const DETAIL_TABS = {
  projects: [{ key: "schedule", label: "Schedule", C: ScheduleTab, covers: ["milestones"], can: (meta) => !!meta.entities.milestones }, { key: "materials", label: "Sent and used", in: true, C: MaterialsTab, can: (meta) => !!meta.entities.material_moves }],
};
export { optionsFor };
