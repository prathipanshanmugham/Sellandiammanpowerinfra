// Stock, service desk and money: three screens that add up many records at once.
import { Fragment, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Download, FileText, Search, Wrench, CalendarCheck, ChevronDown, ChevronRight, Truck, PackagePlus, Plus, ArrowDownToLine, ArrowUpFromLine } from "lucide-react";
import { openFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { inr, num, pct, fmtDate, fmtDateTime, todayIST } from "@/lib/format";
import { Button, Badge, Skeleton, Select, Input, Tabs, TabPanel, Alert, Empty, Menu, MenuTrigger, MenuContent, MenuItem } from "@/components/ui/kit";
import { useApi, monthName } from "../lib";
import { ChartPanel } from "../charts";
import { PageHead, Panel, Table, usePageTitle } from "../ui";

const BIG = "min-h-11 px-5 text-[15px]";
const c = (v) => inr(v, { compact: true });

// Up to four numbers side by side: the ones people open the screen for
export function Numbers({ items, className }) {
  const list = items.filter(Boolean);
  return (
    <dl data-tour="numbers" className={cn("grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-edge bg-edge", list.length === 3 ? "md:grid-cols-3" : list.length > 3 && "lg:grid-cols-4", className)}>
      {list.map((k, i) => {
        const body = <><dt className="text-[14px] leading-snug text-muted">{k.label}</dt><dd className={cn("mt-1 font-display text-[24px] font-semibold leading-tight", k.tone === "bad" && "text-bad")}>{k.value}</dd>{k.sub && <dd className={cn("mt-0.5 text-[13.5px] text-muted", k.subTone === "bad" && "font-semibold text-bad")}>{k.sub}</dd>}</>;
        const cls = cn("bg-surface p-4", list.length % 2 === 1 && i === list.length - 1 && "col-span-2 md:col-span-1");
        return k.to ? <Link key={k.label} to={k.to} className={cn(cls, "block hover:bg-canvas")}>{body}</Link> : <div key={k.label} className={cls}>{body}</div>;
      })}
    </dl>
  );
}

// ------------------------------------------------------------------ stores
export function Stores() {
  const { meta } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("low") ? "low" : sp.get("tab") || "stock";
  const setTab = (t) => setSp(t === "stock" ? {} : { tab: t }, { replace: true });
  const [store, setStore] = useState("");
  const [q, setQ] = useState("");
  const { data, isLoading } = useApi("/stores/stock", { store_id: store || undefined });
  const { data: low } = useApi("/stores/stock", { low: true });
  const { data: transit } = useApi("/stores/in-transit");
  const { data: stores } = useApi("/e/stores", { size: 50 });
  usePageTitle("Stock");
  const hit = (r) => !q || `${r.item} ${r.code}`.toLowerCase().includes(q.toLowerCase());
  const rows = useMemo(() => (data?.rows || []).filter(hit), [data, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const short = (low?.rows || []).filter(hit);
  const ask = short.filter((r) => r.to_order > 0);
  const may = (k) => (meta?.entities?.[k]?.perm || "").includes("w");
  const value = data?.total_value;
  return (
    <div className="space-y-5 pb-6">
      <PageHead className="mb-0" title="Stock" sub="What is in each store now, and what is running out."
        actions={<>{may("grns") && <Button variant="outline" size="lg" className={BIG} as={Link} to="/erp/e/grns?new=1" data-tour="receive"><ArrowDownToLine className="h-4 w-4" />Goods received</Button>}{may("material_moves") && <Button size="lg" className={BIG} as={Link} to="/erp/e/material_moves?new=1" data-tour="issue"><ArrowUpFromLine className="h-4 w-4" />Send material</Button>}</>} />
      <Tabs value={tab} onValueChange={setTab} tabs={[{ value: "stock", label: "In stock" }, { value: "low", label: "Running out", count: low?.rows.length }, { value: "moving", label: "On the way", count: transit?.length }]}>
        {tab !== "moving" && (
          <div className="-mb-1 mt-4 flex flex-wrap items-center gap-2">
            <label className="relative min-w-[180px] flex-[1_1_220px] sm:max-w-sm"><span className="sr-only">Find an item</span><Search className="pointer-events-none absolute left-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an item" className="pl-10 text-[15px]" /></label>
            {tab === "stock" && stores?.items.length > 1 && <div className="w-full sm:w-[220px]"><Select value={store} aria-label="Store" onChange={(e) => setStore(e.target.value)} options={stores.items.map((s) => ({ value: s.id, label: s.name }))} placeholder="Every store" className="text-[15px]" /></div>}
            {tab === "stock" && value !== null && value !== undefined && <span className="ml-auto text-[15px] text-muted">Worth <span className="font-semibold text-fg">{c(value)}</span></span>}
            {tab === "low" && ask.length > 0 && may("purchase_requests") && <Button className="ml-auto" variant="dark" as={Link} to={`/erp/e/purchase_requests?new=1&lines=${encodeURIComponent(JSON.stringify(ask.map((r) => ({ item_id: r.item_id, description: r.item, qty: r.to_order, unit: r.unit }))))}`}><PackagePlus className="h-4 w-4" />Ask for these {ask.length}</Button>}
          </div>
        )}
        <TabPanel value="stock">
          {isLoading ? <Skeleton className="h-64" /> : (
            <Panel bodyClass="p-0"><Table columns={[
              { label: "Item", render: (r) => <><Link to={`/erp/e/items/${r.item_id}`} className="tap font-semibold hover:underline">{r.item}</Link><span className="block text-[13px] font-normal text-muted tabular">{r.code}{r.below_reorder && <Badge tone="amber" className="ml-2">Running out</Badge>}</span></>, className: "min-w-[220px]" },
              { label: "Store", key: "store" },
              { label: "In stock", right: true, render: (r) => <span className="font-semibold">{num(r.qty)} {r.unit}</span> },
              ...(value !== null && value !== undefined ? [{ label: "Worth", right: true, render: (r) => inr(r.value) }] : []),
            ]} rows={rows.map((r) => ({ ...r, id: `${r.item_id}:${r.store_id}` }))} empty={q ? "Nothing matches" : "No stock yet. It comes in when goods are received."} /></Panel>
          )}
        </TabPanel>
        <TabPanel value="low">
          {!low ? <Skeleton className="h-48" /> : (
            <Panel bodyClass="p-0"><Table columns={[
              { label: "Item", render: (r) => <><Link to={`/erp/e/items/${r.item_id}`} className="tap font-semibold hover:underline">{r.item}</Link><span className="block text-[13px] font-normal text-muted tabular">{r.code}</span></>, className: "min-w-[220px]" },
              { label: "In stock", right: true, render: (r) => `${num(r.qty)} ${r.unit}` }, { label: "Keep at least", right: true, render: (r) => num(r.reorder_level) }, { label: "Already ordered", right: true, render: (r) => (r.on_order ? num(r.on_order) : "—") },
              { label: "Order now", right: true, render: (r) => (r.to_order > 0 ? <span className="font-semibold text-bad">{num(r.to_order)} {r.unit}</span> : <span className="text-good">Enough is coming</span>) },
            ]} rows={short.map((r) => ({ ...r, id: r.item_id }))} empty="Nothing is running out." /></Panel>
          )}
        </TabPanel>
        <TabPanel value="moving">
          {!transit?.length ? <div className="rounded-xl border border-edge bg-surface"><Empty icon={Truck} title="Nothing is on the way" text="Transfers between stores show here until the other store receives them." /></div> : (
            <Panel bodyClass="p-0"><Table columns={[{ label: "Transfer", render: (m) => <Link to={`/erp/e/material_moves/${m.id}`} className="tap font-semibold hover:underline">{m.code}</Link> }, { label: "Sent on", render: (m) => fmtDate(m.date) },
              { label: "Items", right: true, render: (m) => m.lines?.length }, { label: "Vehicle", render: (m) => m.vehicle_no || "—" }]} rows={transit} /></Panel>
          )}
        </TabPanel>
      </Tabs>
    </div>
  );
}

// ------------------------------------------------------------------ service desk
export function ServiceDesk() {
  const { can } = useAuth();
  const { data: mine } = useApi("/service/my-jobs");
  const { data: open } = useApi("/e/tickets", { status: "new,assigned,in_progress,waiting_customer,reopened", size: 50, sort: "restore_by" });
  const { data: renewals } = useApi("/service/renewals");
  usePageTitle("Service desk");
  const now = new Date().toISOString();
  const late = (t) => t.sla_breached || (t.restore_by && t.restore_by < now);
  const jobs = [...(mine?.tickets || []).map((t) => ({ id: t.id, to: `/erp/e/tickets/${t.id}`, I: Wrench, title: t.title, sub: mine.accounts?.[t.account_id]?.name || t.contact_name, late: late(t), when: `Fix by ${fmtDateTime(t.restore_by)}` })),
    ...(mine?.visits || []).map((v) => ({ id: v.id, to: `/erp/e/pm_jobs/${v.id}`, I: CalendarCheck, title: "Maintenance visit", sub: mine.accounts?.[v.account_id]?.name || "Client", late: v.scheduled_on < todayIST(), when: fmtDate(v.scheduled_on) }))];
  const breached = (open?.items || []).filter(late).length;
  return (
    <div className="space-y-5 pb-6">
      <PageHead className="mb-0" title="Service desk" sub="Breakdown calls and maintenance visits, the most urgent first."
        actions={can("service", "w") && <Button size="lg" className={BIG} as={Link} to="/erp/e/tickets?new=1" data-tour="new-ticket"><Plus className="h-5 w-5" />New service request</Button>} />
      <Numbers items={[{ label: "Open requests", value: num(open?.total ?? 0), to: "/erp/e/tickets" }, { label: "Past their time", value: num(breached), tone: breached ? "bad" : undefined }, { label: "AMCs ending in 60 days", value: num(renewals?.length ?? 0), to: "/erp/e/amc_contracts" }]} />
      {jobs.length > 0 && (
        <Panel title="Your jobs" bodyClass="p-0">
          <ul className="divide-y divide-edge">
            {jobs.map((j) => (
              <li key={j.id}><Link to={j.to} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas">
                <j.I className={cn("h-5 w-5 shrink-0", j.late ? "text-bad" : "text-muted")} aria-hidden="true" />
                <span className="min-w-0 flex-1"><span className="line-clamp-2 text-[15.5px] font-semibold leading-snug">{j.title}</span><span className="block truncate text-[14px] text-muted">{j.sub}</span><span className={cn("text-[14px] sm:hidden", j.late ? "font-semibold text-bad" : "text-muted")}>{j.when}</span></span>
                <span className={cn("hidden shrink-0 text-right text-[14px] tabular sm:block", j.late ? "font-semibold text-bad" : "text-muted")}>{j.when}</span><ChevronRight className="h-4 w-4 shrink-0 text-muted/70" aria-hidden="true" />
              </Link></li>
            ))}
          </ul>
        </Panel>
      )}
      <Panel title="Open requests" bodyClass="p-0">
        <Table columns={[
          { label: "Request", render: (t) => <><Link to={`/erp/e/tickets/${t.id}`} className="tap font-semibold hover:underline">{t.title}</Link><span className="block text-[14px] font-normal text-muted">{open.refs?.accounts?.[t.account_id] || t.contact_name || ""}</span></>, className: "min-w-[260px]" },
          { label: "How urgent", render: (t) => <Badge tone={t.priority === "urgent" ? "red" : t.priority === "high" ? "amber" : "gray"}>{t.priority ? t.priority[0].toUpperCase() + t.priority.slice(1) : "—"}</Badge> },
          { label: "Who", render: (t) => open.refs?.users?.[t.assigned_to] || <span className="font-semibold text-warn">Nobody yet</span> },
          { label: "Fix by", right: true, render: (t) => <span className={cn(late(t) && "font-semibold text-bad")}>{fmtDateTime(t.restore_by)}</span> },
        ]} rows={open?.items || []} empty="No open requests" />
      </Panel>
      {renewals?.length > 0 && (
        <Panel title="AMCs to renew" bodyClass="p-0">
          <Table stack={false} columns={[{ label: "Contract", render: (a) => <Link to={`/erp/e/amc_contracts/${a.id}`} className="tap font-medium hover:underline">{a.title || a.code}</Link> }, { label: "Ends", right: true, render: (a) => <span className={cn(a.end < todayIST() && "font-semibold text-bad")}>{fmtDate(a.end)}</span> }]} rows={renewals} />
        </Panel>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ money
const TABS = [{ value: "overview", label: "Overview" }, { value: "collect", label: "To collect" }, { value: "pay", label: "To pay" }, { value: "tax", label: "GST & TDS" }, { value: "profit", label: "Profit" }];
const OLD = { ar: "collect", ap: "pay", gst: "tax", tds: "tax", pnl: "profit" };
export function Finance() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const want = OLD[sp.get("tab")] || sp.get("tab");
  const tab = TABS.some((t) => t.value === want) ? want : "overview";
  const setTab = (t) => setSp(t === "overview" ? {} : { tab: t }, { replace: true });
  const bal = useApi("/finance/balances");
  const ar = useApi("/finance/receivables");
  const ap = useApi("/finance/payables");
  const pnl = useApi("/finance/pnl");
  const cf = useApi("/finance/cashflow", null, { enabled: tab === "overview" });
  usePageTitle("Money overview");
  const loose = bal.data?.no_account;
  return (
    <div className="space-y-5 pb-6">
      <PageHead className="mb-0" title="Money overview" sub="Cash, what clients owe us, what we owe, tax and profit."
        actions={
          <Menu>
            <MenuTrigger asChild><Button variant="outline" size="lg" className={BIG}><Download className="h-4 w-4" />Download</Button></MenuTrigger>
            <MenuContent>
              <MenuItem onSelect={() => openFile("/finance/credit-report?fmt=pdf", { name: "credit-report.pdf", type: "application/pdf", kind: "credit-report" })}><FileText className="h-4 w-4" />Overdue bills (PDF)</MenuItem>
              {can("finance", "e") && <MenuItem onSelect={() => openFile("/finance/tally.xml", { name: "tally-sales.xml", type: "application/xml" })}><Download className="h-4 w-4" />This month's sales for Tally</MenuItem>}
            </MenuContent>
          </Menu>} />
      <Tabs value={tab} onValueChange={setTab} tabs={TABS}>
        <TabPanel value="overview">
          <div className="space-y-5">
            <Numbers items={[
              { label: "Cash and bank", value: bal.data ? c(bal.data.total) : "…" },
              { label: "Clients owe us", value: ar.data ? c(ar.data.total) : "…", sub: ar.data?.overdue > 0 ? `${c(ar.data.overdue)} is late` : "Nothing is late", subTone: ar.data?.overdue > 0 ? "bad" : undefined, to: "/erp/finance?tab=collect" },
              { label: "We owe", value: ap.data ? c(ap.data.total) : "…", sub: ap.data?.overdue > 0 ? `${c(ap.data.overdue)} is late` : "Nothing is late", subTone: ap.data?.overdue > 0 ? "bad" : undefined, to: "/erp/finance?tab=pay" },
              { label: "Profit this year", value: pnl.data ? c(pnl.data.gross_margin) : "…", tone: pnl.data?.gross_margin < 0 ? "bad" : undefined, sub: pnl.data?.gross_margin_pct !== null && pnl.data ? `${pct(pnl.data.gross_margin_pct)} of ${c(pnl.data.income)} billed` : undefined, to: "/erp/finance?tab=profit" },
            ]} />
            {(loose?.in > 0 || loose?.out > 0) && <Alert tone="amber" title="Some money has no bank account">{[loose.in > 0 && `${inr(loose.in)} received`, loose.out > 0 && `${inr(loose.out)} paid`].filter(Boolean).join(" and ")} was entered without saying which account, so it is not in the balances below.</Alert>}
            <div className="grid items-start gap-5 lg:grid-cols-[1fr_1.2fr]">
              <Panel title="Accounts" bodyClass="p-0">
                <ul className="divide-y divide-edge">
                  {(bal.data?.accounts || []).map((a) => <li key={a.id}><Link to={`/erp/e/bank_accounts/${a.id}`} className="flex min-h-12 items-center justify-between gap-4 px-4 py-2 text-[15.5px] hover:bg-canvas"><span className="min-w-0 truncate">{a.name}</span><span className={cn("shrink-0 font-semibold tabular", a.balance < 0 && "text-bad")}>{inr(a.balance)}</span></Link></li>)}
                  {bal.data && !bal.data.accounts.length && <li className="px-4 py-6 text-sm text-muted">Add your bank and cash accounts under Money, More.</li>}
                </ul>
              </Panel>
              <ChartPanel title="Money in and out" rows={cf.data} fmt={(v) => inr(v)} short={c} series={[{ key: "in", label: "In", color: 1 }, { key: "out", label: "Out", color: 2 }]} />
            </div>
          </div>
        </TabPanel>
        <TabPanel value="collect"><Owed kind="collect" data={ar.data} /></TabPanel>
        <TabPanel value="pay"><Owed kind="pay" data={ap.data} /></TabPanel>
        <TabPanel value="tax">{tab === "tax" && <Tax />}</TabPanel>
        <TabPanel value="profit">{pnl.data ? <Profit p={pnl.data} /> : <Skeleton className="h-64" />}</TabPanel>
      </Tabs>
    </div>
  );
}

// Who owes what: one row per client or vendor, opening to the bills behind it
function Owed({ kind, data }) {
  const { meta } = useAuth();
  const [open, setOpen] = useState(null);
  if (!data) return <Skeleton className="h-64" />;
  const get = kind === "collect";
  const name = get ? "client" : "vendor";
  const late = (r) => r.total - r.not_due;
  const old = (r) => (r["61–90"] || 0) + (r["90+"] || 0);
  const pays = (meta?.entities?.vendor_payments?.perm || "").includes("w");
  const gets = (meta?.entities?.receipts?.perm || "").includes("w");
  if (!data.rows.length) return <div className="rounded-xl border border-edge bg-surface"><Empty title={get ? "No client owes you anything" : "You owe nothing"} /></div>;
  return (
    <div className="space-y-4">
      <Numbers items={[{ label: get ? "Clients owe us" : "We owe", value: c(data.total) }, { label: "Late", value: c(data.overdue), tone: data.overdue > 0 ? "bad" : undefined }, get && data.advance_total > 0 && { label: "Advances not used yet", value: c(data.advance_total), sub: "Paid by clients, not matched to a bill" }, get && data.retention_held > 0 && { label: "Retention held by clients", value: c(data.retention_held), sub: "Falls due after handover" }]} />
      <Panel bodyClass="p-0">
        <ul className="divide-y divide-edge" data-tour="owed">
          {data.rows.map((r, i) => {
            const on = open === i;
            const bills = r.invoices || r.bills || [];
            const worst = Math.max(0, ...bills.map((b) => b.overdue_days));
            return (
              <Fragment key={r.account_id || r.vendor_id || i}>
                <li>
                  <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : i)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-canvas">
                    <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted transition-transform", !on && "-rotate-90")} aria-hidden="true" />
                    <span className="min-w-0 flex-1"><span className="block truncate text-[15.5px] font-semibold">{r[name] || "—"}</span><span className={cn("block text-[14px]", late(r) > 0 ? "text-bad" : "text-muted")}>{late(r) > 0 ? `${c(late(r))} late, up to ${worst} days${old(r) > 0 && old(r) < late(r) ? ` (${c(old(r))} over 60 days)` : ""}` : "Not due yet"}</span></span>
                    <span className="shrink-0 text-[17px] font-semibold tabular">{inr(r.total)}</span>
                  </button>
                  {on && (
                    <div className="border-t border-edge bg-canvas px-4 py-2 sm:pl-11">
                      <ul className="divide-y divide-edge">
                        {bills.map((b) => (
                          <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-[15px]">
                            <Link to={`/erp/e/${b.entity || (get ? "invoices" : "vendor_bills")}/${b.id}`} className="tap font-medium hover:underline">{b.code}</Link>
                            <span className={cn("text-[14px]", b.overdue_days > 0 ? "text-bad" : "text-muted")}>{b.overdue_days > 0 ? `${b.overdue_days} days late` : `Due ${fmtDate(b.due_date)}`}</span>
                            <span className="ml-auto tabular">{inr(b.balance)}</span>
                            {!get && pays && <Button size="sm" variant="outline" as={Link} to={`/erp/e/vendor_payments?new=1&${b.entity === "sc_bills" ? "sc_bill_id" : "vendor_bill_id"}=${b.id}`}>Pay</Button>}
                            {get && gets && <Button size="sm" variant="outline" as={Link} to={`/erp/e/receipts?new=1&account_id=${r.account_id}&amount=${b.balance}&allocations=${encodeURIComponent(JSON.stringify([{ invoice_id: b.id, amount: b.balance }]))}`}>Money received</Button>}
                          </li>
                        ))}
                      </ul>
                      <Link to={`/erp/e/${get ? "accounts" : "vendors"}/${r.account_id || r.vendor_id}`} className="tap py-1.5 text-[14.5px] link">Open {r[name]}</Link>
                    </div>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}

const Sum = ({ rows }) => (
  <dl className="max-w-lg divide-y divide-edge text-[15.5px]">
    {rows.filter(Boolean).map(([l, v, kind, note]) => <div key={l} className={cn("flex items-baseline justify-between gap-6 py-2.5", kind === "total" && "text-[17px] font-semibold", kind === "bad" && "text-[17px] font-semibold text-bad")}><dt className={cn(!kind && "text-fg/85")}>{l}{note && <span className="block text-[13.5px] font-normal text-muted">{note}</span>}</dt><dd className="shrink-0 tabular">{inr(v)}</dd></div>)}
  </dl>
);

function Tax() {
  const [month, setMonth] = useState(todayIST().slice(0, 7));
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
  const { data: g } = useApi("/finance/gst", { month });
  const { data: t } = useApi("/finance/tds", { frm: `${month}-01`, to: last });
  const b = g?.gstr3b;
  return (
    <div className="space-y-5">
      <label className="flex items-center gap-3 text-[15px]">Month<Input type="month" value={month} max={todayIST().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} className="w-44" /></label>
      {!b ? <Skeleton className="h-64" /> : (
        <Panel title={`GST for ${monthName(month)}`} sub={g.note}>
          <Sum rows={[["GST on our bills", b.output_tax, "", `on ${inr(b.outward_taxable)} of sales, less credit notes`], ["Less: GST on purchases", -b.itc_purchases, "", b.itc_waiting > 0 ? `${inr(b.itc_waiting)} more is on vendor bills nobody has checked yet` : null], ["Less: GST on expenses", -b.itc_expenses], [b.net_payable < 0 ? "Credit to carry forward" : "GST to pay", Math.abs(b.net_payable), "total"]]} />
        </Panel>
      )}
      {g && (
        <Panel title="Bills to clients with a GST number (GSTR-1)" bodyClass="p-0">
          <Table columns={[{ label: "Invoice", render: (r) => <span className="font-medium">{r.invoice}</span> }, { label: "Client", render: (r) => <>{r.client}<span className="block text-[13px] text-muted tabular">{r.gstin}</span></> }, { label: "Without GST", right: true, render: (r) => inr(r.taxable) },
            { label: "GST", right: true, render: (r) => inr((Number(r.cgst) || 0) + (Number(r.sgst) || 0) + (Number(r.igst) || 0)) }, { label: "Total", right: true, render: (r) => inr(r.total) }]} rows={g.gstr1_b2b.map((r) => ({ ...r, id: r.invoice }))} empty="No such bills this month" />
        </Panel>
      )}
      {g?.credit_notes.length > 0 && (
        <Panel title="Credit notes" bodyClass="p-0"><Table columns={[{ label: "Credit note", render: (r) => <span className="font-medium">{r.note}</span> }, { label: "For invoice", key: "invoice" }, { label: "Client", key: "client" }, { label: "Total", right: true, render: (r) => inr(r.total) }]} rows={g.credit_notes.map((r) => ({ ...r, id: r.note }))} /></Panel>
      )}
      {t && (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <Panel title="TDS we took off vendors" sub={`${inr(t.total_deducted)} to deposit with the tax department`} bodyClass="p-0">
            <Table columns={[{ label: "Vendor", render: (r) => <><span className="font-medium">{r.vendor}</span><span className="block text-[13px] font-normal text-muted">{[r.ref, r.pan ? `PAN ${r.pan}` : "No PAN", r.section].filter(Boolean).join(", ")}</span></> }, { label: "TDS", right: true, render: (r) => inr(r.tds) }, { label: "Deposit by", right: true, render: (r) => fmtDate(r.deposit_by) }]} rows={t.deducted_by_us.map((r, i) => ({ ...r, id: i }))} empty="None this month" />
          </Panel>
          <Panel title="TDS clients took off us" sub={`${inr(t.total_by_clients)} to claim in our tax return. Collect Form 16A.`} bodyClass="p-0">
            <Table columns={[{ label: "Client", render: (r) => <><span className="font-medium">{r.client}</span><span className="block text-[13px] font-normal text-muted">{r.receipt}</span></> }, { label: "Date", right: true, render: (r) => fmtDate(r.date) }, { label: "TDS", right: true, render: (r) => inr(r.tds) }]} rows={t.deducted_by_clients.map((r, i) => ({ ...r, id: i }))} empty="None this month" />
          </Panel>
        </div>
      )}
    </div>
  );
}

const COST = { material_and_services: "Material and services bought", subcontract: "Subcontractors", expenses: "Expenses", payroll: "Salaries, with our PF and ESI" };
function Profit({ p }) {
  return (
    <Panel title={`${fmtDate(p.from)} to ${fmtDate(p.to)}`} sub={p.note}>
      <Sum rows={[["Billed to clients", p.income, "total"], ...Object.entries(p.costs).map(([k, v]) => [`Less: ${COST[k] || k.replace(/_/g, " ")}`, -v]), [p.gross_margin < 0 ? "Loss" : `Profit${p.gross_margin_pct !== null ? ` (${pct(p.gross_margin_pct)})` : ""}`, Math.abs(p.gross_margin), p.gross_margin < 0 ? "bad" : "total"]]} />
    </Panel>
  );
}
