// Any list of records. One search box, one status choice, one Filter button; the rest is in the ⋯ menu.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Plus, Search, Download, ChevronUp, ChevronDown, X, SlidersHorizontal, Trash2, ChevronLeft, ChevronRight, Inbox, MoreHorizontal, FileText, CheckSquare, LayoutGrid, List as ListIcon, UserRound } from "lucide-react";
import { api, errMsg, openFile, store, useMedia, COMPACT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, lower } from "@/lib/utils";
import { num, todayIST } from "@/lib/format";
import { Button, Input, Select, Empty, Skeleton, Menu, MenuTrigger, MenuContent, MenuItem, MenuSeparator, Confirm, Checkbox, Alert, Dialog, Field, Sheet } from "@/components/ui/kit";
import { toast } from "sonner";
import { useApi, useInvalidate, fieldOf, namesOf, optionsFor, shortLabel, can, statusField } from "./lib";
import { FieldValue, RefPicker } from "./fields";
import { EntityFormSheet } from "./EntityForm";
import { PageHead, usePageTitle } from "./ui";
import { usePageKeys, KeyHint, FINE } from "./keys";
import { describeFor, useLearn } from "./learn/lessons";

const PAGE = 50;
const ROW_ON = "bg-fg/[.06] shadow-[inset_3px_0_0_#FFC400] hover:bg-fg/[.06]";
const RIGHT = ["money", "number", "percent"];
const MINE = ["assigned_to", "technician_id", "engineer_id", "manager_id", "owner_id"];

export default function EntityListPage() {
  const { key } = useParams();
  return <EntityList key={key} entityKey={key} />;
}

// fixed: values every row has (the project whose page this is on); own: boxes that would say the same in every row
export function EntityList({ entityKey, fixed = {}, own = [], embedded, title, onOpen }) {
  const { meta } = useAuth();
  const { lang } = useLearn();
  const e = meta?.entities?.[entityKey];
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const local = useState({});
  // embedded lists (inside a record) keep their own filters; full pages keep them in the address bar
  const params = embedded ? local[0] : Object.fromEntries([...sp.entries()].filter(([k]) => k !== "new"));
  const setMany = (change) => {
    const apply = (o) => { const n = { ...o, ...change }; if (!("page" in change)) delete n.page; return Object.fromEntries(Object.entries(n).filter(([, v]) => v !== "" && v !== null && v !== undefined)); };
    if (embedded) local[1](apply); else setSp(new URLSearchParams(apply(params)), { replace: true });
  };
  const setParam = (k, v) => setMany({ [k]: v });
  const [q, setQ] = useState(params.q || "");
  useEffect(() => { const t = setTimeout(() => { if ((params.q || "") !== q) setParam("q", q); }, 300); return () => clearTimeout(t); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const size = embedded ? 20 : PAGE;
  const query = { ...params, ...fixed, size };
  const { data, isLoading, error, isFetching } = useApi(e && can(e, "r") ? `/e/${entityKey}` : null, query);
  const [creating, setCreating] = useState(!embedded && sp.get("new") === "1");
  const [picking, setPicking] = useState(false); // ticking several rows
  const [sel, setSel] = useState([]);
  const [del, setDel] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const invalidate = useInvalidate();
  const mobile = useMedia(COMPACT);
  const fine = useMedia(FINE);
  usePageTitle(title || e?.plural, !embedded);
  // "New …" from the menu or a button elsewhere: ?new=1&project_id=… opens the form with those values, and leaves the
  // address again at once, so Back never opens a second form
  const wantNew = !embedded && sp.get("new") === "1";
  const fromUrl = () => Object.fromEntries([...sp.entries()].map(([k, v]) => [e?.fields.find((f) => f.k === k), v]).filter(([f]) => f).map(([f, v]) => {
    if (f.t === "bool") return [f.k, v === "true"]; // text in an address is always text
    if (f.t === "lines") { try { return [f.k, JSON.parse(v)]; } catch { return [f.k, []]; } }
    return [f.k, f.t === "refs" || f.t === "multiselect" ? v.split(",") : v];
  }));
  const [start, setStart] = useState(null);
  useEffect(() => { if (wantNew && e) { setStart(fromUrl()); setCreating(true); setSp({}, { replace: true }); } }, [wantNew, !!e]); // eslint-disable-line react-hooks/exhaustive-deps
  // keyboard: a highlighted row (J/K), Enter to open, N for new, / to search, [ ] for pages
  const [cur, setCur] = useState(-1);
  useEffect(() => { setCur(-1); }, [data]);
  useEffect(() => { if (cur >= 0) document.querySelector(`[data-row="${cur}"]`)?.scrollIntoView({ block: "nearest" }); }, [cur]);
  const searchRef = useRef(null);
  const keys = useRef({});
  const call = (k) => (ev) => (keys.current[k] ? keys.current[k](ev) : false);
  usePageKeys({ n: call("n"), "/": call("/"), j: call("j"), k: call("k"), Enter: call("Enter"), "[": call("["), "]": call("]") }, !embedded);

  if (!meta) return <div className="p-6"><Skeleton className="h-64" /></div>;
  if (!e) return <Empty title="This list isn't part of your work" text="Ask your administrator if you need it." className="py-24" />;
  const sf = statusField(e);
  const fixedKeys = [...Object.keys(fixed), ...own];
  // the name with its number under it, then up to four facts, the status last
  const status = sf ? fieldOf(e, sf) : null;
  const heads = (e.head || []).filter((k) => !fixedKeys.includes(k));
  const cols = (e.show || (e.list || []).slice(0, 7)).filter((k) => !fixedKeys.includes(k) && k !== e.title && k !== "code" && k !== sf && !heads.slice(0, 1).includes(k)).map((k) => fieldOf(e, k)).filter(Boolean).slice(0, 4);
  const first = fieldOf(e, heads[0] || e.title || "name");
  const filters = (e.filters || []).filter((k) => k !== sf && !fixedKeys.includes(k)).map((k) => fieldOf(e, k)).filter(Boolean);
  const day = (e.fields.find((f) => f.t === "date" && (e.list || []).includes(f.k)) || {}).k;
  const sort = params.sort || e.sort || "-created_at";
  const toggleSort = (k) => setParam("sort", sort === k ? `-${k}` : sort === `-${k}` ? "" : k);
  const page = Number(params.page || 1);
  const pages = data ? Math.max(1, Math.ceil(data.total / size)) : 1;
  const open = (d) => (onOpen ? onOpen(d) : nav(`/erp/e/${entityKey}/${d.id}`));
  const mineKey = MINE.find((k) => e.fields.some((f) => f.k === k));
  const picked = filters.filter((f) => params[f.k]).length + (params.from || params.to ? 1 : 0) + (mobile && params.mine ? 1 : 0);
  const narrowed = picked + (params.status ? 1 : 0) + (!mobile && params.mine ? 1 : 0);
  const states = e.status?.states || [];
  const prefill = embedded ? fixed : start || (wantNew ? fromUrl() : {});
  const canNew = can(e, "w") && !e.readonly;
  const rows = data?.items || [];
  const focusFree = () => { const a = document.activeElement; return !a || a === document.body || !!a.closest?.("[data-rows]"); };
  const names = (d) => namesOf(meta, e, d, data?.refs, fixedKeys);
  const addNew = () => { setStart(null); setCreating(true); };
  keys.current = {
    n: canNew ? addNew : null,
    "/": () => { searchRef.current?.focus(); searchRef.current?.select(); },
    j: rows.length ? () => setCur((c) => Math.min(c + 1, rows.length - 1)) : null,
    k: rows.length ? () => setCur((c) => Math.max(c - 1, 0)) : null,
    Enter: () => (cur >= 0 && rows[cur] && focusFree() ? open(rows[cur]) : false),
    "[": page > 1 ? () => setParam("page", String(page - 1)) : null,
    "]": page < pages ? () => setParam("page", String(page + 1)) : null,
  };
  const closeNew = (v) => { setCreating(v); if (!v) setStart(null); };
  const newForm = entityKey === "payroll_runs"
    ? <PayrollDialog open={creating} onOpenChange={closeNew} onDone={(d) => { setCreating(false); invalidate("/e/payroll_runs"); nav(`/erp/e/payroll_runs/${d.id}`); }} />
    : <EntityFormSheet open={creating} onOpenChange={closeNew} entityKey={entityKey} initial={prefill} onSaved={(d) => { setCreating(false); invalidate(`/e/${entityKey}`); invalidate("/dashboard"); invalidate("/counts"); if (embedded) return; if (can(e, "r")) nav(`/erp/e/${entityKey}/${d.id}`); else closeNew(false); }} />;
  const word = lower(e.label);
  if (!can(e, "r")) {
    return (
      <div>
        <Empty title={`You can add ${lower(e.plural)}, but not see the list`} text="What you add goes to the team that handles it. You'll be told when it moves." className="py-20"
          action={can(e, "w") && <Button onClick={addNew}><Plus className="h-4 w-4" />New {word}</Button>} />
        {newForm}
      </div>
    );
  }

  async function bulkDelete(reason) {
    const r = await api.post(`/e/${entityKey}/bulk`, { op: "delete", ids: sel, reason });
    toast.success(`Deleted ${r.data.done}`);
    if (r.data.errors.length) toast.error(r.data.errors[0].error);
    setSel([]); setPicking(false);
    invalidate(`/e/${entityKey}`);
  }
  const exportAs = (fmt) => openFile(`/e/${entityKey}/export/${fmt}?${new URLSearchParams(Object.fromEntries(Object.entries({ ...params, ...fixed }).filter(([, v]) => v))).toString()}`, { name: `${entityKey}.${fmt}` });
  const tools = !embedded && (can(e, "e") || (can(e, "d") && !mobile));

  return (
    <div className={embedded ? "" : "pb-6"}>
      {!embedded && (
        <PageHead title={title || e.plural} sub={describeFor({ key: entityKey, d: e.help }, lang)}
          actions={<>
            {entityKey === "leads" && <ViewSwitch now="list" />}
            {canNew && <Button size="lg" className="min-h-11 px-5 text-[15px]" data-tour="list-new" onClick={addNew} title={fine ? `New ${word} (N)` : undefined}><Plus className="h-5 w-5" />New {word}</Button>}
          </>} />
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-full flex-1 sm:min-w-[180px] sm:max-w-sm sm:flex-[1_1_220px]" data-tour={embedded ? undefined : "list-search"}>
          <span className="sr-only">Search {e.plural}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" />
          <Input ref={searchRef} value={q} onChange={(ev) => setQ(ev.target.value)} placeholder={`Search ${mobile && data ? `${num(data.total)} ` : ""}${lower(e.plural)}`} className="h-10 pl-10 pr-8 text-[15px]"
            onKeyDown={(ev) => { if (ev.key === "Escape" && !embedded) { ev.preventDefault(); ev.currentTarget.blur(); } if (ev.key === "ArrowDown" && !embedded && rows.length) { ev.preventDefault(); ev.currentTarget.blur(); setCur(0); } }} />
          {!embedded && !q && <KeyHint k="/" tone="outline" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />}
        </label>
        {states.length > 0 && <div className="min-w-0 flex-1 sm:w-[190px] sm:flex-none" data-tour={embedded ? undefined : "list-status"}><Select value={params.status || ""} aria-label="Status" onChange={(ev) => setParam("status", ev.target.value)} className="text-[15px]" placeholder={sf === "stage" ? "Every stage" : "Every status"}
          options={[...states, ...(params.status && !states.some((s) => s.value === params.status) ? [{ value: params.status, label: "Several" }] : [])]} /></div>}
        {(filters.length > 0 || day || (mobile && mineKey)) && !embedded && <Button variant="outline" data-tour="list-filter" className="h-10 text-[15px]" onClick={() => setFiltering(true)}><SlidersHorizontal className="h-4 w-4" />Filter{picked ? <span className="rounded-full bg-ink px-1.5 text-[12px] font-bold leading-5 text-white tabular">{picked}</span> : null}</Button>}
        {mineKey && !embedded && <Button variant={params.mine ? "dark" : "outline"} aria-pressed={!!params.mine} className={cn("h-10 text-[15px] font-medium", states.length > 0 && "hidden sm:inline-flex")} onClick={() => setParam("mine", params.mine ? "" : "1")}><UserRound className="h-4 w-4" />Mine</Button>}
        {narrowed > 0 && <Button variant="ghost" className="h-10 px-2.5" onClick={() => { if (embedded) local[1]({}); else setSp({}, { replace: true }); setQ(""); }}><X className="h-4 w-4" />Clear</Button>}
        <div className="ml-auto flex items-center gap-1">
          {!embedded && data && <span className="hidden px-1 text-sm text-muted tabular sm:inline">{num(data.total)}</span>}
          {embedded && canNew && <Button variant="outline" onClick={addNew}><Plus className="h-4 w-4" />New {word}</Button>}
          {tools && (
            <Menu>
              <MenuTrigger asChild><Button variant="ghost" size="icon" className="h-10 w-10" aria-label="More for this list" data-tour="list-more"><MoreHorizontal className="h-5 w-5" /></Button></MenuTrigger>
              <MenuContent>
                {can(e, "e") && <><MenuItem onSelect={() => exportAs("xlsx")}><Download className="h-4 w-4" />Download as Excel</MenuItem><MenuItem onSelect={() => exportAs("pdf")}><FileText className="h-4 w-4" />Download as PDF</MenuItem></>}
                {can(e, "d") && !mobile && <>{can(e, "e") && <MenuSeparator />}<MenuItem onSelect={() => { setPicking((x) => !x); setSel([]); }}><CheckSquare className="h-4 w-4" />{picking ? "Stop selecting" : "Select several"}</MenuItem></>}
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>
      {picking && (
        <div className="mb-3 flex items-center gap-3 rounded-lg bg-ink px-4 py-2 text-sm text-white">
          <span>{sel.length ? `${sel.length} selected` : "Tick the rows you want"}</span>
          {sel.length > 0 && <Button size="sm" variant="danger" onClick={() => setDel(true)}><Trash2 className="h-4 w-4" />Delete</Button>}
          <Button size="sm" variant="light" className="ml-auto" onClick={() => { setSel([]); setPicking(false); }}>Done</Button>
        </div>
      )}
      {error ? <Alert tone="red">{errMsg(error)}</Alert> : isLoading ? <Skeleton className="h-72" /> : !rows.length ? (
        <div className="rounded-xl border border-edge bg-surface"><Empty icon={Inbox} title={narrowed || params.q ? "Nothing matches" : `No ${lower(e.plural)} yet`}
          text={narrowed || params.q ? "Try another word, or press Clear." : canNew ? `Press “New ${word}” to add the first one.` : undefined}
          action={!narrowed && !params.q && canNew ? <Button onClick={addNew}><Plus className="h-4 w-4" />New {word}</Button> : null} /></div>
      ) : mobile ? (
        <ul data-rows="" data-tour={embedded ? undefined : "list-rows"} className="grid overflow-hidden rounded-xl border border-edge bg-surface sm:grid-cols-2 [&>li]:border-b [&>li]:border-edge sm:[&>li:nth-child(odd)]:border-r [&>li:last-child]:border-b-0 sm:[&>li:nth-last-child(2):nth-child(odd)]:border-b-0">
          {rows.map((d, n) => {
            const amount = [...cols].reverse().find((c) => c.t === "money" && /total|amount|value|net|price|balance/.test(c.k) && d[c.k]);
            const { main, under } = names(d);
            return (
              <li key={d.id} data-row={n}>
                <button type="button" onClick={() => open(d)} className={cn("block w-full px-4 py-3 text-left active:bg-canvas", n === cur && ROW_ON)}>
                  <span className="flex items-start justify-between gap-3">
                    <span className="line-clamp-2 min-w-0 text-[15.5px] font-semibold leading-snug">{main}</span>
                    {status && d[sf] && <span className="shrink-0"><FieldValue f={status} v={d[sf]} e={e} compact /></span>}
                  </span>
                  <span className="mt-1 flex items-baseline justify-between gap-3 text-[13.5px] text-muted">
                    <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5">{under && <span className="tabular">{under}</span>}{cols.filter((c) => c !== amount && c.k !== "created_at" && c.t !== "bool" && !(amount && c.t === "money") && d[c.k] !== null && d[c.k] !== undefined && d[c.k] !== "").slice(0, 2).map((c) => <span key={c.k} className="max-w-[60vw] truncate"><FieldValue f={c} v={d[c.k]} refs={data.refs} e={e} compact /></span>)}</span>
                    {amount && <span className="shrink-0 text-[15px] font-semibold text-fg"><FieldValue f={amount} v={d[amount.k]} compact />{amount.k === "balance" && " left"}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className={cn("overflow-hidden rounded-xl border border-edge bg-surface", isFetching && "opacity-80")}>
          <div className="overflow-x-auto">
            <table className="w-full table-fixed text-[15px]" data-tour={embedded ? undefined : "list-rows"}>
              <colgroup>{picking && <col className="w-11" />}<col />{cols.map((c, i) => <col key={c.k} className={cn(WIDTH(c), i > 1 && "hidden xl:table-column")} />)}{status && <col className="w-[172px]" />}</colgroup>
              <thead className="border-b border-edge bg-canvas text-left text-[13px] text-muted">
                <tr>
                  {picking && <th className="w-10 px-3 py-2.5"><Checkbox checked={sel.length === rows.length} onChange={(v) => setSel(v ? rows.map((d) => d.id) : [])} /></th>}
                  <Th label={first?.k === "code" ? e.label : shortLabel(first?.l) || e.label} k={heads.length ? "code" : e.title || "name"} sort={sort} onSort={toggleSort} />
                  {cols.map((c, i) => <Th key={c.k} label={shortLabel(c.l)} k={c.k} right={RIGHT.includes(c.t)} sort={sort} onSort={toggleSort} className={i > 1 && "hidden xl:table-cell"} />)}
                  {status && <Th label={status.l} k={sf} sort={sort} onSort={toggleSort} />}
                </tr>
              </thead>
              <tbody data-rows="" className="divide-y divide-edge">
                {rows.map((d, n) => {
                  const { main, under } = names(d);
                  return (
                    <tr key={d.id} data-row={n} onClick={() => (picking ? setSel((s) => (s.includes(d.id) ? s.filter((x) => x !== d.id) : [...s, d.id])) : open(d))} className={cn("cursor-pointer hover:bg-canvas/70", n === cur && ROW_ON)}>
                      {picking && <td className="px-3 py-2.5" onClick={(ev) => ev.stopPropagation()}><Checkbox checked={sel.includes(d.id)} onChange={(v) => setSel(v ? [...sel, d.id] : sel.filter((x) => x !== d.id))} /></td>}
                      <td className="px-3 py-2.5">
                        <Link to={`/erp/e/${entityKey}/${d.id}`} onClick={(ev) => { if (onOpen || picking) ev.preventDefault(); }} title={main} className="block truncate font-semibold hover:underline">{main}</Link>
                        {under && <span className="block truncate text-[13px] text-muted tabular">{under}</span>}
                      </td>
                      {cols.map((c, i) => <td key={c.k} className={cn("px-3 py-2.5", RIGHT.includes(c.t) && "whitespace-nowrap text-right", i > 1 && "hidden xl:table-cell")}><span className="block truncate"><FieldValue f={c} v={d[c.k]} refs={data.refs} e={e} compact /></span></td>)}
                      {status && <td className="whitespace-nowrap px-3 py-2.5">{d[sf] ? <FieldValue f={status} v={d[sf]} e={e} compact /> : <span className="text-muted">—</span>}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-end gap-2 text-sm">
          <span className="text-muted tabular">Page {page} of {pages}</span>
          <Button variant="outline" size="sm" className="h-10 w-10 px-0" disabled={page <= 1} onClick={() => setParam("page", String(page - 1))} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Button>
          <Button variant="outline" size="sm" className="h-10 w-10 px-0" disabled={page >= pages} onClick={() => setParam("page", String(page + 1))} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Button>
        </div>
      )}
      {newForm}
      {filtering && <FilterSheet mine={!!mineKey} filters={filters} day={day ? fieldOf(e, day) : null} params={params} refs={data?.refs} onClose={() => setFiltering(false)} onApply={(v) => { setMany(v); setFiltering(false); }} />}
      <Confirm open={del} onOpenChange={setDel} title={`Delete ${sel.length} ${lower(sel.length === 1 ? e.label : e.plural)}?`} text="They leave the list. The activity log keeps a record." tone="danger" confirmLabel="Delete" reason onConfirm={bulkDelete} />
    </div>
  );
}

const WIDTH = (c) => ({ money: "w-[132px]", number: "w-[104px]", percent: "w-[88px]", date: "w-[122px]", datetime: "w-[176px]", bool: "w-[96px]", phone: "w-[142px]", select: "w-[160px]", email: "w-[220px]" }[c.t] || (c.k === "created_at" ? "w-[176px]" : "w-[188px]"));

function Th({ label, k, right, sort, onSort, className }) {
  const s = sort === k ? "ascending" : sort === `-${k}` ? "descending" : undefined;
  return (
    <th scope="col" className={cn("px-3 py-2.5 font-medium", right && "text-right", className)} aria-sort={s}>
      <button type="button" onClick={() => onSort(k)} className="inline-flex max-w-full items-center gap-1 hover:text-fg"><span className="truncate">{label}</span>{s === "ascending" ? <ChevronUp className="h-3 w-3" /> : s === "descending" ? <ChevronDown className="h-3 w-3" /> : null}</button>
    </th>
  );
}

// Leads can be seen as a list or as a board with one column per stage. The last choice is kept; phones start with the list,
// because a board there shows one column at a time.
export const leadsView = (phone) => store.get("spi_leads_view", phone ? "list" : "board");
export function ViewSwitch({ now }) {
  const cls = (on) => cn("inline-flex min-h-11 items-center gap-1.5 px-3.5 text-[15px]", on ? "bg-ink font-semibold text-white" : "bg-surface text-fg/85 hover:bg-canvas");
  return (
    <span className="inline-flex overflow-hidden rounded-md border border-steel-light" data-tour="view-switch">
      <Link to="/erp/crm" onClick={() => store.set("spi_leads_view", "board")} aria-current={now === "board" ? "page" : undefined} className={cls(now === "board")}><LayoutGrid className="h-4 w-4" />Board</Link>
      <Link to="/erp/e/leads" onClick={() => store.set("spi_leads_view", "list")} aria-current={now === "list" ? "page" : undefined} className={cls(now === "list")}><ListIcon className="h-4 w-4" />List</Link>
    </span>
  );
}

function FilterSheet({ mine, filters, day, params, refs, onClose, onApply }) {
  const { meta } = useAuth();
  const [v, setV] = useState(() => Object.fromEntries([...filters.map((f) => f.k), "from", "to", "mine"].map((k) => [k, params[k] || ""])));
  const [names, setNames] = useState(refs || {});
  const set = (k) => (x) => setV((s) => ({ ...s, [k]: x || "" }));
  return (
    <Sheet open onOpenChange={(x) => !x && onClose()} title="Filter" className="sm:max-w-md"
      footer={<><Button variant="outline" size="lg" className="min-h-11 px-5 text-[15px]" onClick={() => onApply(Object.fromEntries(Object.keys(v).map((k) => [k, ""])))}>Clear all</Button><Button size="lg" className="min-h-11 px-6 text-[15px]" onClick={() => onApply({ ...v, ...(day && (v.from || v.to) ? { date_field: day.k } : { date_field: "" }) })}>Show</Button></>}>
      <div className="space-y-4">
        {mine && <Checkbox checked={!!v.mine} onChange={(x) => set("mine")(x ? "1" : "")} label="Only mine" className="py-1 text-[15.5px]" />}
        {filters.map((f) => (
          <Field key={f.k} label={f.l}>
            {f.t === "select" ? <Select value={v[f.k]} onChange={(ev) => set(f.k)(ev.target.value)} options={optionsFor(meta, f)} placeholder="Any" />
              : f.t === "ref" ? <RefPicker f={f} value={v[f.k] || null} onChange={set(f.k)} refs={names} onRefTitle={(ent, id, t) => setNames((r) => ({ ...r, [ent]: { ...(r[ent] || {}), [id]: t } }))} placeholder="Any" />
                : f.t === "bool" ? <Select value={v[f.k]} onChange={(ev) => set(f.k)(ev.target.value)} options={[{ value: "true", label: "Yes" }, { value: "false", label: "No" }]} placeholder="Any" />
                  : <Input value={v[f.k]} onChange={(ev) => set(f.k)(ev.target.value)} />}
          </Field>
        ))}
        {day && <div className="grid grid-cols-2 gap-3"><Field label={`${day.l} from`}><Input type="date" value={v.from} onChange={(ev) => set("from")(ev.target.value)} /></Field><Field label="To"><Input type="date" value={v.to} onChange={(ev) => set("to")(ev.target.value)} /></Field></div>}
      </div>
    </Sheet>
  );
}

// Salaries are worked out from attendance, so a new payroll only needs its month
function PayrollDialog({ open, onOpenChange, onDone }) {
  const [month, setMonth] = useState(() => { const d = new Date(`${todayIST().slice(0, 7)}-15T00:00:00Z`); if (Number(todayIST().slice(8)) < 20) d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function make() {
    setBusy(true); setErr("");
    try { const r = await api.post("/hr/payroll/generate", { month }); toast.success("Payroll ready to check"); onDone(r.data); } catch (ex) { setErr(errMsg(ex)); } finally { setBusy(false); }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Make the monthly payroll" description="The app works out each person's pay from salary, attendance, unpaid leave and advances. You check it before it goes for approval."
      footer={<>{err && <Alert tone="red" className="mb-1 w-full py-2">{err}</Alert>}<Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button data-tour="save" loading={busy} onClick={make}>Work it out</Button></>}>
      <div data-tour="field-month"><Field label="Month" required><Input type="month" value={month} max={todayIST().slice(0, 7)} onChange={(ev) => setMonth(ev.target.value)} /></Field></div>
    </Dialog>
  );
}
