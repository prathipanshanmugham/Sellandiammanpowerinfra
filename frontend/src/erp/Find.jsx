// "Find": one box for records, screens, things to add and lessons. Opens with Ctrl K, the search field or the menu.
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import * as RDialog from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { Search, Plus, History, User, BookOpen, Keyboard } from "lucide-react";
import { useDebounced, useMedia } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, lower } from "@/lib/utils";
import { Icon } from "@/components/ui/icons";
import { Kbd, keepForTour } from "@/components/ui/kit";
import { useApi } from "./lib";
import { allItems, addList, APPROVALS, LEARN } from "./nav";
import { keywords, SCREENS } from "./guide";
import { recent, MOD, FINE } from "./keys";
import { LESSONS, lessonText, useLearn } from "./learn/lessons";

const GROUP = "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-muted";
const ITEM = "flex cursor-pointer items-center gap-3 rounded-md px-2 py-2.5 text-sm data-[selected=true]:bg-fg/5";

export function Find({ open, setOpen, areas, start = "", onKeys }) {
  const nav = useNavigate();
  const { meta, user } = useAuth();
  const fine = useMedia(FINE);
  const { lang } = useLearn();
  const [q, setQ] = useState("");
  useEffect(() => { setQ(open ? start : ""); }, [open, start]);
  const dq = useDebounced(q, 220);
  const { data: hits } = useApi(open && dq.trim().length >= 2 && !/^new\b/i.test(dq) ? "/search" : null, { q: dq.trim() });
  const screens = useMemo(() => [{ to: "/erp", label: "Home", icon: "house", area: "", d: SCREENS["/erp"].d }, { ...APPROVALS, area: "", d: SCREENS["/erp/approvals"].d }, ...allItems(areas),
    { ...LEARN, area: "Help", d: SCREENS["/erp/learn"].d }, { to: "/erp/me", label: "My profile & attendance", Ic: User, area: "", d: SCREENS["/erp/me"].d }].map((i) => ({ ...i, kw: keywords(i) })), [areas]);
  const addable = useMemo(() => Object.entries(meta?.entities || {}).filter(([k, e]) => (e.perm || "").includes("w") && !e.readonly && k !== "approvals")
    .map(([k, e]) => ({ key: k, label: e.label, plural: e.plural, icon: e.icon, kw: keywords({ key: k }) })), [meta]);
  const ql = q.trim().toLowerCase();
  const asNew = /^(new|add|create|\+)(\s|$)/.test(ql);
  const words = ql.replace(/^(new|add|create|\+)(\s+|$)/, "").split(/\s+/).filter(Boolean);
  const score = (label, other) => {
    const l = label.toLowerCase();
    if (!words.length) return 1;
    if (!words.every((w) => l.includes(w) || other.includes(w))) return 0;
    return (l.startsWith(words[0]) ? 4 : 0) + words.filter((w) => l.includes(w)).length * 2 + 1;
  };
  const best = (list, f, n) => list.map((i) => [i, f(i)]).filter(([, s]) => s).sort((a, b) => b[1] - a[1]).slice(0, n).map(([i]) => i);
  const pages = ql && !asNew ? best(screens, (i) => score(i.label, `${i.area} ${i.kw} ${i.d}`.toLowerCase()), 6) : [];
  const adds = ql ? best(addable, (c) => score(c.label, `${c.plural} ${c.kw}`.toLowerCase()), asNew ? 12 : 3) : addList(meta, user?.role).slice(0, 4);
  const lessons = ql && !asNew ? best(LESSONS.filter((l) => !l.need || l.need(meta, user)), (l) => score(lessonText(l, "en").title, `${lessonText(l, "ta").title} ${l.kw || ""}`.toLowerCase()), 2) : [];
  const recents = ql ? [] : recent(user?.id).slice(0, 5);
  const go = (to) => { setOpen(false); nav(to); };
  const row = (key, value, to, icon, label, sub, right) => (
    <Command.Item key={key} value={value} onSelect={() => go(to)} className={ITEM}>
      {icon}<span className="min-w-0 flex-1"><span className="block truncate">{label}</span>{sub && <span className="block truncate text-xs text-muted">{sub}</span>}</span>
      {right && <span className="hidden shrink-0 text-xs text-muted sm:inline">{right}</span>}
    </Command.Item>
  );
  const ic = (name) => <Icon name={name} className="h-4 w-4 shrink-0 text-muted" />;
  return (
    <RDialog.Root open={open} onOpenChange={setOpen}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-50 bg-ink/50" />
        <RDialog.Content className="fixed left-1/2 top-2 z-50 w-[calc(100vw-16px)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl bg-surface shadow-pop sm:top-[12vh]" aria-describedby={undefined} onInteractOutside={keepForTour}>
          <RDialog.Title className="sr-only">Find</RDialog.Title>
          <Command shouldFilter={false} loop>
            <div className="flex items-center gap-2 border-b border-edge px-4"><Search className="h-5 w-5 text-muted" />
              <Command.Input value={q} onValueChange={setQ} placeholder="Name, number, or what you want to do" className="h-14 min-w-0 flex-1 bg-transparent text-[16px] outline-none focus-visible:shadow-none focus-visible:outline-none" autoFocus /><span className="kbd-hint"><Kbd>Esc</Kbd></span></div>
            <Command.List className="max-h-[65vh] overflow-y-auto p-2">
              <Command.Empty className="px-3 py-8 text-center text-sm text-muted">{ql.length < 2 ? "Type a client, a phone number, a bill number or a word like “salary”" : "Nothing found. Try another word, such as “indent”, “salary” or “breakdown”."}</Command.Empty>
              {recents.length > 0 && <Command.Group heading="Opened last" className={GROUP}>{recents.map((r) => row(r.to, `recent:${r.to}`, r.to, r.icon ? ic(r.icon) : <History className="h-4 w-4 shrink-0 text-muted" />, r.label, null, r.sub))}</Command.Group>}
              {hits?.length > 0 && <Command.Group heading="Records" className={GROUP}>{hits.slice(0, 12).map((h) => row(`${h.entity}:${h.id}`, `rec:${h.entity}:${h.id}`, `/erp/e/${h.entity}/${h.id}`, ic(h.icon), h.title, h.code !== h.title ? h.code : null, h.entity_label))}</Command.Group>}
              {pages.length > 0 && <Command.Group heading="Screens" className={GROUP}>{pages.map((i) => row(i.to, `page:${i.to}`, i.to, i.Ic ? <i.Ic className="h-4 w-4 shrink-0 text-muted" /> : ic(i.icon), i.label, i.d, i.area))}</Command.Group>}
              {lessons.length > 0 && <Command.Group heading="Learn how" className={GROUP}>{lessons.map((l) => row(`l:${l.id}`, `lesson:${l.id}`, `/erp/learn/${l.id}`, <BookOpen className="h-4 w-4 shrink-0 text-muted" />, lessonText(l, lang).title))}</Command.Group>}
              {adds.length > 0 && <Command.Group heading="Add new" className={GROUP}>{adds.map((c) => row(`n:${c.key}`, `new:${c.key}`, `/erp/e/${c.key}?new=1`, <Plus className="h-4 w-4 shrink-0 text-muted" />, `New ${lower(c.label)}`))}</Command.Group>}
            </Command.List>
            {fine && <div className={cn("flex items-center gap-4 border-t border-edge px-4 py-2 text-xs text-muted")}><span><Kbd>↑</Kbd> <Kbd>↓</Kbd> move</span><span><Kbd>Enter</Kbd> open</span><button type="button" onClick={() => { setOpen(false); onKeys(); }} className="ml-auto inline-flex items-center gap-1 hover:text-fg"><Keyboard className="h-3.5 w-3.5" aria-hidden="true" />Shortcuts <Kbd>{MOD} /</Kbd></button></div>}
          </Command>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
