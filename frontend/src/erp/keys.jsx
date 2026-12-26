// Keyboard shortcuts for the staff app.
// One listener (in the layout) handles the app-wide keys; a screen adds its own with usePageKeys (N for new on a
// list, E for edit on a record…). Single keys never fire while typing in a field or while a window or menu is open.
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Keyboard } from "lucide-react";
import { useMedia, store } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/ui/kit";
import { GO } from "./guide";

export const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent || "");
export const MOD = MAC ? "⌘" : "Ctrl";
export const FINE = "(hover: hover) and (pointer: fine)";

// ---- page keys ------------------------------------------------------------------------------------------------
const page = new Map(); // key -> handlers, newest last
export function usePageKeys(map, enabled = true) {
  const ref = useRef(map);
  ref.current = map;
  const names = enabled ? Object.keys(map).filter((k) => map[k]).join(" ") : "";
  useEffect(() => {
    if (!names) return undefined;
    const added = names.split(" ").map((k) => {
      const h = (e) => ref.current[k]?.(e);
      page.set(k, [...(page.get(k) || []), h]);
      return [k, h];
    });
    return () => added.forEach(([k, h]) => page.set(k, (page.get(k) || []).filter((x) => x !== h)));
  }, [names]);
}
const pageHandler = (k) => { const hs = page.get(k); return hs?.length ? hs[hs.length - 1] : null; };

function typing(t) {
  if (!t || t === document.body) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  return tag === "INPUT" && !["checkbox", "radio", "button", "submit", "reset"].includes((t.type || "").toLowerCase());
}
const overlayOpen = () => !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');

// ---- the app-wide listener ------------------------------------------------------------------------------------
export function useErpKeys({ goTargets, openFind, openHelp, openKeys }) {
  const nav = useNavigate();
  const [goHint, setGoHint] = useState(false);
  const pending = useRef(null);
  const latest = useRef({});
  latest.current = { goTargets, openFind, openHelp, openKeys, nav };
  useEffect(() => {
    const stopGo = () => { clearTimeout(pending.current); pending.current = null; setGoHint(false); };
    const on = (e) => {
      if (e.defaultPrevented || e.isComposing) return;
      const { goTargets: targets, openFind: find, openHelp: help, openKeys: keysList, nav: go } = latest.current;
      const k = e.key;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && !e.shiftKey && k.toLowerCase() === "k") { e.preventDefault(); stopGo(); find(); return; }
      if (mod && !e.altKey && k === "/") { e.preventDefault(); stopGo(); keysList(); return; }
      if (mod || e.altKey || typing(e.target) || overlayOpen()) { if (pending.current) stopGo(); return; }
      if (pending.current) {
        stopGo();
        const t = targets.find((g) => g[0] === k.toLowerCase());
        if (t && !e.shiftKey) { e.preventDefault(); go(t[1]); }
        return;
      }
      if (k === "?") { e.preventDefault(); help(); return; }
      if (e.repeat) return;
      const key = k.length === 1 ? (e.shiftKey ? null : k.toLowerCase()) : k;
      if (!key) return;
      if (key === "g" && targets.length) { e.preventDefault(); setGoHint(true); pending.current = setTimeout(stopGo, 1800); return; }
      const h = pageHandler(key);
      if (h) { if (h(e) !== false) e.preventDefault(); return; }
      if (key === "/") { e.preventDefault(); find(); }
    };
    window.addEventListener("keydown", on);
    return () => { window.removeEventListener("keydown", on); clearTimeout(pending.current); };
  }, []);
  return goHint;
}

// ---- bits of UI -------------------------------------------------------------------------------------------------
// A key hint that only shows on computers (mouse and keyboard), never on phones and tablets
const HINT = { plain: "border-edge bg-canvas text-muted", dark: "border-white/30 text-white/80", signal: "border-ink/25 text-ink/70", outline: "border-edge text-muted" };
export function KeyHint({ k, className, tone = "plain" }) {
  return (
    <span className={cn("kbd-hint items-center gap-0.5", className)} aria-hidden="true">
      {String(k).split(" ").map((x, i) => <kbd key={i} className={cn("rounded border px-1 font-sans text-[11px] font-medium leading-[16px]", HINT[tone])}>{x}</kbd>)}
    </span>
  );
}
const Keys = ({ k }) => (
  <span className="flex shrink-0 items-center gap-1">
    {k.split(" ").map((x, i) => x === "then" || x === "or" ? <span key={i} className="text-xs text-muted">{x}</span> : <kbd key={i} className="min-w-[26px] rounded-md border border-edge bg-canvas px-1.5 py-0.5 text-center font-sans text-[12.5px] font-medium text-fg/85 shadow-[inset_0_-1px_0_rgb(var(--fg)/.08)]">{x}</kbd>)}
  </span>
);

// Shown for a moment after pressing G
export function GoHint({ show, targets }) {
  if (!show) return null;
  return (
    <div role="status" className="fixed bottom-5 left-1/2 z-50 w-[min(640px,calc(100vw-24px))] -translate-x-1/2 rounded-xl bg-ink px-4 py-3 text-white shadow-pop">
      <p className="mb-2 text-[13px] text-white/70">Go to… press a letter</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13.5px]">
        {targets.map(([k, , label]) => <li key={k} className="flex items-center gap-1.5"><kbd className="rounded border border-white/25 px-1.5 font-sans text-[12px] uppercase text-signal-bright">{k}</kbd>{label}</li>)}
      </ul>
    </div>
  );
}

const ROW = "flex items-center justify-between gap-4 py-1.5 text-[14.5px]";
function Group({ title, rows }) {
  return (
    <section>
      <h3 className="mb-1 text-[13px] font-semibold text-muted">{title}</h3>
      <ul className="divide-y divide-edge">{rows.map(([k, text]) => <li key={k + text} className={ROW}><span>{text}</span><Keys k={k} /></li>)}</ul>
    </section>
  );
}

// Every keyboard shortcut on one page. How the app works is taught in Learn, not here.
export function KeysDialog({ open, onOpenChange, goTargets }) {
  const fine = useMedia(FINE);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} wide title="Keyboard shortcuts" description="Keys that save clicks. None of them is needed: everything also works with the mouse or a finger.">
      {!fine && <p className="mb-3 rounded-lg bg-canvas px-3 py-2 text-[13.5px] text-muted"><Keyboard className="mr-1.5 inline h-4 w-4 align-[-3px]" aria-hidden="true" />These work on a laptop or desktop, or a tablet with a keyboard.</p>}
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
        <div className="space-y-5">
          <Group title="Anywhere" rows={[[`${MOD} K`, "Find anything"], ["?", "Help for this screen"], ["Esc", "Close a window or menu"]]} />
          <Group title="On a list" rows={[["/", "Search this list"], ["N", "Add a new record"], ["J or K", "Move down or up the rows"], ["Enter", "Open the highlighted row"], ["[ or ]", "Previous or next page"]]} />
          <Group title="On a record" rows={[["E", "Edit"], ["[ or ]", "Previous or next section"]]} />
          <Group title="In a form" rows={[[`${MOD} S or ${MOD} Enter`, "Save"], ["Esc", "Close without saving"]]} />
        </div>
        <section>
          <h3 className="mb-1 text-[13px] font-semibold text-muted">Go to: press G, then the letter</h3>
          <ul className="divide-y divide-edge">{goTargets.map(([k, , label]) => <li key={k} className={ROW}><span>{label}</span><Keys k={`G then ${k.toUpperCase()}`} /></li>)}</ul>
        </section>
      </div>
    </Dialog>
  );
}

// Recently opened screens and records, for search
const RECENT = (uid) => `spi_recent_${uid || "me"}`;
export function remember(uid, item) {
  if (!item?.to || !item.label) return;
  const list = (store.get(RECENT(uid), []) || []).filter((x) => x.to !== item.to);
  store.set(RECENT(uid), [{ ...item, at: Date.now() }, ...list].slice(0, 8));
}
export const recent = (uid) => store.get(RECENT(uid), []) || [];

export { GO };
