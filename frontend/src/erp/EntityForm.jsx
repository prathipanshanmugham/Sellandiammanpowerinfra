// Adding and editing any record. A form opens with the few boxes that matter; the rest wait under "More details".
// Choosing a record fills in what is already known from it (a purchase order brings its vendor, project and lines).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, lower } from "@/lib/utils";
import { todayIST } from "@/lib/format";
import { computeRecord } from "@/lib/expr";
import { Button, Dialog, Field, Sheet, Alert } from "@/components/ui/kit";
import { toast } from "sonner";
import { groupFields, visibleField } from "./lib";
import { KeyHint, MOD } from "./keys";
import { FieldInput, FieldValue, LinesEditor, blankRow, cleanForSave, lookupOne, setQuickAdd, useRefCache } from "./fields";

const FULL = ["textarea", "markdown", "lines", "files", "refs", "multiselect", "json"];
const NUMT = ["number", "money", "percent"];
const none = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);

function numberize(e, doc) {
  const out = { ...doc };
  for (const f of e.fields) {
    const v = out[f.k];
    if (NUMT.includes(f.t) && typeof v === "string") out[f.k] = v === "" ? null : Number(v);
    if (f.t === "lines" && Array.isArray(v)) out[f.k] = v.map((r) => { const row = { ...r }; for (const sf of f.fields) if (NUMT.includes(sf.t) && typeof row[sf.k] === "string") row[sf.k] = row[sf.k] === "" ? 0 : Number(row[sf.k]); return row; });
  }
  return out;
}

function defaults(e, initial) {
  const d = {};
  for (const f of e.fields) {
    if (f.default !== undefined) d[f.k] = NUMT.includes(f.t) ? Number(f.default) : f.t === "lines" ? f.default.map((r) => ({ ...r })) : f.default;
    else if (f.t === "lines") d[f.k] = !f.ro && (!e.quick || e.quick.includes(f.k)) ? [rowOf(f)] : []; // one line to start with
    else if (f.t === "date" && f.req && /^(date|.*_on|from_date|start)$/.test(f.k)) d[f.k] = todayIST();
  }
  if (e.status?.default && e.status.field) d[e.status.field] = e.status.default;
  return { ...d, ...initial };
}

const rowOf = (f) => Object.fromEntries(f.fields.filter((x) => x.default !== undefined).map((x) => [x.k, x.default]));
const openForms = []; // the save key goes to the form on top

// The state of one form: values, names of chosen records, what was filled in by itself, saving
function useRecordForm({ open, entityKey, record, initial, onSaved, only }) {
  const { meta } = useAuth();
  const e = meta?.entities?.[entityKey];
  const [doc, setDoc] = useState({});
  const [refs, addRef] = useRefCache(record?._refs);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [bad, setBad] = useState([]); // boxes still to fill in
  const saving = useRef(false); // one save at a time, even if the save key is pressed twice
  const auto = useRef({}); // box -> value that was filled in by itself, so a new choice may replace it
  const formId = `form-${entityKey}-${only ? "quick" : "full"}`;

  const fill = useCallback((values, from) => {
    if (!values || !e) return;
    const { _refs, ...rest } = values;
    Object.entries(_refs || {}).forEach(([ent, m]) => Object.entries(m).forEach(([id, t]) => addRef(ent, id, t)));
    setDoc((s) => {
      const n = { ...s };
      for (const f of e.fields) {
        const v = rest[f.k];
        if (f.k === from || f.ro || f.calc || none(v)) continue;
        const now = s[f.k];
        const untouched = f.k in auto.current && JSON.stringify(auto.current[f.k]) === JSON.stringify(now);
        const start = f.default !== undefined && String(now) === String(f.default) && !record;
        const blankLines = f.t === "lines" && (now || []).every((r) => blankRow(f, r));
        if (!none(now) && !untouched && !start && !blankLines) continue;
        const val = f.t === "lines" ? v.map((r) => ({ ...rowOf(f), ...Object.fromEntries(Object.entries(r).filter(([, x]) => x !== null && x !== undefined)) })) : v;
        n[f.k] = val;
        auto.current[f.k] = val;
      }
      return n;
    });
  }, [e, record, addRef]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !e) return;
    auto.current = {};
    setErr(""); setBad([]); setBusy("");
    if (record) { setDoc({ ...record }); return; }
    const given = Object.fromEntries(Object.entries(initial || {}).filter(([, v]) => !none(v)));
    setDoc(defaults(e, given));
    for (const [k, v] of Object.entries(given)) if (e.starts?.[k]?.[v]) fill(e.starts[k][v], k);
    // records handed over in the address (a project, an order to receive) bring their name and what they know
    let on = true;
    (async () => {
      for (const f of e.fields.filter((x) => x.t === "ref" && given[x.k] && x.ref !== "branches")) {
        const it = await lookupOne(f.ref, given[f.k], entityKey);
        if (!on || !it) continue;
        addRef(f.ref, it.id, it.title);
        fill(it.fill, f.k);
      }
      // names inside lines that came along (the invoice a payment is for)
      for (const f of e.fields.filter((x) => x.t === "lines" && given[x.k])) {
        for (const sub of f.fields.filter((x) => x.t === "ref")) {
          for (const id of new Set(given[f.k].map((r) => r[sub.k]).filter(Boolean))) {
            const it = await lookupOne(sub.ref, id, entityKey);
            if (on && it) addRef(sub.ref, it.id, it.title);
          }
        }
      }
    })();
    return () => { on = false; };
  }, [open, record?.id, entityKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const computed = useMemo(() => (e ? computeRecord(e, numberize(e, doc)) : doc), [e, doc]);
  const set = (f) => (v, it) => {
    setDoc((s) => ({ ...s, [f.k]: v }));
    setBad((b) => b.filter((x) => x !== f.k));
    if (v && e.starts?.[f.k]?.[v]) fill(e.starts[f.k][v], f.k); // the kind of test brings its readings
    if (f.t !== "ref" || !v) return;
    if (it?.fill) fill(it.fill, f.k);
    else lookupOne(f.ref, v, entityKey).then((o) => o && fill(o.fill, f.k));
  };

  // Ctrl/⌘ S or Ctrl/⌘ Enter saves, from any box
  useEffect(() => {
    if (!open) return undefined;
    openForms.push(formId);
    const on = (ev) => {
      if (!(ev.metaKey || ev.ctrlKey) || ev.altKey || !(ev.key.toLowerCase() === "s" || ev.key === "Enter") || openForms[openForms.length - 1] !== formId) return;
      ev.preventDefault();
      document.getElementById(formId)?.requestSubmit();
    };
    window.addEventListener("keydown", on, true);
    return () => { window.removeEventListener("keydown", on, true); const i = openForms.lastIndexOf(formId); if (i >= 0) openForms.splice(i, 1); };
  }, [open, formId]);

  const sf = e?.status?.field;
  const fields = (e?.fields || []).filter((f) => visibleField(f, computed) && !(f.k === sf && (e.actions || e.approval || !record)));
  async function save(submit) {
    const check = fields.filter((f) => f.req && !f.ro && !f.calc && (none(computed[f.k]) || (f.t === "lines" && computed[f.k].every((r) => blankRow(f, r)))));
    if (check.length) { setBad(check.map((f) => f.k)); setErr(check.length === 1 ? `Fill in “${check[0].l}”` : `Fill in ${check.length} more boxes: ${check.map((f) => f.l).join(", ")}`); return check; }
    if (saving.current) return null;
    saving.current = true;
    setBusy(submit ? "submit" : "save"); setErr("");
    try {
      const body = cleanForSave(e, numberize(e, doc));
      // a box that is not shown for this choice must not carry an old value along
      for (const f of e.fields) if (f.show && !visibleField(f, computed) && f.k in body && !none(body[f.k])) body[f.k] = null;
      const r = record ? await api.patch(`/e/${entityKey}/${record.id}`, body) : await api.post(`/e/${entityKey}`, body);
      let out = r.data;
      if (submit) {
        try { out = (await api.post(`/e/${entityKey}/${out.id}/action/submit`, {})).data; toast.success(out[sf] === "approved" ? `${e.label} approved` : "Sent for approval"); } catch (ex) { toast.error(`Saved as a draft. ${errMsg(ex)}`); }
      } else toast.success(record ? "Saved" : `${e.label} added${out.code ? `: ${out.code}` : ""}`);
      onSaved?.(out);
    } catch (ex) { setErr(errMsg(ex)); } finally { saving.current = false; setBusy(""); }
    return null;
  }
  return { e, doc, computed, refs, addRef, set, fields, busy, err, bad, save, formId };
}

function Box({ f, form, entityKey, wide }) {
  const { doc, computed, refs, addRef, set, bad } = form;
  const missing = bad.includes(f.k);
  const id = `${form.formId}-${f.k}`;
  return (
    <div data-tour={`field-${f.k}`} className={cn("min-w-0", (wide || FULL.includes(f.t)) && "sm:col-span-2")}>
      <Field label={`${f.l}${f.unit && !NUMT.includes(f.t) ? ` (${f.unit})` : ""}`} required={f.req && !f.ro} hint={f.help && (!f.help_if || visibleField({ show: f.help_if }, computed)) ? f.help : undefined} error={missing ? "Fill this in" : undefined} htmlFor={id}
        className={cn(missing && "[&_button]:border-bad [&_input]:border-bad [&_select]:border-bad [&_textarea]:border-bad")}>
        {f.t === "lines"
          ? <LinesEditor f={f} rows={doc[f.k] || []} worked={computed[f.k]} onChange={set(f)} refs={refs} onRefTitle={addRef} doc={computed} target={entityKey} />
          : <FieldInput f={f} id={id} value={doc[f.k]} onChange={set(f)} refs={refs} onRefTitle={addRef} doc={computed} target={entityKey} />}
      </Field>
    </div>
  );
}

// Worked out by the app: shown as a small sum under the form, never as grey boxes
function Sums({ fields, form }) {
  const rows = fields.filter((f) => (f.calc || f.ro) && f.t !== "lines" && f.t !== "json" && !none(form.computed[f.k]) && !(NUMT.includes(f.t) && !Number(form.computed[f.k])));
  if (!rows.length) return null;
  const main = [...rows].reverse().find((f) => /^(total|net|payable|receivable|amount|gross_total|net_total)$/.test(f.k));
  return (
    <dl className="ml-auto max-w-sm space-y-1.5 rounded-lg bg-canvas px-4 py-3 text-[15px]" data-tour="sums">
      {rows.map((f) => <div key={f.k} className={cn("flex items-baseline justify-between gap-6", f === main ? "border-t border-edge pt-1.5 text-[17px] font-semibold" : "text-fg/85")}><dt>{f.l}</dt><dd className="text-right tabular"><FieldValue f={f} v={form.computed[f.k]} refs={form.refs} e={form.e} compact /></dd></div>)}
    </dl>
  );
}

function Boxes({ form, entityKey, record }) {
  const { e, fields, computed, bad } = form;
  const editable = fields.filter((f) => !f.ro && !f.calc && f.t !== "json");
  const quick = e.quick?.length ? e.quick.map((k) => editable.find((f) => f.k === k)).filter(Boolean) : editable.length > 10 ? editable.filter((f) => f.req) : editable;
  // a box that must be filled in is never hidden
  const first = [...quick, ...editable.filter((f) => f.req && !quick.includes(f) && none(f.default))];
  const rest = editable.filter((f) => !first.includes(f));
  const filled = rest.filter((f) => !none(computed[f.k]) && (record || String(computed[f.k]) !== String(f.default)) && computed[f.k] !== false).length;
  const [more, setMore] = useState(false);
  const force = rest.some((f) => bad.includes(f.k));
  const groups = groupFields(rest);
  return (
    <div className="space-y-6">
      <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">{spread(first).map(([f, wide]) => <Box key={f.k} f={f} form={form} entityKey={entityKey} wide={wide} />)}</div>
      <Sums fields={fields} form={form} />
      {rest.length > 0 && (
        <section className="border-t border-edge pt-2">
          <button type="button" data-tour="more-details" onClick={() => setMore((x) => !x)} aria-expanded={more || force} className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 text-left text-[15px] font-semibold hover:bg-canvas">
            <ChevronDown className={cn("h-4 w-4 text-muted transition-transform", !(more || force) && "-rotate-90")} aria-hidden="true" />More details<span className="font-normal text-muted">{filled ? `${filled} filled in` : "only if you need them"}</span>
          </button>
          {(more || force) && (
            <div className="mt-3 space-y-6">
              {groups.map((g) => (
                <fieldset key={g.group || "main"}>
                  {g.group && groups.length > 1 && <legend className="mb-2 text-[14px] font-medium text-muted">{g.group}</legend>}
                  <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">{g.fields.map((f) => <Box key={f.k} f={f} form={form} entityKey={entityKey} />)}</div>
                </fieldset>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

// two boxes a row; a text box left alone in its row takes the whole of it
function spread(list) {
  let col = 0;
  return list.map((f, i) => {
    if (FULL.includes(f.t)) { col = 0; return [f, true]; }
    const alone = col === 0 && f.t === "text" && (!list[i + 1] || FULL.includes(list[i + 1].t));
    col = alone ? 0 : (col + 1) % 2;
    return [f, alone];
  });
}

const showFirst = (missing) => setTimeout(() => { const el = document.querySelector(`[data-tour="field-${missing[0].k}"]`); el?.scrollIntoView({ block: "center" }); el?.querySelector("input, select, textarea, button")?.focus({ preventScroll: true }); }, 30);

export function EntityFormSheet({ open, onOpenChange, entityKey, record, initial, onSaved, title }) {
  const form = useRecordForm({ open, entityKey, record, initial, onSaved });
  const { e, busy, err, formId } = form;
  if (!e) return null;
  const save = async (submit) => { const missing = await form.save(submit); if (missing?.length) showFirst(missing); };
  // things that need a yes from somebody go out in one step; a draft can still be kept
  const sends = !record && !!e.approval && (e.perm || "").includes("w");
  const wide = e.fields.some((f) => f.t === "lines" && !f.ro && (!e.quick || e.quick.includes(f.k)));
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={title || (record ? `Edit ${lower(e.label)}` : `New ${lower(e.label)}`)} description={record?.code} className={wide ? "sm:max-w-5xl" : undefined}
      footer={<>
        {err && <Alert tone="red" className="mb-1 w-full py-2">{err}</Alert>}
        <span className="kbd-hint mr-auto items-center gap-1.5 text-xs text-muted"><KeyHint k={`${MOD} S`} tone="plain" />to save</span>
        <Button variant="outline" size="lg" className="min-h-11 px-5 text-[15px]" onClick={() => onOpenChange(false)}>Cancel</Button>
        {sends && <Button variant="outline" size="lg" className="min-h-11 px-5 text-[15px]" loading={busy === "save"} disabled={!!busy} onClick={() => save(false)}>Save as draft</Button>}
        <Button data-tour="save" type="submit" form={formId} size="lg" className="min-h-11 px-6 text-[15px]" loading={busy === (sends ? "submit" : "save")} disabled={!!busy}>{sends ? "Send for approval" : "Save"}</Button>
      </>}>
      <form id={formId} onSubmit={(ev) => { ev.preventDefault(); ev.stopPropagation(); save(sends); }} noValidate>
        <Boxes form={form} entityKey={entityKey} record={record} />
      </form>
    </Sheet>
  );
}

// A short form in a window, for adding a client, vendor or item without leaving the form that needs it
function QuickAdd({ open, onOpenChange, entityKey, initial, onSaved }) {
  const form = useRecordForm({ open, entityKey, initial, onSaved, only: true });
  const { e, busy, err, formId, fields } = form;
  if (!e) return null;
  const editable = fields.filter((f) => !f.ro && !f.calc && !["lines", "json", "files", "markdown"].includes(f.t));
  const short = (e.quick || []).map((k) => editable.find((f) => f.k === k)).filter(Boolean).slice(0, 6);
  const list = [...short, ...editable.filter((f) => f.req && !short.includes(f))];
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`New ${lower(e.label)}`} description="Only the main details. You can add the rest later."
      footer={<>{err && <Alert tone="red" className="mb-1 w-full py-2">{err}</Alert>}<Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" form={formId} loading={!!busy}>Save</Button></>}>
      <form id={formId} onSubmit={(ev) => { ev.preventDefault(); ev.stopPropagation(); form.save(false); }} noValidate className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
        {list.map((f) => <Box key={f.k} f={f} form={form} entityKey={entityKey} />)}
      </form>
    </Dialog>
  );
}
setQuickAdd(QuickAdd);
