import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { FileText, Download, Search, ChevronRight } from "lucide-react";
import { openFile } from "@/lib/api";
import { cn } from "@/lib/utils";
import { todayIST, addDays, fmtDate, num } from "@/lib/format";
import { Button, Input, Skeleton, Empty, Menu, MenuTrigger, MenuContent, MenuItem } from "@/components/ui/kit";
import { useApi } from "../lib";
import { PageHead, usePageTitle } from "../ui";

export function ReportsHome() {
  const { data, isLoading } = useApi("/reports");
  const [q, setQ] = useState("");
  usePageTitle("Reports");
  const groups = useMemo(() => {
    const m = {};
    (data || []).filter((r) => !q || r.title.toLowerCase().includes(q.toLowerCase())).forEach((r) => { (m[r.group] = m[r.group] || []).push(r); });
    return Object.entries(m);
  }, [data, q]);
  return (
    <div className="pb-6">
      <PageHead title="Reports" sub="Pick a report, choose the dates, then read it here or download it." />
      <label className="relative mb-5 block sm:max-w-sm"><span className="sr-only">Find a report</span><Search className="pointer-events-none absolute left-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a report" className="pl-10 text-[15px]" /></label>
      {isLoading ? <Skeleton className="h-64" /> : !groups.length ? <Empty title="No reports match" /> : (
        <div className="grid gap-x-8 gap-y-6 md:grid-cols-2 xl:grid-cols-3" data-tour="report-list">
          {groups.map(([g, list]) => (
            <section key={g}>
              <h2 className="border-b border-edge pb-1.5 font-sans text-[15px] font-semibold tracking-normal">{g}</h2>
              <ul>{list.map((r) => <li key={r.key} className="border-b border-edge"><Link to={`/erp/reports/${r.key}`} className="-mx-2 flex min-h-11 items-center gap-2 rounded-md px-2 text-[15.5px] hover:bg-fg/5"><span className="min-w-0 flex-1">{r.title}</span><ChevronRight className="h-4 w-4 shrink-0 text-muted/70" aria-hidden="true" /></Link></li>)}</ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReportView() {
  const { key } = useParams();
  const t = todayIST();
  const [frm, setFrm] = useState(addDays(t, -89));
  const [to, setTo] = useState(t);
  const [q, setQ] = useState("");
  const params = frm === addDays(t, -89) && to === t ? null : { frm, to };
  const { data, isLoading, error } = useApi(`/reports/${key}`, params);
  usePageTitle(data?.title || "Report");
  const rows = useMemo(() => (data?.rows || []).filter((r) => !q || r.join(" ").toLowerCase().includes(q.toLowerCase())), [data, q]);
  const numeric = useMemo(() => (data?.columns || []).map((_, i) => (data.rows || []).length > 0 && data.rows.every((r) => r[i] === null || r[i] === "" || typeof r[i] === "number")), [data]);
  // totals of the money columns; with a search, of the rows left
  const totals = useMemo(() => (data?.totals || []).map((v, i) => (v === null || v === undefined ? null : rows.reduce((a, r) => a + (Number(r[i]) || 0), 0))), [data, rows]);
  const dl = (fmt) => openFile(`/reports/${key}?fmt=${fmt}&frm=${frm}&to=${to}`, { name: `${key}.${fmt}`, type: fmt === "pdf" ? "application/pdf" : undefined, kind: "report" });
  const show = (x) => (typeof x === "number" ? new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(x) : /^\d{4}-\d{2}-\d{2}$/.test(String(x)) ? fmtDate(x) : x ?? "—");
  return (
    <div className="pb-6">
      <PageHead back={["/erp/reports", "← Reports"]} title={data?.title || "Report"}
        actions={
          <Menu>
            <MenuTrigger asChild><Button size="lg" className="min-h-11 px-5 text-[15px]"><Download className="h-4 w-4" />Download</Button></MenuTrigger>
            <MenuContent><MenuItem onSelect={() => dl("xlsx")}><Download className="h-4 w-4" />Excel</MenuItem><MenuItem onSelect={() => dl("pdf")}><FileText className="h-4 w-4" />PDF</MenuItem><MenuItem onSelect={() => dl("csv")}><Download className="h-4 w-4" />CSV</MenuItem></MenuContent>
          </Menu>} />
      <div className="mb-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end">
        <label className="flex flex-col gap-1 text-[14px] text-muted">From<Input type="date" value={frm} max={to} onChange={(e) => e.target.value && setFrm(e.target.value)} className="w-full sm:w-44" /></label>
        <label className="flex flex-col gap-1 text-[14px] text-muted">To<Input type="date" value={to} min={frm} onChange={(e) => e.target.value && setTo(e.target.value)} className="w-full sm:w-44" /></label>
        <label className="relative col-span-2 sm:ml-auto"><span className="sr-only">Find in this report</span><Search className="pointer-events-none absolute left-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find in this report" className="w-full pl-10 text-[15px] sm:w-64" /></label>
      </div>
      {isLoading ? <Skeleton className="h-72" /> : error ? <Empty title="This report isn't available to you" /> : !rows.length ? <Empty title="Nothing for these dates" text="Try a longer period." /> : (
        <>
          <p className="mb-2 text-[14px] text-muted">{num(rows.length)} row{rows.length === 1 ? "" : "s"}</p>
          <div className="overflow-hidden rounded-xl border border-edge bg-surface">
            <div className="max-h-[70vh] overflow-auto">
              <table className={cn("w-full text-[14.5px]", data.columns.length >= 3 && "spi-stack")}>
                <thead className="sticky top-0 border-b border-edge bg-canvas text-left text-[13px] text-muted"><tr>{data.columns.map((c, i) => <th key={c + i} className={cn("whitespace-nowrap px-3 py-2 font-medium", numeric[i] && "text-right")}>{c}</th>)}</tr></thead>
                <tbody className="divide-y divide-edge">
                  {rows.map((r, i) => <tr key={i}>{r.map((x, j) => <td key={j} data-label={j > 0 ? data.columns[j] : ""} className={cn("px-3 py-2", numeric[j] ? "whitespace-nowrap text-right tabular" : "max-w-[320px] truncate", j === 0 && "spi-title")}>{show(x)}</td>)}</tr>)}
                </tbody>
                {totals.some((v) => v !== null) && <tfoot className="border-t border-edge bg-canvas font-semibold"><tr>{totals.map((v, i) => <td key={i} data-label={i > 0 ? data.columns[i] : ""} className={cn("px-3 py-2", v !== null && "whitespace-nowrap text-right tabular", i === 0 && "spi-title")}>{v !== null ? show(v) : i === 0 ? "Total" : ""}</td>)}</tr></tfoot>}
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
