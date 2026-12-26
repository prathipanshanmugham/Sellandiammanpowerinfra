// The staff app's few charts share one look: thin marks, quiet grid, a tooltip, and the same numbers as a table.
import { useState } from "react";
import { ResponsiveContainer, BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { cn } from "@/lib/utils";
import { Panel, Table } from "./ui";

const TICK = { fontSize: 12, fill: "rgb(var(--muted))" };
const TIP = { contentStyle: { fontSize: 13, borderRadius: 4, border: "1px solid rgb(var(--edge))", background: "rgb(var(--surface))", color: "rgb(var(--fg))" }, labelStyle: { color: "rgb(var(--muted))" }, itemStyle: { color: "rgb(var(--fg))", padding: 0 } };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const month = (v) => { const m = /^(\d{4})-(\d{2})/.exec(String(v)); return m ? `${MON[Number(m[2]) - 1]} ${m[1].slice(2)}` : v; };

// series: [{ key, label, color: 1|2|3, dashed }]. fmt turns a value into text. rows need a "month" (or x) field.
export function ChartPanel({ title, sub, rows, series, kind = "bar", x = "month", fmt = (v) => v, short = fmt, max, empty = "Nothing to show yet", className }) {
  const [asTable, setAsTable] = useState(false);
  const has = rows?.some((r) => series.some((s) => r[s.key]));
  const Chart = kind === "bar" ? BarChart : LineChart;
  return (
    <Panel title={title} sub={sub} className={className} actions={has && <button type="button" onClick={() => setAsTable((v) => !v)} className="tap text-sm link">{asTable ? "Show the chart" : "Show the numbers"}</button>} bodyClass={asTable ? "p-0" : undefined}>
      {!has ? <p className="py-6 text-center text-sm text-muted">{empty}</p> : asTable ? (
        <Table dense stack={false} columns={[{ label: "Month", render: (r) => month(r[x]) }, ...series.map((s) => ({ label: s.label, right: true, render: (r) => (r[s.key] === null || r[s.key] === undefined ? "—" : fmt(r[s.key])) }))]} rows={rows.map((r, i) => ({ ...r, id: i }))} />
      ) : (
        <>
          {series.length > 1 && <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[13.5px] text-muted">{series.map((s) => <li key={s.key} className="flex items-center gap-1.5"><span aria-hidden="true" className={cn("inline-block", kind === "bar" ? "h-2.5 w-2.5 rounded-[2px]" : "h-0 w-5 border-t-2", s.dashed && "border-dashed")} style={kind === "bar" ? { background: `var(--chart-${s.color})` } : { borderColor: `var(--chart-${s.color})` }} />{s.label}</li>)}</ul>}
          <div className="h-52" role="img" aria-label={title}>
            <ResponsiveContainer>
              <Chart data={rows} margin={{ top: 6, right: 6, left: 0, bottom: 0 }} {...(kind === "bar" ? { barGap: 2, barCategoryGap: "28%" } : {})}>
                <CartesianGrid stroke="rgb(var(--edge))" vertical={false} />
                <XAxis dataKey={x} tickFormatter={month} tick={TICK} tickLine={false} axisLine={{ stroke: "rgb(var(--edge))" }} minTickGap={14} />
                <YAxis tickFormatter={short} tick={TICK} tickLine={false} axisLine={false} width={58} domain={max ? [0, max] : undefined} allowDecimals={false} />
                <Tooltip formatter={(v, n) => [fmt(v), n]} labelFormatter={month} cursor={kind === "bar" ? { fill: "rgb(var(--fg) / .05)" } : { stroke: "rgb(var(--muted))", strokeWidth: 1 }} {...TIP} />
                {series.map((s) => (kind === "bar"
                  ? <Bar key={s.key} dataKey={s.key} name={s.label} fill={`var(--chart-${s.color})`} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
                  : <Line key={s.key} type="linear" dataKey={s.key} name={s.label} stroke={`var(--chart-${s.color})`} strokeWidth={2} strokeDasharray={s.dashed ? "6 4" : undefined} strokeLinecap="round" connectNulls isAnimationActive={false}
                    dot={s.dashed ? false : { r: 4, fill: `var(--chart-${s.color})`, stroke: "rgb(var(--surface))", strokeWidth: 2 }} activeDot={{ r: 5, stroke: "rgb(var(--surface))", strokeWidth: 2 }} />))}
              </Chart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </Panel>
  );
}
