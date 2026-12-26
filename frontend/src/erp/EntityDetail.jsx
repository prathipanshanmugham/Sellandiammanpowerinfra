// One record: where it stands, the next step as one yellow button, its details, and the lists that belong to it.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Pencil, Plus, FileText, Trash2, History, Clock, XCircle, ShieldAlert, ArrowLeft, Check, ChevronDown, ArrowRightLeft } from "lucide-react";
import { api, errMsg, openFile, useMedia } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, lower } from "@/lib/utils";
import { fmtDateTime, ago, num } from "@/lib/format";
import { Button, Badge, Tabs, TabPanel, Skeleton, Empty, Alert, Dialog, Field, Textarea, Confirm, Sheet, Menu, MenuTrigger, MenuContent, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/kit";
import { toast } from "sonner";
import { useApi, useInvalidate, groupFields, namesOf, visibleField, stateOf, statusField, can, isLocked, fieldOf } from "./lib";
import { FieldValue, FieldInput, useRefCache, cleanForSave } from "./fields";
import { EntityFormSheet } from "./EntityForm";
import { EntityList } from "./EntityList";
import { PageHead, usePageTitle } from "./ui";
import { ConvertDialog, DETAIL_EXTRAS, DETAIL_TABS, OWN_LINES, StageDialog } from "./extras";
import { usePageKeys, remember, FINE } from "./keys";
import { pathOf } from "./guide";
import { stepsFor } from "./flow";

const WIDE = ["textarea", "markdown", "lines", "files", "json"];
// small records that need nothing more after saving: the person stays where he was
const STAY = new Set(["activities", "contacts", "receipts", "expenses", "advances", "leaves", "trips", "tasks", "dprs", "credit_notes"]);
const none = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);

// Long rows of tabs, gathered into a few. A list that isn't named here gets its own tab.
const GROUPS = {
  projects: [["Site", ["dprs", "labour_attendance", "mb_entries", "hindrances", "snags", "rfis", "variations", "handovers"]],
    ["Materials", ["@materials", "purchase_requests", "rfqs", "purchase_orders", "grns", "material_moves", "cable_drums", "serial_items", "stores", "tools", "hires", "trips"]],
    ["Bills", ["ra_bills", "invoices", "vendor_bills", "work_orders", "sc_bills", "expenses", "bank_guarantees", "bank_accounts"]],
    ["Quality & safety", ["inspections", "test_reports", "ncrs", "permits", "toolbox_talks", "incidents", "ppe_issues", "hse_manhours"]],
    ["Papers", ["liaisons", "drawings", "documents", "installed_assets", "tasks"]]],
  accounts: [["Sales", ["boqs", "proposals", "surveys", "activities"]], ["Work", ["projects", "liaisons", "installed_assets"]], ["Money", ["invoices", "receipts"]],
    ["Service", ["tickets", "pm_jobs", "amc_contracts"]], ["People & papers", ["contacts", "documents"]]],
  vendors: [["Orders", ["purchase_orders", "work_orders", "rate_contracts", "vendor_quotes", "hires"]], ["Received", ["grns"]], ["Bills & payments", ["vendor_bills", "sc_bills", "vendor_payments"]], ["Workers", ["workers"]]],
};

export default function EntityDetailPage() {
  const { key, id } = useParams();
  return <EntityDetail key={`${key}/${id}`} entityKey={key} id={id} />;
}

export function EntityDetail({ entityKey, id }) {
  const { meta, user } = useAuth();
  const e = meta?.entities?.[entityKey];
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const { data: doc, isLoading, error, refetch } = useApi(e ? `/e/${entityKey}/${id}` : null, null, { keep: false });
  const hasLists = (e?.children || []).some((c) => meta.entities[c.entity]);
  const { data: counts } = useApi(hasLists ? `/e/${entityKey}/${id}/children` : null);
  const [edit, setEdit] = useState(false);
  const [act, setAct] = useState(null);
  const [ask, setAsk] = useState(null); // "convert" or { stage }
  const [adding, setAdding] = useState(null); // a new record of another kind, filled in from this one
  const [del, setDel] = useState(false);
  const [past, setPast] = useState(false);
  const invalidate = useInvalidate();
  const tab = sp.get("tab") || "details";
  const setTab = (t) => { const n = new URLSearchParams(sp); if (t === "details") n.delete("tab"); else n.set("tab", t); setSp(n, { replace: true }); };
  const { main: title, under } = doc && e ? namesOf(meta, e, doc, doc._refs) : { main: "", under: "" };
  usePageTitle(title || e?.label);
  const fine = useMedia(FINE);
  // for "Opened last" in search
  useEffect(() => { if (doc?.id && title && e) remember(user?.id, { to: `/erp/e/${entityKey}/${id}`, label: title, sub: [e.label, doc.code].filter(Boolean).join(" "), icon: e.icon }); }, [doc?.id, title]); // eslint-disable-line react-hooks/exhaustive-deps
  // keyboard: E to edit, [ and ] for the previous / next section
  const keys = useRef({});
  const call = (k) => (ev) => (keys.current[k] ? keys.current[k](ev) : false);
  usePageKeys({ e: call("e"), "[": call("["), "]": call("]") });
  if (!meta || isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-1/2" /><Skeleton className="h-72" /></div>;
  if (!e) return <Empty title="This isn't part of your work" text="Ask your administrator if you need it." className="py-24" />;
  if (error) return <div className="py-16"><Alert tone="red" title="Couldn't open this record">{errMsg(error)}</Alert><Button as={Link} to={`/erp/e/${entityKey}`} variant="outline" className="mt-4"><ArrowLeft className="h-4 w-4" />Back to {lower(e.plural)}</Button></div>;
  const sf = statusField(e);
  const st = sf ? stateOf(e, doc[sf]) : null;
  const locked = isLocked(e, doc);
  const appr = doc._approval;
  const Extra = DETAIL_EXTRAS[entityKey];
  const refresh = () => { refetch(); invalidate(`/e/${entityKey}`); invalidate("/dashboard"); invalidate("/counts"); invalidate("/projects/"); invalidate("/approvals"); };

  async function run(a, body = {}) {
    try {
      const { data: out } = await api.post(`/e/${entityKey}/${id}/action/${a.key}`, body);
      const now = sf && out[sf] !== doc[sf] ? stateOf(e, out[sf])?.label : "";
      toast.success(a.key === "submit" ? (out[sf] === "approved" ? "Approved" : "Sent for approval") : now ? `Now: ${lower(now)}` : `${a.label}: done`);
      setAct(null);
      refresh();
      if (out._open) nav(`/erp/e/${out._open.entity}/${out._open.id}`);
    } catch (ex) { toast.error(errMsg(ex)); throw ex; }
  }
  async function setStatus(v, extra = {}) {
    try {
      if (entityKey === "leads") {
        if ((v === "lost" && !extra.lost_reason) || (v === "on_hold" && !extra.hold_until)) { setAsk({ stage: v }); return; }
        await api.post(`/crm/leads/${id}/move`, { stage: v, ...extra });
      } else await api.patch(`/e/${entityKey}/${id}`, { [sf]: v });
      toast.success(`Now: ${lower(stateOf(e, v)?.label || v)}`);
      setAsk(null);
      refresh();
    } catch (ex) { toast.error(errMsg(ex)); }
  }
  const DO = {
    convert: () => setAsk("convert"),
    ra_from_mb: async () => { const r = await api.post(`/projects/${id}/ra-from-mb`, {}); toast.success(`RA bill ${r.data.code || ""} ready to check`); nav(`/erp/e/ra_bills/${r.data.id}`); },
    to_rfq: async () => { const r = await api.post(`/purchase_requests/${id}/to-rfq`, {}); toast.success("Choose the vendors to ask"); nav(`/erp/e/rfqs/${r.data.id}`); },
    approve: async () => { await api.post(`/approvals/${appr.id}/decide`, { decision: "approve" }); toast.success("Approved"); refresh(); },
    reject: () => setAsk("reject"),
    handover_pack: () => openFile(`/projects/${id}/handover-pack.pdf`, { name: `handover-${doc.code}.pdf`, type: "application/pdf", kind: "handover-pack" }),
  };
  function take(s) {
    if (!s) return undefined;
    if (s.add) return setAdding(s);
    if (s.go) return nav(s.go);
    if (s.do) return Promise.resolve().then(DO[s.do]).catch((ex) => toast.error(errMsg(ex)));
    if (s.set) return setStatus(s.set);
    return s.confirm || s.reason || s.need?.length || s.ask?.length ? setAct(s) : run(s).catch(() => {});
  }
  const mine = appr?.status === "pending" && appr.can_decide; // it waits for this person's yes or no
  const steps = mine ? { ...stepsFor(e, doc, meta, sf), main: { do: "approve", label: "Approve" }, second: { do: "reject", label: "Reject" } } : stepsFor(e, doc, meta, sf);
  const canEdit = can(e, "w") && !locked && !e.readonly;
  // a plain status (no approval, no actions) can be moved to any stage by hand
  const movable = canEdit && sf && !e.approval && !e.actions;
  const tabs = buildTabs(e, meta, user, counts);
  const at = Math.max(0, tabs.findIndex((t) => t.value === tab));
  keys.current = {
    e: canEdit ? () => setEdit(true) : null,
    "[": at > 0 ? () => setTab(tabs[at - 1].value) : null,
    "]": at < tabs.length - 1 ? () => setTab(tabs[at + 1].value) : null,
  };
  const tell = { doc, e, refresh, setTab, take };
  const big = "min-h-11 px-5 text-[15px]";
  return (
    <div className="pb-6">
      <PageHead back={[`/erp/e/${entityKey}`, `← ${e.plural}`]} title={title}
        actions={<>
          {steps.main && <Button data-tour="next-step" size="lg" className={big} onClick={() => take(steps.main)}>{steps.main.label}</Button>}
          {steps.second && <Button variant="outline" size="lg" className={big} onClick={() => take(steps.second)}>{steps.second.label}</Button>}
          {canEdit && <Button data-tour="edit" variant="outline" size="lg" className={cn(big, "px-4")} onClick={() => setEdit(true)} title={fine ? "Edit (E)" : undefined}><Pencil className="h-4 w-4" />Edit</Button>}
          <Menu>
            <MenuTrigger asChild><Button data-tour="record-more" variant="outline" size="lg" className={cn(big, "px-3.5")}>More<ChevronDown className="h-4 w-4" /></Button></MenuTrigger>
            <MenuContent className="max-h-[70vh] min-w-[230px] overflow-y-auto">
              {steps.also.map((a) => <MenuItem key={a.label} onSelect={() => take(a)}>{a.do ? <ArrowRightLeft className="h-4 w-4" /> : <Plus className="h-4 w-4" />}{a.label}</MenuItem>)}
              {steps.also.length > 0 && <MenuSeparator />}
              {steps.rest.map((a) => <MenuItem key={a.key || a.label} onSelect={() => take(a)} danger={/cancel|reject|void/i.test(a.key || "")}><ArrowRightLeft className="h-4 w-4" />{a.label}</MenuItem>)}
              {steps.rest.length > 0 && <MenuSeparator />}
              <MenuItem onSelect={() => openFile(`/e/${entityKey}/${id}/pdf`, { name: `${doc.code || entityKey}.pdf`, type: "application/pdf", kind: entityKey })}><FileText className="h-4 w-4" />Open as PDF</MenuItem>
              <MenuItem onSelect={() => setPast(true)}><History className="h-4 w-4" />Who changed what</MenuItem>
              {can(e, "d") && <><MenuSeparator /><MenuItem danger onSelect={() => setDel(true)}><Trash2 className="h-4 w-4" />Delete</MenuItem></>}
            </MenuContent>
          </Menu>
        </>}>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-muted">
          <span>{e.label} <span className="tabular">{under}</span></span>
          {doc.branch_id && doc._refs?.branches?.[doc.branch_id] && <span>{doc._refs.branches[doc.branch_id].replace("Head office — ", "")}</span>}
          {locked && <span>{st?.label || "Finished"}, so it can't be edited</span>}
        </p>
      </PageHead>

      {sf && <Stage e={e} value={doc[sf]} st={st} onMove={movable ? setStatus : null} />}

      {appr && appr.status === "pending" && (
        <Alert tone="amber" icon={Clock} className="mb-4" title="Waiting for approval">
          {mine ? `You can approve or reject this${appr.amount ? ` (₹${num(appr.amount, 0)})` : ""}. It was sent ${ago(appr.created_at)}.` : `Sent ${ago(appr.created_at)} to ${appr.approver_roles?.map((r) => meta.roles.find((x) => x.value === r)?.label || r).join(" or ")}${appr.amount ? ` for ₹${num(appr.amount, 0)}` : ""}.`}
        </Alert>
      )}
      {appr && appr.status === "rejected" && ["rejected", "draft"].includes(doc[sf]) && <Alert tone="red" icon={XCircle} className="mb-4" title="Rejected">{appr.reason || doc.decision_note}. Change it and send it again.</Alert>}
      {doc.status_reason && <Alert tone="gray" icon={ShieldAlert} className="mb-4">Reason: {doc.status_reason}</Alert>}

      {tabs.length === 1 ? <Overview Extra={Extra} {...tell} /> : (
        <Tabs value={tabs[at].value} onValueChange={setTab} tabs={tabs}>
          <TabPanel value="details"><Overview Extra={Extra} {...tell} /></TabPanel>
          {tabs.slice(1).map((t) => <TabPanel key={t.value} value={t.value}>{tabs[at].value === t.value && <Lists t={t} id={id} doc={doc} e={e} counts={counts} refresh={refresh} />}</TabPanel>)}
        </Tabs>
      )}

      <EntityFormSheet open={edit} onOpenChange={setEdit} entityKey={entityKey} record={doc} onSaved={() => { setEdit(false); refresh(); }} />
      {adding && (
        <EntityFormSheet open onOpenChange={() => setAdding(null)} entityKey={adding.add} initial={Object.fromEntries(Object.entries(adding.values).filter(([k, v]) => v && meta.entities[adding.add].fields.some((f) => f.k === k)))}
          onSaved={(d) => { setAdding(null); refetch(); invalidate(); if (!STAY.has(adding.add) && (meta.entities[adding.add].perm || "").includes("r")) nav(`/erp/e/${adding.add}/${d.id}`); }} />
      )}
      <ActionDialog a={act} e={e} doc={doc} onClose={() => setAct(null)} onRun={run} />
      {ask === "convert" && <ConvertDialog open onClose={() => setAsk(null)} lead={entityKey === "leads" ? doc : null} leadId={doc.lead_id} onDone={(r) => { setAsk(null); refresh(); if (r.project_id) nav(`/erp/e/projects/${r.project_id}`); }} />}
      <Confirm open={ask === "reject"} onOpenChange={(v) => !v && setAsk(null)} title={`Reject: ${title}`} text="The person who asked sees your reason." tone="danger" confirmLabel="Reject" reason reasonLabel="Why are you rejecting it?"
        onConfirm={async (reason) => { try { await api.post(`/approvals/${appr.id}/decide`, { decision: "reject", reason }); toast.success("Rejected"); setAsk(null); refresh(); } catch (ex) { toast.error(errMsg(ex)); } }} />
      {ask?.stage && <StageDialog stage={ask.stage} onClose={() => setAsk(null)} onSave={(v) => setStatus(ask.stage, v)} />}
      <Sheet open={past} onOpenChange={setPast} title="Who changed what" description={title} className="sm:max-w-md">{past && <HistoryList entityKey={entityKey} id={id} />}</Sheet>
      <Confirm open={del} onOpenChange={setDel} title={`Delete this ${lower(e.label)}?`} text="It leaves the lists. The activity log keeps a record." tone="danger" confirmLabel="Delete" reason
        onConfirm={async (reason) => { try { await api.delete(`/e/${entityKey}/${id}`, { params: { reason } }); toast.success("Deleted"); invalidate(`/e/${entityKey}`); nav(`/erp/e/${entityKey}`); } catch (ex) { toast.error(errMsg(ex)); } }} />
    </div>
  );
}

// ------------------------------------------------------------------ where it stands
// One line and a bar on every screen size: "Step 3 of 7: Approved. Next: sent to vendor". A state off the main path
// (lost, on hold, rejected…) shows as a label with no bar.
export function Stage({ e, value, st, onMove }) {
  const path = pathOf(e.key, value);
  const states = e.status?.states || [];
  if (!value) return null;
  const label = (v) => states.find((x) => x.value === v)?.label || String(v).replace(/_/g, " ");
  const at = path ? path.indexOf(value) : -1;
  const next = at >= 0 && at < path.length - 1 ? label(path[at + 1]) : null;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-edge bg-surface px-4 py-3" data-tour="stage">
      <div className="min-w-0 flex-[1_1_240px]">
        <p className="text-[15px]">
          {at >= 0 && path.length > 2 && <span className="text-muted">Step {at + 1} of {path.length}: </span>}
          <span className="font-semibold">{label(value)}</span>
          {next ? <span className="text-muted">. Next: {lower(next)}</span> : at >= 0 ? <Check className="ml-1.5 inline h-4 w-4 align-[-3px] text-good" aria-label="Complete" /> : st && !path ? null : null}
        </p>
        {at >= 0 && path.length > 1 && (
          <span className="mt-2 flex gap-1" aria-hidden="true">{path.map((v, i) => <span key={v} className={cn("h-1.5 flex-1 rounded-full", at === path.length - 1 ? "bg-good" : i < at ? "bg-ink" : i === at ? "bg-signal" : "bg-fg/[.09]")} title={label(v)} />)}</span>
        )}
      </div>
      {onMove && (
        <Menu>
          <MenuTrigger asChild><Button variant="outline" data-tour="move-to">Move to<ChevronDown className="h-4 w-4" /></Button></MenuTrigger>
          <MenuContent className="max-h-[60vh] overflow-y-auto"><MenuLabel>Choose where it stands now</MenuLabel>{states.map((s) => <MenuItem key={s.value} disabled={s.value === value} onSelect={() => onMove(s.value)}><Badge tone={s.tone} dot>{s.label}</Badge></MenuItem>)}</MenuContent>
        </Menu>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ tabs
function buildTabs(e, meta, user, counts) {
  const own = (DETAIL_TABS[e.key] || []).filter((t) => !t.can || t.can(meta, user));
  const kids = (e.children || []).filter((c) => meta.entities[c.entity] && !own.some((t) => t.covers?.includes(c.entity)));
  const out = [{ value: "details", label: "Overview" }, ...own.filter((t) => !t.in).map((t) => ({ value: t.key, label: t.label, own: t }))];
  const plan = kids.length > 5 ? GROUPS[e.key] : null;
  const used = new Set();
  const part = (k) => { const o = own.find((t) => t.in && `@${t.key}` === k); if (o) return { key: k, label: o.label, own: o }; const c = kids.find((x) => x.entity === k); if (!c) return null; used.add(k); return { key: k, label: c.label, field: c.field }; };
  for (const [name, ks] of plan || []) {
    const parts = ks.map(part).filter(Boolean);
    const n = parts.length <= 5 && parts.reduce((a, x) => a + (counts?.[x.key] || 0), 0);
    if (parts.length) out.push({ value: name.toLowerCase().replace(/[^a-z]+/g, "-"), label: name, parts, count: n || undefined });
  }
  kids.filter((c) => !used.has(c.entity)).forEach((c) => out.push({ value: c.entity, label: c.label, parts: [part(c.entity)], count: counts?.[c.entity] || undefined }));
  return out;
}

// The lists of one tab, with a small switch between them. The ones with something in them come first.
function Lists({ t, id, doc, e, counts, refresh }) {
  const [pick, setPick] = useState(null);
  const parts = useMemo(() => {
    const list = t.parts || [];
    if (!counts || list.length < 3) return list;
    const n = (p) => (p.own ? 1 : counts[p.key] ? 1 : 0);
    return [...list].sort((a, b) => n(b) - n(a));
  }, [t, counts]);
  if (t.own) return <t.own.C doc={doc} e={e} refresh={refresh} />;
  const cur = parts.find((p) => p.key === pick) || parts[0];
  return (
    <div>
      {parts.length > 1 && (
        <>
          <label className="mb-3 block sm:hidden"><span className="sr-only">Which list</span>
            <span className="relative block"><select value={cur.key} onChange={(ev) => setPick(ev.target.value)} className="h-11 w-full appearance-none rounded-md border border-edge bg-surface px-3 pr-9 text-[16px] font-semibold">{parts.map((p) => <option key={p.key} value={p.key}>{p.label}{counts?.[p.key] ? ` (${counts[p.key]})` : ""}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /></span></label>
          <div className="mb-4 hidden flex-wrap gap-1.5 sm:flex" role="group" aria-label="Which list">
            {parts.map((p) => {
              const n = counts?.[p.key];
              return <button key={p.key} type="button" aria-pressed={p === cur} onClick={() => setPick(p.key)} className={cn("min-h-9 rounded-md px-3 text-[14.5px]", p === cur ? "bg-ink font-semibold text-white" : n || p.own ? "bg-fg/[.06] text-fg hover:bg-fg/10" : "text-muted hover:bg-fg/5")}>{p.label}{n ? <span className={cn("ml-1.5 tabular", p === cur ? "text-white/75" : "text-muted")}>{n}</span> : null}</button>;
            })}
          </div>
        </>
      )}
      {cur.own ? <cur.own.C doc={doc} e={e} refresh={refresh} /> : <EntityList key={cur.key} entityKey={cur.key} fixed={{ [cur.field]: id }} embedded />}
    </div>
  );
}

// ------------------------------------------------------------------ details
function Overview({ Extra, doc, e, refresh, setTab, take }) {
  return (
    <div className="space-y-5">
      {Extra && <Extra doc={doc} e={e} refresh={refresh} setTab={setTab} take={take} />}
      <Details e={e} doc={doc} />
    </div>
  );
}

// The same order as the form: the main boxes first, then lines and sums, the rest under "More details"
export function Details({ e, doc }) {
  const [more, setMore] = useState(false);
  const [all, setAll] = useState(false);
  const sf = statusField(e);
  const fields = e.fields.filter((f) => visibleField(f, doc) && f.k !== sf && f.k !== e.title && !(f.t === "lines" && OWN_LINES[e.key]?.includes(f.k) && doc[f.k]?.length));
  const zero = (f) => ["money", "number", "percent"].includes(f.t) && (f.calc || f.ro) && !Number(doc[f.k]);
  const filled = fields.filter((f) => !(none(doc[f.k]) || doc[f.k] === false || zero(f)));
  const lines = filled.filter((f) => f.t === "lines" && (!e.quick || e.quick.includes(f.k)));
  const sums = lines.length ? sumsOf(filled, doc) : [];
  const isSum = (f) => lines.length > 0 && f.t === "money" && (f.calc || f.ro);
  const plain = filled.filter((f) => !lines.includes(f) && !isSum(f));
  const main = e.quick ? e.quick.map((k) => plain.find((f) => f.k === k)).filter(Boolean) : plain;
  const rest = (all ? fields.filter((f) => !lines.includes(f) && !isSum(f)) : plain).filter((f) => !main.includes(f));
  const hidden = fields.length - filled.length;
  const groups = groupFields(rest);
  return (
    <section className="overflow-hidden rounded-xl border border-edge bg-surface" data-tour="details" aria-label="Details">
      {main.length > 0 && <Facts fields={main} e={e} doc={doc} />}
      {lines.map((f) => <div key={f.k} className="border-t border-edge px-4 py-4 first:border-t-0 sm:px-5"><h2 className="mb-2.5 font-sans text-[15.5px] font-semibold tracking-normal">{f.l}</h2><FieldValue f={f} v={doc[f.k]} refs={doc._refs} e={e} /></div>)}
      {sums.length > 0 && (
        <div className="border-t border-edge px-4 py-4 sm:px-5">
          <dl className="ml-auto max-w-sm space-y-1.5 text-[15.5px]">
            {sums.map((f) => <div key={f.k} className={cn("flex items-baseline justify-between gap-6", TOTAL.test(f.k) ? "text-[17px] font-semibold" : "text-fg/85")}><dt>{f.l}</dt><dd className="tabular"><FieldValue f={f} v={doc[f.k]} compact /></dd></div>)}
          </dl>
        </div>
      )}
      {(rest.length > 0 || hidden > 0) && (
        <div className="border-t border-edge">
          <button type="button" aria-expanded={more} onClick={() => setMore((x) => !x)} className="flex min-h-12 w-full items-center gap-2 px-4 text-left text-[15.5px] font-medium hover:bg-canvas sm:px-5"><ChevronDown className={cn("h-4 w-4 text-muted transition-transform", !more && "-rotate-90")} aria-hidden="true" />More details{rest.length > 0 && !all && <span className="font-normal text-muted">{rest.length}</span>}</button>
          {more && (
            <div className="divide-y divide-edge border-t border-edge">
              {groups.map((g) => <Facts key={g.group || "main"} title={groups.length > 1 ? g.group : ""} fields={g.fields} e={e} doc={doc} />)}
              <p className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-[14px] text-muted sm:px-5">
                <span>Added {fmtDateTime(doc.created_at)}{doc.created_by && doc._refs?.users?.[doc.created_by] ? ` by ${doc._refs.users[doc.created_by]}` : ""}{doc.updated_at && doc.updated_at !== doc.created_at ? `. Changed ${ago(doc.updated_at)}` : ""}</span>
                {(hidden > 0 || all) && <button type="button" onClick={() => setAll((x) => !x)} className="tap link">{all ? "Hide empty boxes" : `Show empty boxes (${hidden})`}</button>}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

const TOTAL = /^(total|net|payable|receivable|balance|net_total)$/;
// Sub-total, tax, total: without saying the same amount twice
function sumsOf(filled, doc) {
  const list = filled.filter((f) => f.t === "money" && (f.calc || f.ro));
  const split = list.some((f) => ["cgst", "igst"].includes(f.k));
  let last = null;
  return list.filter((f) => {
    if (split && f.k === "gst") return false;
    if (!TOTAL.test(f.k)) return true;
    const same = last !== null && Math.abs(Number(doc[f.k]) - last) < 0.005;
    last = Number(doc[f.k]);
    return !same;
  });
}

function Facts({ title, fields, e, doc }) {
  const narrow = fields.filter((f) => !WIDE.includes(f.t));
  const wide = fields.filter((f) => WIDE.includes(f.t));
  return (
    <div className="px-4 py-4 sm:px-5">
      {title && <h2 className="mb-3 font-sans text-[15.5px] font-semibold tracking-normal">{title}</h2>}
      {narrow.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-5 gap-y-3.5 lg:grid-cols-3">
          {narrow.map((f) => { const v = doc[f.k]; const long = typeof v === "string" && v.length > 34 && !["ref", "select", "date", "datetime"].includes(f.t); return <div key={f.k} className={cn("min-w-0", (long || f.t === "refs" || f.t === "multiselect") && "col-span-2 lg:col-span-1")}><dt className="text-[14px] text-muted">{f.l}</dt><dd className="mt-0.5 text-[15.5px] [overflow-wrap:anywhere]"><FieldValue f={f} v={v} refs={doc._refs} e={e} /></dd></div>; })}
        </dl>
      )}
      {wide.map((f, i) => <div key={f.k} className={cn((narrow.length > 0 || i > 0) && "mt-4")}><p className="mb-1 text-[14px] text-muted">{f.l}</p><div className="text-[15.5px]"><FieldValue f={f} v={doc[f.k]} refs={doc._refs} e={e} /></div></div>)}
    </div>
  );
}

// ------------------------------------------------------------------ actions that ask something first
function ActionDialog({ a, e, doc, onClose, onRun }) {
  const [body, setBody] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [refs, addRef] = useRefCache(doc?._refs);
  useEffect(() => { setBody({}); setErr(""); }, [a]);
  const need = useMemo(() => (a?.need || []).map((k) => fieldOf(e, k)).filter(Boolean), [a, e]);
  const ask = useMemo(() => (a?.ask || []).map((k) => fieldOf(e, k)).filter(Boolean), [a, e]);
  if (!a) return null;
  const val = (f) => (body[f.k] !== undefined ? body[f.k] : doc[f.k]);
  async function go() {
    const missing = need.filter((f) => none(val(f)));
    if (missing.length || (a.reason && !body.reason?.trim())) { setErr(missing.length ? `Fill in “${missing[0].l}”` : "Give a reason"); return; }
    setBusy(true); setErr("");
    try { await onRun(a, cleanForSave({ fields: [...need, ...ask].map((f) => ({ ...f, ro: false, calc: null })) }, { ...Object.fromEntries(need.map((f) => [f.k, val(f)])), ...body })); } catch { /* the message is shown */ } finally { setBusy(false); }
  }
  const box = (f, req) => <Field key={f.k} label={f.l} required={req} hint={f.help}><FieldInput f={{ ...f, ro: false, calc: null }} value={val(f)} onChange={(v) => setBody((s) => ({ ...s, [f.k]: v }))} refs={refs} onRefTitle={addRef} doc={doc} target={e.key} /></Field>;
  return (
    <Dialog open onOpenChange={(x) => { if (!x) onClose(); }} title={a.label} description={a.confirm || undefined}
      footer={<>{err && <Alert tone="red" className="mb-1 w-full py-2">{err}</Alert>}<Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={go}>{a.label}</Button></>}>
      <div className="space-y-4">
        {need.map((f) => box(f, true))}
        {ask.map((f) => box(f, false))}
        {a.reason && <Field label="Reason" required><Textarea value={body.reason || ""} onChange={(ev) => setBody((s) => ({ ...s, reason: ev.target.value }))} autoFocus /></Field>}
        {!need.length && !ask.length && !a.reason && <p className="text-[15px]">Press “{a.label}” to go ahead.</p>}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ history
const short = (x) => (x === null || x === undefined || x === "" ? "blank" : typeof x === "object" ? "…" : /^[0-9a-f-]{36}$/.test(String(x)) ? "another record" : String(x).slice(0, 40));
const ACTION_LABEL = { create: "Added", update: "Changed", delete: "Deleted", submitted: "Sent for approval", approve: "Approved", reject: "Rejected", auto_approved: "Approved automatically", needs_new_approval: "Needs approval again" };
function HistoryList({ entityKey, id }) {
  const { data, isLoading } = useApi(`/e/${entityKey}/${id}/history`);
  if (isLoading) return <Skeleton className="h-40" />;
  if (!data?.length) return <Empty title="No history yet" />;
  return (
    <ol className="relative space-y-4 border-l border-edge pl-5">
      {data.map((h) => (
        <li key={h.id} className="relative">
          <span className={cn("absolute -left-[26px] top-1 h-3 w-3 rounded-full border-2 border-surface", h.action === "reject" || h.action === "delete" ? "bg-bad" : h.action === "approve" ? "bg-good" : "bg-steel")} />
          <p className="text-[15px]"><span className="font-medium">{ACTION_LABEL[h.action] || h.action.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())}</span> by {h.user_name || "the app"}</p>
          <p className="text-[13px] text-muted tabular">{fmtDateTime(h.at)}</p>
          {h.details?.changes && <ul className="mt-1 space-y-0.5 text-[13.5px] text-muted">{Object.entries(h.details.changes).slice(0, 8).map(([k, v]) => <li key={k}><span className="font-medium text-fg/85">{k.replace(/_id$/, "").replace(/_/g, " ")}</span>{Array.isArray(v) ? <>: {short(v[0])} to {short(v[1])}</> : " changed"}</li>)}</ul>}
          {h.details?.reason && <p className="mt-1 text-[13.5px]">“{h.details.reason}”</p>}
        </li>
      ))}
    </ol>
  );
}
