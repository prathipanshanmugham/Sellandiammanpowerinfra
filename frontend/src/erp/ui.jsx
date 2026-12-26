import { useEffect } from "react";
import { Link } from "react-router-dom";
import { TrendingUp, TrendingDown, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { inr, num, pct } from "@/lib/format";

export function usePageTitle(title, enabled = true) {
  useEffect(() => {
    if (enabled && title) document.title = `${title} | SPI ERP`;
  }, [title, enabled]);
}

export function PageHead({ title, sub, actions, back, children, className }) {
  return (
    <div className={cn("mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3", className)}>
      <div className="min-w-0 flex-[1_1_300px]">
        {back && <Link to={back[0]} className="tap mb-1 text-[14.5px] text-muted hover:text-fg">{back[1]}</Link>}
        <h1 className="font-display text-[24px] font-semibold leading-tight [overflow-wrap:anywhere] md:text-[28px]">{title}</h1>
        {sub && <p className="mt-1 max-w-2xl text-[15px] text-muted [overflow-wrap:anywhere]">{sub}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function fmtBy(fmt, v) {
  if (v === null || v === undefined) return "—";
  if (fmt === "inr") return inr(v, { compact: true });
  if (fmt === "pct") return pct(v);
  if (fmt === "int") return num(v, 0);
  if (fmt === "days") return `${num(v)} d`;
  if (fmt === "min") return `${num(v, 0)} min`;
  return typeof v === "number" ? num(v) : String(v);
}

export function Kpi({ label, value, fmt, sub, link, change, points, good = "up", tone, className }) {
  const up = change > 0; // points: the change is in percentage points, not per cent
  const better = change === 0 || change === null || change === undefined ? null : (good === "up" ? up : !up);
  const body = (
    <div className={cn("h-full rounded-xl border border-edge bg-surface p-4", link && "transition-colors hover:border-fg/25", className)}>
      <p className="text-[14px] text-muted">{label}</p>
      <p className={cn("mt-1.5 font-display text-[26px] font-semibold leading-none tabular tracking-tight", tone === "bad" && "text-bad", tone === "good" && "text-good", tone === "warn" && "text-warn")}>{fmtBy(fmt, value)}</p>
      {(sub || change !== undefined) && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
          {change !== undefined && change !== null && (
            <span className={cn("inline-flex items-center gap-0.5 font-medium", better === true && "text-good", better === false && "text-bad")}>
              {change > 0 ? <TrendingUp className="h-3.5 w-3.5" /> : change < 0 ? <TrendingDown className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}{points ? `${num(Math.abs(change))} points` : Math.abs(change) > 300 ? "" : pct(Math.abs(change), 0) /* from next to nothing: a percentage says nothing */}
            </span>
          )}
          {sub}
        </p>
      )}
    </div>
  );
  return link ? <Link to={link} className="block">{body}</Link> : body;
}

export function Panel({ title, sub, actions, children, className, bodyClass, id, tour }) {
  return (
    <section id={id} data-tour={tour} className={cn("overflow-hidden rounded-xl border border-edge bg-surface", className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge px-4 py-3">
          <div className="min-w-0"><h2 className="font-sans text-[16px] font-semibold tracking-normal">{title}</h2>{sub && <p className="text-xs text-muted">{sub}</p>}</div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={cn("p-4", bodyClass)}>{children}</div>
    </section>
  );
}

// A simple table for computed screens (finance, stock, reports). On phones a table with three or more columns
// shows one block per row (first column as the title, the rest as label and value); stack={false} keeps the grid.
export function Table({ columns, rows, empty = "Nothing here", onRow, foot, dense, className, stack = columns.length >= 3 }) {
  if (!rows?.length) return <p className="px-1 py-6 text-center text-sm text-muted">{empty}</p>;
  const label = (c) => (typeof c.label === "string" ? c.label : "");
  return (
    <div className={cn("overflow-x-auto", className)}>
      <table className={cn("w-full text-[14px]", stack && "spi-stack")}>
        <thead className="border-b border-edge text-left text-xs text-muted">
          <tr>{columns.map((c) => <th key={c.key || c.label} scope="col" className={cn("whitespace-nowrap px-3 font-medium", dense ? "py-1.5" : "py-2", c.right && "text-right")}>{c.label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-edge">
          {rows.map((r, i) => (
            <tr key={r.id || i} onClick={onRow ? () => onRow(r) : undefined} className={cn(onRow && "cursor-pointer hover:bg-canvas/70", r._tone === "bad" && "bg-bad/[.04]")}>
              {columns.map((c, j) => <td key={c.key || c.label} data-label={label(c)} className={cn("px-3", dense ? "py-1.5" : "py-2.5", c.right && "whitespace-nowrap text-right tabular", j === 0 && "spi-title", c.className)}>{c.render ? c.render(r, i) : r[c.key] ?? "—"}</td>)}
            </tr>
          ))}
        </tbody>
        {foot && <tfoot className="border-t border-edge font-semibold"><tr>{columns.map((c, i) => <td key={c.key || c.label} data-label={label(c)} className={cn("px-3 py-2", c.right && "text-right tabular", i === 0 && "spi-title")}>{foot[i] ?? ""}</td>)}</tr></tfoot>}
      </table>
    </div>
  );
}

export const Money = ({ v, compact, className }) => <span className={cn("tabular", className)}>{inr(v, { compact })}</span>;

export function Bar({ value, max, tone = "ink", className }) {
  const w = max ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return <div className={cn("h-2 w-full rounded-full bg-fg/[.07]", className)}><div className={cn("h-full rounded-full", tone === "signal" ? "bg-signal" : tone === "amber" ? "bg-amber" : tone === "good" ? "bg-good" : tone === "bad" ? "bg-bad" : tone === "cable" ? "bg-cable" : "bg-ink")} style={{ width: `${w}%` }} /></div>;
}

// Work done as a bar, with a mark where the plan says it should be today
export function PlanBar({ done, plan, behind }) {
  const c = (v) => `${Math.max(0, Math.min(100, v))}%`;
  return (
    <span className="relative block h-2 rounded-full bg-fg/[.09]">
      <span className={cn("absolute inset-y-0 left-0 rounded-full", behind ? "bg-bad" : "bg-good")} style={{ width: c(done) }} />
      {plan !== null && plan !== undefined && <span className="absolute -inset-y-1 w-[3px] -translate-x-1/2 rounded bg-fg" style={{ left: c(plan) }} title={`Plan: ${Math.round(plan)}%`} />}
    </span>
  );
}

export const RISK = { green: ["green", "On track"], amber: ["amber", "Watch"], red: ["red", "At risk"] };
