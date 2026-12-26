// The owner's page: is the business healthy, what needs me, the main numbers, and every live project on one line.
import { useState } from "react";
import { Link } from "react-router-dom";
import { FileText, AlertTriangle, ChevronDown, Check } from "lucide-react";
import { api, errMsg, openFile } from "@/lib/api";
import { cn } from "@/lib/utils";
import { inr, num, pct, fmtDate, todayIST, addDays } from "@/lib/format";
import { Button, Badge, Skeleton, Select, Menu, MenuTrigger, MenuContent, MenuItem } from "@/components/ui/kit";
import { toast } from "sonner";
import { useApi } from "../lib";
import { PageHead, Kpi, Panel, PlanBar, Table, Bar, RISK, usePageTitle } from "../ui";

const PERIODS = [["30", "Last 30 days"], ["90", "Last 90 days"], ["fy", "This financial year"]];
const ALERT = [{ value: "handling", label: "Somebody is on it" }, { value: "resolved", label: "Done" }, { value: "not_a_problem", label: "Not a problem" }];
const FIRST = ["order_intake", "revenue", "collected", "cash", "receivables", "payables", "order_book", "gm"];
const word = (s) => (s >= 75 ? ["Good", "text-good"] : s >= 50 ? ["Needs watching", "text-warn"] : ["Needs action", "text-bad"]);

export default function Ceo() {
  const [period, setPeriod] = useState("30");
  const [more, setMore] = useState(false);
  const [allAlerts, setAllAlerts] = useState(false);
  const t = todayIST();
  const fy = `${Number(t.slice(0, 4)) - (Number(t.slice(5, 7)) < 4 ? 1 : 0)}-04-01`;
  const params = { frm: period === "fy" ? fy : addDays(t, -(Number(period) - 1)), to: t };
  const { data, isLoading, refetch } = useApi("/ceo", period === "30" ? null : params);
  usePageTitle("CEO view");
  if (isLoading || !data) return <div className="space-y-4"><Skeleton className="h-10 w-64" /><Skeleton className="h-48" /><Skeleton className="h-64" /></div>;
  async function setAlert(a, status) {
    try { await api.patch(`/ceo/alerts/${a.id}`, { status }); toast.success(status === "handling" ? "Marked as being handled" : "Taken off the list"); refetch(); } catch (ex) { toast.error(errMsg(ex)); }
  }
  const alerts = data.alerts.filter((a) => !["resolved", "not_a_problem"].includes(a.status));
  const shown = allAlerts ? alerts : alerts.slice(0, 6);
  const [say, tone] = word(data.score);
  const main = FIRST.map((k) => data.kpis.find((x) => x.key === k)).filter(Boolean);
  const rest = data.kpis.filter((k) => !FIRST.includes(k.key));
  // a margin on almost no sales runs into thousands of per cent and says nothing, so it is not compared
  const odd = (k) => k.fmt === "pct" && Math.abs(k.prev) > 200;
  const card = (k) => <Kpi key={k.key} className="rounded-none border-0" label={k.label} value={k.value} fmt={k.fmt === "1dp" ? undefined : k.fmt} change={odd(k) ? undefined : k.change_pts !== undefined && k.change_pts !== null ? k.change_pts : k.change_pct} points={k.change_pts !== undefined && k.change_pts !== null} good={k.good}
    tone={k.key === "gm" && k.value < 0 ? "bad" : undefined} sub={k.prev !== undefined && k.prev !== null && !odd(k) ? `was ${k.fmt === "inr" ? inr(k.prev, { compact: true }) : k.fmt === "pct" ? pct(k.prev) : num(k.prev)}` : undefined} />;
  return (
    <div className="space-y-5 pb-6">
      <PageHead className="mb-0" title="CEO view" sub={`${fmtDate(data.from)} to ${fmtDate(data.to)}, compared with the same length of time before.`}
        actions={<>
          <div className="w-[200px]"><Select value={period} aria-label="Period" onChange={(e) => setPeriod(e.target.value)} options={PERIODS.map(([v, l]) => ({ value: v, label: l }))} className="h-11 text-[15px]" /></div>
          <Button size="lg" variant="outline" className="min-h-11 px-4 text-[15px]" onClick={() => openFile(`/ceo/report.pdf${period === "30" ? "" : `?frm=${params.frm}&to=${params.to}`}`, { name: "ceo-report.pdf", type: "application/pdf", kind: "ceo-report" })}><FileText className="h-4 w-4" />PDF</Button>
        </>} />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Panel title={alerts.length ? `Needs you (${alerts.length})` : "Needs you"} bodyClass="p-0">
          {!alerts.length ? <p className="flex items-center gap-2 px-4 py-8 text-[15.5px]"><Check className="h-5 w-5 text-good" aria-hidden="true" />Nothing needs you right now.</p> : (
            <ul className="divide-y divide-edge" data-tour="ceo-alerts">
              {shown.map((a) => {
                const body = <><span className="block text-[15.5px] font-medium leading-snug">{a.title}</span><span className="mt-0.5 block text-[14px] text-muted">{a.evidence}{a.owner ? `. ${a.owner}` : ""}</span></>;
                return (
                  <li key={a.id} className="flex items-start gap-3 px-4 py-3">
                    <AlertTriangle className={cn("mt-0.5 h-[18px] w-[18px] shrink-0", a.money > 1e6 ? "text-bad" : "text-warn")} aria-hidden="true" />
                    <span className="min-w-0 flex-1">{a.link ? <Link to={a.link.replace("/erp/projects/", "/erp/e/projects/")} className="block hover:underline">{body}</Link> : body}{a.status === "handling" && <Badge tone="blue" className="mt-1">Somebody is on it</Badge>}</span>
                    {a.money ? <span className="shrink-0 text-[15.5px] font-semibold tabular">{inr(a.money, { compact: true })}</span> : null}
                    <Menu><MenuTrigger asChild><button type="button" className="-my-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted hover:bg-fg/5" aria-label="What to do with this"><ChevronDown className="h-4 w-4" /></button></MenuTrigger>
                      <MenuContent>{ALERT.map((s) => <MenuItem key={s.value} disabled={a.status === s.value} onSelect={() => setAlert(a, s.value)}>{s.label}</MenuItem>)}</MenuContent></Menu>
                  </li>
                );
              })}
              {alerts.length > 6 && <li><button type="button" onClick={() => setAllAlerts((x) => !x)} className="min-h-11 w-full px-4 text-left text-[15px] text-cable hover:bg-canvas">{allAlerts ? "Show fewer" : `Show ${alerts.length - 6} more`}</button></li>}
            </ul>
          )}
        </Panel>
        <Panel title="Health of the business">
          <p className="flex items-baseline gap-2"><span className="font-display text-[44px] font-semibold leading-none">{data.score}</span><span className="text-[15px] text-muted">out of 100</span><span className={cn("ml-auto text-[15.5px] font-semibold", tone)}>{say}</span></p>
          <ul className="mt-4 space-y-3">
            {data.pillars.map((p) => (
              <li key={p.key} title={`${p.note}. Counts ${p.weight}%`}>
                <span className="flex items-baseline justify-between gap-2 text-[14.5px]"><span>{p.label}</span><span className="font-semibold tabular">{p.score}</span></span>
                <Bar value={p.score} max={100} tone={p.score >= 75 ? "good" : p.score >= 50 ? "amber" : "bad"} className="mt-1 h-1.5" />
                {p.score < 75 && <span className="mt-0.5 block text-[13.5px] leading-snug text-muted">{p.note}</span>}
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <section aria-label="Numbers" data-tour="ceo-numbers">
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-edge bg-edge lg:grid-cols-4">{main.map(card)}{more && rest.map(card)}</div>
        {rest.length > 0 && <button type="button" onClick={() => setMore((x) => !x)} className="tap mt-2 text-[15px] link">{more ? "Fewer numbers" : "More numbers"}</button>}
      </section>

      <Panel title="Live projects" bodyClass="p-0">
        <Table columns={[
          { label: "Project", render: (p) => <><Link to={`/erp/e/projects/${p.id}`} className="tap font-semibold hover:underline">{p.name}</Link><span className="block text-[13.5px] font-normal text-muted">{[p.manager, inr(p.contract_value, { compact: true })].filter(Boolean).join(", ")}</span></>, className: "min-w-[260px]" },
          { label: "Done, against the plan", render: (p) => <span className="block w-full min-w-[130px] lg:w-40"><PlanBar done={p.percent_complete} plan={p.planned_percent} behind={p.schedule_variance < -5} /><span className={cn("mt-1 block text-left text-[13.5px]", p.schedule_variance < -5 ? "font-semibold text-bad" : "text-muted")}>{pct(p.percent_complete, 0)}{p.planned_percent !== null && p.planned_percent !== undefined ? `, plan ${pct(p.planned_percent, 0)}` : ""}</span></span> },
          { label: "Billed", right: true, render: (p) => pct(p.billed_pct, 0) },
          { label: "Likely profit", right: true, render: (p) => <span className={cn(p.forecast_margin_pct !== null && p.forecast_margin_pct < 8 && "font-semibold text-bad")}>{p.forecast_margin_pct == null ? "—" : pct(p.forecast_margin_pct, 0)}</span> },
          { label: "", right: true, render: (p) => <Badge tone={RISK[p.risk]?.[0]} dot>{RISK[p.risk]?.[1]}</Badge> },
        ]} rows={data.projects} empty="No live projects" />
      </Panel>

      <div className="grid items-start gap-5 lg:grid-cols-3">
        <Panel title="Leads in this period">
          <ul className="space-y-2.5">
            {data.funnel.map((f) => { const max = Math.max(...data.funnel.map((x) => x.count), 1); return (
              <li key={f.stage} className="grid grid-cols-[104px_1fr_32px] items-center gap-2 text-[15px]"><span>{f.stage}</span><Bar value={f.count} max={max} /><span className="text-right font-semibold tabular">{f.count}</span></li>
            ); })}
          </ul>
        </Panel>
        <Panel title="Tenders" sub={data.win_rate === null || data.win_rate === undefined ? "Last 12 months" : `We win ${data.win_rate}% of the decided ones (12 months)`}>
          <ul className="space-y-1.5 text-[15px]">{data.tenders.map((x) => <li key={x.key} className="flex justify-between gap-2"><Link to={`/erp/e/tenders?status=${x.key}`} className="tap hover:underline">{x.status} <span className="ml-1 text-muted">{x.count}</span></Link><span className="tabular">{inr(x.value, { compact: true })}</span></li>)}{!data.tenders.length && <li className="text-muted">No tenders yet</li>}</ul>
        </Panel>
        <Panel title="Safety and service">
          <dl className="space-y-1.5 text-[15px]">
            {[["Injuries", data.safety.recordable, data.safety.recordable > 0], ["Near-misses reported", data.safety.near_misses], ["Hours worked at sites", num(data.safety.man_hours, 0)], ["Service requests open", data.service.open], ["Past their time", data.service.breached, data.service.breached > 0], ["AMCs ending in 60 days", data.service.renewals_60d]]
              .map(([l, v, bad]) => <div key={l} className="flex justify-between gap-3"><dt>{l}</dt><dd className={cn("font-semibold tabular", bad && "text-bad")}>{v}</dd></div>)}
          </dl>
        </Panel>
      </div>
    </div>
  );
}
