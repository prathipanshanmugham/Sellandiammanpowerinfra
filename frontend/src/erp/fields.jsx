import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Camera, Check, ChevronsUpDown, Paperclip, Plus, Trash2, Upload, X, MapPin, Search, Loader2, SlidersHorizontal } from "lucide-react";
import { api, errMsg, openStoredFile, useDebounced } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, lower } from "@/lib/utils";
import { inr, num, pct, fmtDate, fmtDateTime, telLink } from "@/lib/format";
import { Badge, Input, Select, Textarea, Switch, Checkbox, Popover, PopoverTrigger, PopoverContent, Button } from "@/components/ui/kit";
import { Markdown } from "@/lib/markdown";
import { optionsFor, optLabel, titleOf } from "./lib";

// The small "New client" form inside a picker. The form module registers itself here, because it also imports this file.
let QuickAdd = null;
export const setQuickAdd = (C) => { QuickAdd = C; };
const CAN_ADD_HERE = new Set(["accounts", "contacts", "vendors", "items", "workers", "stores", "vehicles", "instruments", "partners", "campaigns", "bank_accounts", "projects", "installed_assets"]);

// ------------------------------------------------------------------ values (read-only)
export function FieldValue({ f, v, refs, e, compact }) {
  const { meta } = useAuth();
  if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) return <span className="text-muted">—</span>;
  switch (f.t) {
    case "money": return <span className="tabular">{inr(v)}</span>;
    case "number": return <span className="tabular">{num(v)}{f.unit ? <span className="text-muted"> {f.unit}</span> : null}</span>;
    case "percent": return <span className="tabular">{pct(v)}</span>;
    case "date": return <span className="tabular">{fmtDate(v)}</span>;
    case "datetime": return <span className="tabular">{fmtDateTime(v)}</span>;
    case "bool": return v ? <Badge tone="green">Yes</Badge> : <span className="text-muted">No</span>;
    case "phone": return <a href={telLink(v)} className="tap tabular hover:underline" onClick={(ev) => ev.stopPropagation()}>{v}</a>;
    case "email": return <a href={`mailto:${v}`} className="tap hover:underline" onClick={(ev) => ev.stopPropagation()}>{v}</a>;
    case "select": {
      const st = e?.status?.field === f.k ? (e.status.states || []).find((s) => s.value === v) : null;
      return st ? <Badge tone={st.tone} dot>{st.label}</Badge> : <span>{optLabel(meta, f, v)}</span>;
    }
    case "multiselect": return <span className="flex flex-wrap gap-1">{v.map((x) => <Badge key={x}>{optLabel(meta, f, x)}</Badge>)}</span>;
    case "ref": {
      const t = refs?.[f.ref]?.[v];
      if (compact || f.ref === "users" || f.ref === "branches" || !meta?.entities?.[f.ref]) return <span>{t || "…"}</span>;
      return <Link to={`/erp/e/${f.ref}/${v}`} className="tap link" onClick={(ev) => ev.stopPropagation()}>{t || "Open"}</Link>;
    }
    case "refs": return <span>{v.map((x) => refs?.[f.ref]?.[x] || "…").join(", ")}</span>;
    case "file": return <FileChip file={v} />;
    case "files": return compact ? <span className="text-muted">{v.length} file{v.length === 1 ? "" : "s"}</span> : <span className="flex flex-wrap gap-1.5">{v.map((x) => <FileChip key={x.id} file={x} />)}</span>;
    case "geo": return v?.lat ? <a href={`https://www.google.com/maps/search/?api=1&query=${v.lat},${v.lng}`} target="_blank" rel="noreferrer" className="tap inline-flex items-center gap-1 link"><MapPin className="h-3.5 w-3.5" />{Number(v.lat).toFixed(5)}, {Number(v.lng).toFixed(5)}</a> : <span className="text-muted">—</span>;
    case "markdown": return compact ? <span className="line-clamp-1">{String(v).slice(0, 80)}</span> : <Markdown text={v} className="prose-site text-sm" />;
    case "textarea": return compact ? <span className="line-clamp-1">{String(v)}</span> : <span className="whitespace-pre-line">{v}</span>;
    case "json": return <JsonValue v={v} />;
    case "lines": return compact ? <span className="text-muted">{v.length} lines</span> : <LinesView f={f} rows={v} refs={refs} />;
    default: return <span>{String(v)}</span>;
  }
}

function JsonValue({ v }) {
  if (v && typeof v === "object" && v.title && v.headline) {
    return (
      <div className="rounded-md bg-canvas p-3 text-sm">
        <p className="font-medium">{v.title}</p>
        <p className="mt-1 text-muted">{v.headline.label}: <span className="font-semibold text-fg">{typeof v.headline.value === "number" ? num(v.headline.value) : v.headline.value} {v.headline.unit}</span></p>
        {v.verdict && <p className="mt-1">{v.verdict}</p>}
      </div>
    );
  }
  return <pre className="max-h-48 overflow-auto rounded-md bg-canvas p-2 text-xs">{JSON.stringify(v, null, 2)}</pre>;
}

export function FileChip({ file, onRemove }) {
  if (!file) return null;
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-edge bg-surface px-2 py-1 text-xs">
      <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted" />
      <button type="button" onClick={(ev) => { ev.stopPropagation(); openStoredFile(file); }} className="truncate hover:underline [@media(pointer:coarse)]:py-2.5">{file.name || "File"}</button>
      {onRemove && <button type="button" onClick={onRemove} className="text-muted hover:text-bad" aria-label={`Remove ${file.name}`}><X className="h-3.5 w-3.5" /></button>}
    </span>
  );
}

export function LinesView({ f, rows, refs }) {
  // no column for what no line has, and no item name beside a description that starts with it
  const has = (x) => rows.some((r) => r[x.k] !== null && r[x.k] !== undefined && r[x.k] !== "" && !(x.ro && !x.calc && !Number(r[x.k]) && typeof r[x.k] !== "string"));
  const told = f.fields.some((x) => x.k === "description") && rows.every((r) => r.description);
  const cols = f.fields.filter((x) => (x.t !== "textarea" || x.k === "description") && has(x) && !(told && x.k === "item_id")).sort((a, b) => (b.k === "description") - (a.k === "description")); // what it is comes first
  // only amounts are added up: unit rates have no meaningful total, and neither have metres plus numbers
  const totals = cols.map((c) => ((c.t === "money" && !/rate|price/i.test(c.k + c.l)) || (c.t === "number" && /amount|total/i.test(c.k)) ? rows.reduce((a, r) => a + (Number(r[c.k]) || 0), 0) : null));
  return (
    <div className="overflow-x-auto rounded-lg border border-edge">
      <table className={cn("w-full text-[14px]", cols.length >= 2 && "spi-stack")}>
        <thead className="bg-canvas text-left text-xs text-muted">
          <tr><th className="w-8 px-2 py-2 font-medium">#</th>{cols.map((c) => <th key={c.k} className={cn("whitespace-nowrap px-2 py-2 font-medium", ["money", "number", "percent"].includes(c.t) && "text-right")}>{c.l}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-edge">
          {rows.map((r, i) => (
            <tr key={i} className="align-top">
              <td className="spi-hide px-2 py-2 text-muted tabular">{i + 1}</td>
              {cols.map((c, j) => <td key={c.k} data-label={c.l} className={cn("px-2 py-2", ["money", "number", "percent"].includes(c.t) && "text-right", c.k === "description" && "min-w-[220px]", j === 0 && "spi-title")}><FieldValue f={c} v={r[c.k]} refs={refs} compact /></td>)}
            </tr>
          ))}
        </tbody>
        {rows.length > 1 && totals.some((x) => x !== null) && (
          <tfoot className="border-t border-edge bg-canvas font-semibold">
            <tr><td className="spi-hide" />{cols.map((c, i) => <td key={c.k} data-label={i === 0 ? "" : c.l} className={cn("px-2 py-2 tabular", i === 0 && totals[0] === null ? "spi-title text-left" : "text-right")}>{i === 0 && totals[0] === null ? "Total" : totals[i] === null ? "" : c.t === "money" ? inr(totals[i]) : num(totals[i])}</td>)}</tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ inputs
export function FieldInput({ f, value, onChange, refs, onRefTitle, doc, id, target }) {
  const { meta } = useAuth();
  const ro = f.ro || f.calc;
  if (ro) return <div className="flex min-h-10 items-center rounded-md bg-canvas px-3 text-sm"><FieldValue f={f} v={value} refs={refs} compact /></div>;
  switch (f.t) {
    case "textarea": return <Textarea id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value)} rows={3} />;
    case "markdown": return <Textarea id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value)} rows={5} />;
    case "number": case "money": case "percent":
      return (
        <div className="relative">
          {f.t === "money" && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted">₹</span>}
          <Input id={id} inputMode="decimal" value={value ?? ""} onChange={(e) => { const s = e.target.value.replace(/[^\d.\-]/g, ""); onChange(s === "" ? null : s); }}
            className={cn("tabular", f.t === "money" && "pl-7", (f.unit || f.t === "percent") && "pr-14")} />
          {(f.unit || f.t === "percent") && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">{f.t === "percent" ? "%" : f.unit}</span>}
        </div>
      );
    case "date": return <Input id={id} type="date" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} />;
    case "datetime": return <Input id={id} type="datetime-local" value={value ? String(value).slice(0, 16) : ""} onChange={(e) => onChange(e.target.value || null)} />;
    case "bool": return <div className="flex h-10 items-center"><Switch checked={!!value} onChange={onChange} label={value ? "Yes" : "No"} /></div>;
    case "select": return <Select id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} options={optionsFor(meta, f)} placeholder="Choose" />;
    case "multiselect": return <MultiSelect f={f} value={value || []} onChange={onChange} />;
    case "ref": return <RefPicker f={f} id={id} value={value} onChange={onChange} refs={refs} onRefTitle={onRefTitle} near={doc} target={target} />;
    case "refs": return <RefsPicker f={f} value={value || []} onChange={onChange} refs={refs} onRefTitle={onRefTitle} near={doc} target={target} />;
    case "phone": return <Input id={id} type="tel" inputMode="tel" value={value ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "email": return <Input id={id} type="email" value={value ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "file": return <FilesInput value={value ? [value] : []} onChange={(x) => onChange(x[0] || null)} max={1} photos={f.k === "photo"} />;
    case "files": return <FilesInput value={value || []} onChange={onChange} photos={f.k === "photos"} />;
    case "geo": return <GeoInput value={value} onChange={onChange} />;
    case "json": return <div className="rounded-md bg-canvas px-3 py-2 text-sm text-muted">Filled in automatically</div>;
    default: return <Input id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value)} />;
  }
}

function MultiSelect({ f, value, onChange }) {
  const { meta } = useAuth();
  const opts = optionsFor(meta, f);
  return (
    <div className="flex flex-wrap gap-1.5 rounded-md border border-edge bg-surface p-1.5">
      {opts.map((o) => {
        const on = value.includes(o.value);
        return <button key={o.value} type="button" onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])} aria-pressed={on}
          className={cn("rounded px-2 py-1 text-xs [@media(pointer:coarse)]:min-h-9 [@media(pointer:coarse)]:min-w-9", on ? "bg-ink text-white" : "bg-canvas text-fg/85 hover:bg-fg/10")}>{o.label}</button>;
      })}
    </div>
  );
}

// One lookup for every picker: records the person may choose, with the details that tell two similar ones apart.
// target = the record type being filled in; near = choices already made on the form that narrow the list.
const NEAR = ["account_id", "vendor_id", "project_id"];
export async function lookupOne(ref, id, target) {
  try { return (await api.get(`/lookup/${ref}`, { params: { id, for: target } })).data[0] || null; } catch { return null; }
}
export function useRefSearch(ref, q, enabled, { target, near, filter } = {}) {
  const [state, set] = useState({ items: [], loading: false, error: "" });
  const dq = useDebounced(q, 200);
  const extra = JSON.stringify({ for: target, ...Object.fromEntries(NEAR.map((k) => [k, near?.[k]]).filter(([, v]) => v)), ...(filter || {}) });
  useEffect(() => {
    if (!enabled) return undefined;
    let on = true;
    set((s) => ({ ...s, loading: true, error: "" }));
    const p = ref === "branches"
      ? api.get("/branches/all").then((r) => r.data.filter((b) => !dq || b.name.toLowerCase().includes(dq.toLowerCase())).map((b) => ({ id: b.id, title: b.name, sub: b.code })))
      : api.get(`/lookup/${ref}`, { params: { q: dq, ...JSON.parse(extra) } }).then((r) => r.data);
    p.then((items) => on && set({ items, loading: false, error: "" })).catch((e) => on && set({ items: [], loading: false, error: errMsg(e) }));
    return () => { on = false; };
  }, [ref, dq, enabled, extra]);
  return state;
}

export function RefPicker({ f, value, onChange, refs, onRefTitle, placeholder = "Choose", className, filter, target, near, id }) {
  const { meta } = useAuth();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(null);
  const own = near ? Object.fromEntries(Object.entries(near).filter(([k]) => k !== f.k)) : undefined; // its own value doesn't narrow it
  const { items, loading, error } = useRefSearch(f.ref, q, open, { target, near: own, filter });
  const title = value ? refs?.[f.ref]?.[value] || "Selected" : "";
  const re = meta?.entities?.[f.ref];
  const canAdd = !!QuickAdd && CAN_ADD_HERE.has(f.ref) && (re?.perm || "").includes("w");
  const pick = (it) => { onRefTitle?.(f.ref, it.id, it.title); onChange(it.id, it); setOpen(false); setQ(""); };
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" id={id} className={cn("flex h-10 w-full items-center justify-between gap-2 rounded-md border border-edge bg-surface px-3 text-left text-[15px] focus:border-ink focus:outline-none focus:ring-2 focus:ring-signal/70", className)}>
            <span className={cn("truncate", !value && "text-muted/80")}>{title || placeholder}</span>
            <span className="flex items-center gap-1">
              {value && <span role="button" tabIndex={-1} onClick={(ev) => { ev.stopPropagation(); onChange(null, null); }} className="rounded p-1 text-muted hover:text-bad" aria-label="Clear"><X className="h-4 w-4" /></span>}
              <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted" />
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[min(380px,calc(100vw-24px))] p-0" align="start">
          <div className="flex items-center gap-2 border-b border-edge px-3"><Search className="h-4 w-4 text-muted" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type to search" className="h-11 flex-1 bg-transparent text-sm outline-none focus-visible:shadow-none" /></div>
          <div className="max-h-72 overflow-y-auto p-1">
            {loading && !items.length && <p className="flex items-center gap-2 px-3 py-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Searching…</p>}
            {error && <p className="px-3 py-2 text-sm text-bad">{error}</p>}
            {!loading && !error && !items.length && <p className="px-3 py-3 text-sm text-muted">{q ? "Nothing found" : "Nothing to choose yet"}</p>}
            {items.map((it) => (
              <button key={it.id} type="button" onClick={() => pick(it)} className={cn("flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left hover:bg-fg/5", it.id === value && "bg-fg/5")}>
                <span className="min-w-0"><span className="block truncate text-[15px]">{it.title}</span>{it.sub && <span className="block truncate text-[13px] text-muted">{it.sub}</span>}</span>
                {it.id === value && <Check className="h-4 w-4 shrink-0" />}
              </button>
            ))}
          </div>
          {canAdd && <button type="button" onClick={() => { setAdding(q); setOpen(false); }} className="flex min-h-11 w-full items-center gap-2 border-t border-edge px-4 text-left text-[15px] font-medium hover:bg-canvas"><Plus className="h-4 w-4" />New {lower(re.label)}{q ? <span className="truncate font-normal text-muted">“{q}”</span> : null}</button>}
        </PopoverContent>
      </Popover>
      {adding !== null && QuickAdd && <QuickAdd open onOpenChange={(x) => !x && setAdding(null)} entityKey={f.ref} initial={{ [re.title === "name" || !re.title ? "name" : re.title]: adding || undefined, ...(own?.account_id && f.ref !== "accounts" ? { account_id: own.account_id } : {}) }}
        onSaved={(d) => { setAdding(null); pick({ id: d.id, title: titleOf(re, d, d._refs) }); }} />}
    </>
  );
}

function RefsPicker({ f, value, onChange, refs, onRefTitle, target, near }) {
  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((id) => <span key={id} className="inline-flex min-h-8 items-center gap-1 rounded-md bg-fg/[.06] px-2 py-1 text-sm">{refs?.[f.ref]?.[id] || "…"}<button type="button" onClick={() => onChange(value.filter((x) => x !== id))} aria-label="Remove" className="text-muted hover:text-bad"><X className="h-3 w-3" /></button></span>)}
        </div>
      )}
      <RefPicker f={f} value={null} onChange={(id) => id && !value.includes(id) && onChange([...value, id])} refs={refs} onRefTitle={onRefTitle} placeholder="Add" target={target} near={near} />
    </div>
  );
}

export function FilesInput({ value, onChange, max = 10, portal, photos }) {
  const ref = useRef(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function pick(list) {
    setBusy(true); setErr("");
    const out = [...value];
    for (const file of Array.from(list).slice(0, max - value.length)) {
      const fd = new FormData();
      fd.append("file", file);
      try { out.push((await api.post(portal ? "/portal/files" : "/files", fd)).data); } catch (e) { setErr(errMsg(e)); }
    }
    setBusy(false);
    onChange(out);
  }
  return (
    <div>
      {value.length > 0 && <div className="mb-2 flex flex-wrap gap-1.5">{value.map((x) => <FileChip key={x.id} file={x} onRemove={() => onChange(value.filter((y) => y.id !== x.id))} />)}</div>}
      {value.length < max && (
        <button type="button" onClick={() => ref.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files); }}
          className="flex min-h-11 w-full items-center gap-2 rounded-md border border-dashed border-steel-light px-3 text-[15px] text-fg/85 hover:border-fg/40 hover:bg-canvas">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : photos ? <Camera className="h-4 w-4" /> : <Upload className="h-4 w-4" />}{busy ? "Uploading…" : photos ? "Take or choose photos" : max > 1 ? "Choose files" : "Choose a file"}
        </button>
      )}
      <input ref={ref} type="file" multiple={max > 1} accept={photos ? "image/*" : undefined} className="hidden" onChange={async (e) => { const el = e.target; await pick(el.files); el.value = ""; }} />
      {err && <p className="mt-1 text-xs text-bad">{err}</p>}
    </div>
  );
}

function GeoInput({ value, onChange }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" loading={busy} onClick={() => {
        if (!navigator.geolocation) { setErr("Location isn't available on this device"); return; }
        setBusy(true); setErr("");
        navigator.geolocation.getCurrentPosition((p) => { onChange({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy) }); setBusy(false); },
          (e) => { setErr(e.message || "Couldn't get the location"); setBusy(false); }, { enableHighAccuracy: true, timeout: 15000 });
      }}><MapPin className="h-4 w-4" />Use my location</Button>
      {value?.lat && <span className="text-sm tabular">{Number(value.lat).toFixed(5)}, {Number(value.lng).toFixed(5)}</span>}
      {err && <span className="text-xs text-bad">{err}</span>}
    </div>
  );
}

// ------------------------------------------------------------------ line items editor
// One tidy row per line: what it is, how much, at what rate. Everything else on a line waits behind "More".
const FIRST = ["description", "item_id", "qty", "this_qty", "received_qty", "accepted_qty", "unit", "rate", "gst_rate", "amount", "invoice_id", "trade", "own", "subcon", "check", "done", "result", "point", "value", "limit", "head"];
const NUM = ["number", "money", "percent"];
const LONG = (x) => x.t === "textarea" || ["description", "name", "item", "item_id", "activity", "point", "check", "invoice_id", "action"].includes(x.k);

const GROW = "block h-10 min-h-10 resize-none py-[9px] text-[15px] leading-[1.35] [field-sizing:content] [&:not(:placeholder-shown)]:h-auto";

// Things to tick off: one tap a line, not a table
function Checklist({ f, rows, onChange }) {
  const patch = (i, p) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <div className="rounded-lg border border-edge" data-tour="lines">
      <ul className="divide-y divide-edge">
        {rows.map((r, i) => (
          <li key={i} className="flex items-center gap-1 pl-3 pr-1">
            <Checkbox checked={!!r.done} onChange={(v) => patch(i, { done: v })} label={<span className="sr-only">{r.check || `Line ${i + 1}`}</span>} className="py-3 pr-1" />
            <Input value={r.check ?? ""} onChange={(e) => patch(i, { check: e.target.value })} placeholder="What to check" className="h-11 border-transparent bg-transparent px-2 text-[15px]" />
            <button type="button" className="flex h-10 w-9 shrink-0 items-center justify-center rounded text-muted hover:bg-bad/10 hover:text-bad" aria-label={`Remove ${r.check || "this line"}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => onChange([...rows, Object.fromEntries(f.fields.filter((x) => x.default !== undefined).map((x) => [x.k, x.default]))])} className="flex min-h-11 w-full items-center gap-2 border-t border-edge px-3 text-left text-[15px] text-fg/85 hover:bg-canvas"><Plus className="h-4 w-4" />Add a line</button>
    </div>
  );
}

export function LinesEditor(props) {
  const ks = props.f.fields.map((x) => x.k).join();
  return ks === "check,done" ? <Checklist {...props} /> : <LineTable {...props} />;
}

function LineTable({ f, rows, worked, onChange, refs, onRefTitle, doc, target }) {
  const { meta } = useAuth();
  const [opened, setOpened] = useState({});
  const hasText = f.fields.some((x) => x.k === "description");
  // an item and its text share one box: type to search the item list, or just write
  const both = hasText && f.fields.some((x) => x.k === "item_id");
  // what the app keeps by itself (received so far…) shows once there is something to show
  const all = f.fields.filter((x) => !(both && x.k === "item_id") && !(x.ro && !x.calc && rows.every((r) => !Number(r[x.k]) && !(typeof r[x.k] === "string" && r[x.k]))));
  const main = all.length <= 5 ? all : all.filter((x) => FIRST.includes(x.k));
  const rest = all.filter((x) => !main.includes(x));
  const blank = () => Object.fromEntries(f.fields.filter((x) => x.default !== undefined).map((x) => [x.k, x.default]));
  const patch = (i, p) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  // what the server knows about the chosen record goes into the empty boxes of the line
  const fillFrom = (i, k, v, it) => {
    const apply = (fill) => { const r = rows[i] || {}; return Object.fromEntries(f.fields.filter((x) => x.k !== k && !x.ro && !x.calc && fill?.[x.k] !== undefined && fill[x.k] !== null && (r[x.k] === null || r[x.k] === undefined || r[x.k] === "" || r[x.k] === x.default)).map((x) => [x.k, fill[x.k]])); };
    patch(i, { [k]: v, ...apply(it?.fill) });
    if (v && !it?.fill) lookupOne(f.fields.find((x) => x.k === k).ref, v, target).then((o) => o?.fill && patchLater(i, apply(o.fill)));
  };
  // an item brings its own name, unit, rate, GST and make, also over what an item chosen before had brought
  const pickItem = (i, it) => {
    onRefTitle?.("items", it.id, it.title);
    const own = (fill) => ({ ...Object.fromEntries(f.fields.filter((x) => !x.ro && !x.calc && x.k !== "item_id" && fill?.[x.k] !== undefined && fill[x.k] !== null).map((x) => [x.k, fill[x.k]])), description: fill?.description || it.title });
    patch(i, { item_id: it.id, ...own(it.fill) });
    if (!it.fill) lookupOne("items", it.id, target).then((o) => o?.fill && patchLater(i, own(o.fill)));
  };
  const latest = useRef(rows);
  latest.current = rows;
  const patchLater = (i, p) => Object.keys(p).length && onChange(latest.current.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const cell = (x, r, i) => {
    const set = (v) => patch(i, { [x.k]: v });
    if (x.calc || x.ro) return <span className="flex h-10 items-center justify-end px-1 text-[15px] font-medium tabular"><FieldValue f={x} v={worked?.[i]?.[x.k] ?? r[x.k]} refs={refs} compact /></span>;
    if (both && x.k === "description") return <ItemText value={r.description || ""} linked={r.item_id} itemField={f.fields.find((y) => y.k === "item_id")} target={target} refs={refs} onRefTitle={onRefTitle}
      onText={(v) => patch(i, { description: v })} onUnlink={() => patch(i, { item_id: null })} onPick={(it) => pickItem(i, it)} />;
    if (x.t === "ref") return <RefPicker f={x} value={r[x.k]} onChange={(v, it) => (x.ref === "items" && it ? pickItem(i, it) : fillFrom(i, x.k, v, it))} refs={refs} onRefTitle={onRefTitle} className="h-10" target={target} near={doc} />;
    if (x.t === "textarea") return <Textarea rows={1} value={r[x.k] ?? ""} onChange={(e) => set(e.target.value)} className={GROW} />;
    if (x.t === "select") return <Select value={r[x.k] ?? ""} onChange={(e) => set(e.target.value || null)} options={optionsFor(meta, x)} placeholder="–" className="px-2 pe-7 [&+svg]:end-2" />;
    if (NUM.includes(x.t)) return <Input value={r[x.k] ?? ""} inputMode="decimal" className="h-10 px-2 text-right tabular" onChange={(e) => set(e.target.value.replace(/[^\d.\-]/g, "") || null)} />;
    if (x.t === "file") return <FilesInput value={r[x.k] ? [r[x.k]] : []} onChange={(v) => set(v[0] || null)} max={1} />;
    return <FieldInput f={x} value={r[x.k]} onChange={set} refs={refs} onRefTitle={onRefTitle} doc={doc} target={target} />;
  };
  const label = (x) => (both && x.k === "description" ? "Item or work" : `${x.l}${x.unit ? ` (${x.unit})` : ""}`);
  // columns on a computer: long text takes what is left, numbers stay narrow
  const size = (x) => (LONG(x) ? "minmax(200px,1fr)" : x.t === "bool" ? "70px" : x.t === "money" ? "116px" : NUM.includes(x.t) ? "88px" : x.k === "unit" || x.k === "gst_rate" ? "96px" : "150px");
  const roomy = main.some(LONG) ? -1 : main.findIndex((x) => !NUM.includes(x.t)); // no long text in the line: its first text box takes the space
  const cols = main.map((x, i) => (i === roomy ? "minmax(150px,1fr)" : size(x))).join(" ");
  return (
    <div className="space-y-2" data-tour="lines">
      {rows.length > 0 && (
        <div className="rounded-lg border border-edge">
          <div className="hidden gap-2 border-b border-edge bg-canvas px-3 py-2 text-[13px] text-muted lg:grid" style={{ gridTemplateColumns: `${cols} 76px` }}>{main.map((x) => <span key={x.k} className={cn("truncate", NUM.includes(x.t) && "pr-2 text-right")}>{label(x)}</span>)}<span /></div>
          <ol className="divide-y divide-edge">
            {rows.map((r, i) => (
              <li key={i} className="px-3 py-2.5">
                <div className="grid grid-cols-6 items-start gap-2 lg:[grid-template-columns:var(--cols)]" style={{ "--cols": `${cols} 76px` }}>
                  {main.map((x) => (
                    <div key={x.k} className={cn("min-w-0", LONG(x) ? "col-span-6 lg:col-span-1" : main.length <= 4 ? "col-span-3 lg:col-span-1" : "col-span-2 lg:col-span-1")}>
                      <span className="mb-0.5 block text-[12.5px] text-muted lg:sr-only">{label(x)}</span>{cell(x, r, i)}
                    </div>
                  ))}
                  <span className="order-first col-span-6 -mb-1 flex items-center justify-end gap-0.5 lg:order-none lg:col-span-1 lg:mb-0">
                    <span className="mr-auto text-[13.5px] font-semibold text-muted tabular lg:hidden">{i + 1}</span>
                    {rest.length > 0 && <button type="button" aria-expanded={!!opened[i]} onClick={() => setOpened((o) => ({ ...o, [i]: !o[i] }))} className="flex h-10 items-center rounded px-2 text-[13.5px] text-muted hover:bg-fg/5 hover:text-fg lg:w-9 lg:justify-center lg:px-0" title="More on this line"><SlidersHorizontal className="h-4 w-4" /><span className="ml-1.5 lg:sr-only">More</span></button>}
                    <button type="button" className="flex h-10 w-9 items-center justify-center rounded text-muted hover:bg-bad/10 hover:text-bad" aria-label={`Remove line ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
                  </span>
                </div>
                {opened[i] && rest.length > 0 && (
                  <div className="mt-2 grid grid-cols-2 gap-2 rounded-md bg-canvas p-3 lg:grid-cols-4">
                    {rest.map((x) => <div key={x.k} className={cn("min-w-0", LONG(x) && "col-span-2")}><span className="mb-0.5 block text-[12.5px] text-muted">{label(x)}</span>{cell(x, r, i)}</div>)}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={() => onChange([...rows, blank()])}><Plus className="h-4 w-4" />{rows.length ? "Add another line" : "Add a line"}</Button>
    </div>
  );
}

// Free text that also finds items: choosing one fills in its unit, rate and GST
function ItemText({ value, linked, itemField, target, onText, onPick, onUnlink }) {
  const [on, setOn] = useState(false);
  const [typed, setTyped] = useState(false);
  const show = on && typed && value.trim().length >= 2;
  const { items } = useRefSearch(itemField.ref, value.trim().slice(0, 40), show, { target });
  return (
    <div className="relative" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) { setOn(false); setTyped(false); } }}>
      <Textarea rows={1} value={value} placeholder="Type to find an item, or write" className={GROW} onFocus={() => setOn(true)} onChange={(e) => { onText(e.target.value); setTyped(true); }}
        onKeyDown={(e) => { if (e.key === "Escape" && show) { e.stopPropagation(); setTyped(false); } if (e.key === "Enter" && show && items.length) { e.preventDefault(); onPick(items[0]); setTyped(false); } }} />
      {show && items.length > 0 && (
        <ul className="absolute left-0 top-full z-20 mt-1 max-h-64 w-full min-w-[260px] overflow-y-auto rounded-md border border-edge bg-surface p-1 shadow-pop">
          {items.slice(0, 8).map((it) => <li key={it.id}><button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(it); setTyped(false); }} className="block w-full rounded px-2.5 py-2 text-left hover:bg-fg/5"><span className="block truncate text-[14.5px]">{it.title}</span>{it.sub && <span className="block truncate text-[12.5px] text-muted">{it.sub}</span>}</button></li>)}
        </ul>
      )}
      {linked && <button type="button" onClick={onUnlink} className="mt-0.5 inline-flex items-center gap-1 text-[12.5px] text-good" title="This line is linked to the item list, so stock follows it. Click to unlink."><Check className="h-3 w-3" />From the item list<X className="h-3 w-3 text-muted" /></button>}
    </div>
  );
}

// a line nobody touched: every box empty or still at its starting value
export const blankRow = (f, r) => Object.entries(r || {}).every(([k, v]) => { const x = f.fields.find((y) => y.k === k); return !x || x.calc || v === null || v === undefined || v === "" || v === false || (Array.isArray(v) && !v.length) || String(v) === String(x.default); });

// numbers typed as text become numbers before saving
export function cleanForSave(e, doc) {
  const out = { ...doc };
  const numT = ["number", "money", "percent"];
  for (const f of e.fields) {
    if (f.ro || f.calc) { delete out[f.k]; continue; }
    const v = out[f.k];
    if (numT.includes(f.t) && typeof v === "string") out[f.k] = v === "" ? null : Number(v);
    if (f.t === "lines" && Array.isArray(v)) {
      out[f.k] = v.filter((r) => !blankRow(f, r)).map((r) => {
        const row = { ...r };
        for (const sf of f.fields) if (numT.includes(sf.t) && typeof row[sf.k] === "string") row[sf.k] = row[sf.k] === "" ? null : Number(row[sf.k]);
        return row;
      });
    }
  }
  for (const k of Object.keys(out)) if (k.startsWith("_")) delete out[k];
  return out;
}

export function useRefCache(initial) {
  const [refs, setRefs] = useState(initial || {});
  useEffect(() => { if (initial) setRefs((r) => mergeRefs(r, initial)); }, [initial]);
  const add = (ent, id, title) => setRefs((r) => ({ ...r, [ent]: { ...(r[ent] || {}), [id]: title } }));
  return [refs, add];
}
export const mergeRefs = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b || {})) o[k] = { ...(o[k] || {}), ...v }; return o; };
export { useMemo };
