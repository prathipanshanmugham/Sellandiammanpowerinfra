import { useMemo, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Plus, AlertTriangle, Clock, UserRound } from "lucide-react";
import { api, errMsg, useMedia } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { inr, num, pct, ago, fmtDate } from "@/lib/format";
import { Button, Skeleton, Select, SwipeHint } from "@/components/ui/kit";
import { toast } from "sonner";
import { useApi, useInvalidate, optLabel } from "../lib";
import { ChartPanel } from "../charts";
import { PageHead, Panel, Table, usePageTitle } from "../ui";
import { StageDialog } from "../extras";
import { ViewSwitch, leadsView } from "../EntityList";
import { Numbers } from "./Ops";

const DONE = ["won", "lost", "on_hold"];
export function Pipeline() {
  const phone = useMedia("(max-width: 767.98px)");
  return leadsView(phone) === "list" ? <Navigate to="/erp/e/leads" replace /> : <Board />;
}

function Board() {
  const { meta, can, user } = useAuth();
  const nav = useNavigate();
  const [mine, setMine] = useState(false);
  const [service, setService] = useState("");
  const { data, isLoading, refetch } = useApi("/crm/pipeline", { owner: mine ? user.id : undefined, service: service || undefined });
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const [ask, setAsk] = useState(null);
  const [ended, setEnded] = useState(false);
  const invalidate = useInvalidate();
  usePageTitle("Leads");
  const fService = meta?.entities?.leads?.fields.find((f) => f.k === "service");
  async function move(lead, stage, extra = {}) {
    if ((stage === "lost" && !extra.lost_reason) || (stage === "on_hold" && !extra.hold_until)) { setAsk({ lead, stage }); return; }
    try { await api.post(`/crm/leads/${lead.id}/move`, { stage, ...extra }); toast.success(`Now: ${meta.options.lead_stages.find((s) => s.value === stage)?.label}`); setAsk(null); refetch(); invalidate("/e/leads"); invalidate("/dashboard"); } catch (ex) { toast.error(errMsg(ex)); }
  }
  const now = new Date().toISOString();
  const cols = (data?.columns || []).filter((c) => ended || !DONE.includes(c.stage));
  const hidden = (data?.columns || []).filter((c) => DONE.includes(c.stage)).reduce((a, c) => a + c.count, 0);
  return (
    <div className="pb-6">
      <PageHead title="Leads" sub="Every enquiry, from the first call to won. Open a card to see it, or drag it to the next stage."
        actions={<><ViewSwitch now="board" />{can("crm", "w") && <Button size="lg" className="min-h-11 px-5 text-[15px]" as={Link} to="/erp/e/leads?new=1" data-tour="list-new"><Plus className="h-5 w-5" />New lead</Button>}</>} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button variant={mine ? "dark" : "outline"} aria-pressed={mine} className="h-10 text-[15px] font-medium" onClick={() => setMine((x) => !x)}><UserRound className="h-4 w-4" />Mine</Button>
        <div className="w-[200px]"><Select value={service} aria-label="Service" onChange={(e) => setService(e.target.value)} options={meta?.options?.services || []} placeholder="Every service" className="text-[15px]" /></div>
        {hidden > 0 && <button type="button" onClick={() => setEnded((x) => !x)} className="tap px-1 text-[15px] link">{ended ? "Hide won, lost and on hold" : `Show won, lost and on hold (${hidden})`}</button>}
      </div>
      {isLoading || !data ? <Skeleton className="h-96" /> : (
        <>
          <SwipeHint>Swipe sideways for every stage</SwipeHint>
          <div data-hscroll="" data-tour="board" className="scrollbar-thin -mx-3 flex gap-3 overflow-x-auto px-3 pb-4 sm:-mx-5 sm:px-5 lg:-mx-7 lg:px-7">
            {cols.map((c) => (
              <section key={c.stage} aria-label={c.label} onDragOver={(e) => { e.preventDefault(); setOver(c.stage); }} onDragLeave={() => setOver(null)}
                onDrop={(e) => { e.preventDefault(); setOver(null); if (drag && drag.stage !== c.stage) move(drag, c.stage); setDrag(null); }}
                className={cn("flex w-[264px] shrink-0 flex-col rounded-lg bg-fg/[.045]", over === c.stage && "bg-signal-soft ring-2 ring-signal")}>
                <header className="flex items-baseline justify-between gap-2 px-3 pb-1.5 pt-3"><h2 className="font-sans text-[15.5px] font-semibold tracking-normal">{c.label} <span className="font-normal text-muted tabular">{c.count}</span></h2>{c.value > 0 && <span className="text-[13.5px] text-muted tabular">{inr(c.value, { compact: true })}</span>}</header>
                <ul className="flex-1 space-y-2 px-2 pb-2">
                  {c.items.map((l) => {
                    const late = l.response_due_at && !l.first_response_at && l.response_due_at < now;
                    const follow = l.next_follow_up && l.next_follow_up.slice(0, 10) <= now.slice(0, 10);
                    return (
                      <li key={l.id} draggable={can("crm", "w")} onDragStart={() => setDrag({ ...l, stage: c.stage })} onDragEnd={() => setDrag(null)}>
                        <button type="button" onClick={() => nav(`/erp/e/leads/${l.id}`)} className={cn("block w-full rounded-md border border-edge bg-surface px-3 py-2.5 text-left hover:border-fg/30", drag?.id === l.id && "opacity-50")}>
                          <span className="block truncate text-[15.5px] font-semibold">{l.company || l.name}</span>
                          <span className="mt-0.5 block truncate text-[14px] text-muted">{[optLabel(meta, fService, l.service), l.load_kva ? `${num(l.load_kva)} kVA` : "", l.town].filter(Boolean).join(", ") || "—"}</span>
                          {late ? <span className="mt-1.5 flex items-center gap-1.5 text-[14px] font-semibold text-bad"><AlertTriangle className="h-4 w-4" />Not called yet</span>
                            : follow ? <span className="mt-1.5 flex items-center gap-1.5 text-[14px] font-semibold text-warn"><Clock className="h-4 w-4" />Follow up now</span>
                              : <span className="mt-1.5 flex justify-between gap-2 text-[13.5px] text-muted"><span className="truncate">{data.refs?.users?.[l.owner_id] || "Nobody yet"}</span><span className="shrink-0 tabular">{l.value ? inr(l.value, { compact: true }) : ago(l.created_at)}</span></span>}
                        </button>
                      </li>
                    );
                  })}
                  {!c.items.length && <li className="px-3 py-6 text-center text-[14px] text-muted">None</li>}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
      {ask && <StageDialog stage={ask.stage} onClose={() => setAsk(null)} onSave={(v) => move(ask.lead, ask.stage, v)} />}
    </div>
  );
}

export function Marketing() {
  const [days, setDays] = useState("90");
  const to = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const frm = new Date(Date.now() + 5.5 * 3600e3 - (Number(days) - 1) * 864e5).toISOString().slice(0, 10);
  const { data, isLoading } = useApi("/crm/marketing", days === "90" ? null : { frm, to });
  const tools = useMemo(() => (data?.tools || []).slice().sort((a, b) => b.runs - a.runs).slice(0, 8), [data]);
  usePageTitle("Marketing results");
  if (isLoading || !data) return <Skeleton className="h-96" />;
  const src = data.by_source.slice().sort((a, b) => b.leads - a.leads);
  return (
    <div className="space-y-5 pb-6">
      <PageHead className="mb-0" title="Marketing results" sub={`Where leads come from, what they cost and how many turn into work. ${fmtDate(data.from)} to ${fmtDate(data.to)}.`}
        actions={<div className="w-[180px]"><Select value={days} aria-label="Period" onChange={(e) => setDays(e.target.value)} options={[{ value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" }, { value: "365", label: "Last 12 months" }]} className="h-11 text-[15px]" /></div>} />
      <Numbers items={[{ label: "Leads", value: num(data.total) }, { label: "Won", value: num(data.won), sub: data.total ? `${pct((data.won / data.total) * 100, 0)} of the leads` : undefined }, { label: "Spent on adverts", value: inr(data.spend, { compact: true }), sub: data.total ? `${inr(data.spend / data.total)} for each lead` : undefined },
        { label: "Called in time", value: data.responded_in_time_pct === null || data.responded_in_time_pct === undefined ? "—" : pct(data.responded_in_time_pct, 0), sub: data.median_first_response_min ? `Usually within ${num(data.median_first_response_min, 0)} min` : undefined }]} />
      <Panel title="By source" sub="Where the lead first heard of us" bodyClass="p-0">
        <Table columns={[
          { label: "Source", render: (s) => <Link to={`/erp/e/leads?source=${s.source}`} className="tap font-semibold hover:underline">{s.label}</Link> },
          { label: "Leads", right: true, key: "leads" }, { label: "Won", right: true, render: (s) => <>{s.won}{s.leads ? <span className="text-muted"> ({pct(s.conversion_pct, 0)})</span> : null}</> },
          { label: "Spent", right: true, render: (s) => (s.spend ? inr(s.spend) : "—") }, { label: "Cost of a lead", right: true, render: (s) => (s.cost_per_lead ? inr(s.cost_per_lead) : "—") },
          { label: "Work won", right: true, render: (s) => (s.revenue ? inr(s.revenue, { compact: true }) : "—") },
        ]} rows={src.map((s) => ({ ...s, id: s.source }))} />
      </Panel>
      <div className="grid items-start gap-5 lg:grid-cols-[1.3fr_1fr]">
        <ChartPanel title="Leads and wins by month" rows={data.by_month} series={[{ key: "leads", label: "Leads", color: 3 }, { key: "won", label: "Won", color: 1 }]} />
        <Panel title="Calculators that bring leads" bodyClass="p-0">
          <Table stack={false} columns={[{ label: "Calculator", render: (t) => <Link to={`/tools/${t.slug}`} target="_blank" className="tap hover:underline">{t.slug.replace(/-/g, " ").replace(/^\w/, (x) => x.toUpperCase())}</Link> }, { label: "Used", right: true, key: "runs" }, { label: "Leads", right: true, key: "leads" }]} rows={tools.map((t) => ({ ...t, id: t.slug }))} empty="Nobody has used one yet" />
        </Panel>
      </div>
    </div>
  );
}
