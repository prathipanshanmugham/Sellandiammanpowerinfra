import { useEffect, useMemo, useState } from "react";
import { useInstallFlow } from "@/components/InstallApp";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import * as RDialog from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { Menu as MenuIcon, X, Search, Bell, ChevronDown, LogOut, User, ExternalLink, Building2, CheckCheck, Moon, Sun, Download, CircleHelp, Plus, History, Keyboard } from "lucide-react";
import { api, branchApi, useBranchPick, useDebounced, useMedia, store, IS_DEMO } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, lower } from "@/lib/utils";
import { ago, initials } from "@/lib/format";
import { Logo } from "@/components/brand/Logo";
import { Icon } from "@/components/ui/icons";
import { Kbd, Skeleton, Menu, MenuTrigger, MenuContent, MenuItem, MenuSeparator, MenuLabel, Popover, PopoverTrigger, PopoverContent, Badge, Button } from "@/components/ui/kit";
import { useApi, useInvalidate } from "./lib";
import { buildNav, specialFor } from "./nav";
import { describe, keywords, goKeyFor, GO } from "./guide";
import { useErpKeys, GoHint, HelpDialog, KeyHint, remember, recent, MOD, FINE } from "./keys";
import { Empty } from "@/components/ui/kit";
import ErrorBoundary from "@/components/ErrorBoundary";

// Demo-only banner slot (role switcher) supplied by the preview build
let demoBar = null;
export const setDemoBar = (C) => { demoBar = C; };

function useTheme() {
  const [t, setT] = useState(() => store.get("spi_theme", "light"));
  useEffect(() => { document.documentElement.dataset.spiTheme = t; store.set("spi_theme", t); return () => { document.documentElement.dataset.spiTheme = "light"; }; }, [t]);
  return [t, setT];
}

function Sidebar({ sections, onNavigate, counts }) {
  const loc = useLocation();
  const { meta } = useAuth();
  const [closed, setClosed] = useState(() => store.get("spi_nav_closed", {}));
  const toggle = (n) => { const c = { ...closed, [n]: !closed[n] }; setClosed(c); store.set("spi_nav_closed", c); };
  return (
    <nav aria-label="Staff menu" className="scrollbar-thin flex-1 overflow-y-auto px-2 pb-6">
      {sections.map((s) => {
        const active = s.items.some((i) => loc.pathname === i.to || (i.to !== "/erp" && loc.pathname.startsWith(`${i.to}/`)));
        const open = active || !closed[s.name];
        return (
          <div key={s.name} className="mt-3">
            <button type="button" onClick={() => toggle(s.name)} aria-expanded={open} className="flex w-full items-center justify-between rounded px-2 py-1 text-[13px] font-semibold text-white/65 hover:text-white/85">
              {s.name}<ChevronDown className={cn("h-3.5 w-3.5 transition-transform", !open && "-rotate-90")} />
            </button>
            {open && (
              <ul className="mt-0.5 space-y-px">
                {s.items.map((i) => (
                  <li key={i.to}>
                    <NavLink to={i.to} end={i.end} onClick={onNavigate} title={[describe(i, meta), goKeyFor(i.to) && `Shortcut: G then ${goKeyFor(i.to).toUpperCase()}`].filter(Boolean).join("\n") || undefined}
                      className={({ isActive }) => cn("flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[14.5px] text-white/85 hover:bg-white/[.06] hover:text-white", (isActive || (!i.end && loc.pathname.startsWith(`${i.to}/`))) && "bg-white/[.09] font-medium text-white")}>
                      <Icon name={i.icon} className="h-4 w-4 shrink-0 text-white/65" />
                      <span className="truncate">{i.label}</span>
                      {i.badge && counts?.[i.badge] > 0 && <span className="ml-auto rounded-full bg-signal px-1.5 text-[12px] font-bold text-ink tabular">{counts[i.badge]}</span>}
                    </NavLink>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );
}

function BranchPicker() {
  const { user } = useAuth();
  const pick = useBranchPick();
  const { data: all } = useApi("/branches/all", null, { staleTime: 10 * 60e3 });
  const invalidate = useInvalidate();
  const allowed = useMemo(() => {
    if (!all) return [];
    return user.branch_ids?.length ? all.filter((b) => user.branch_ids.includes(b.id)) : all;
  }, [all, user]);
  if (!all || allowed.length < 2) return null;
  const cur = allowed.find((b) => b.id === pick);
  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" className="hidden h-9 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-sm hover:bg-canvas md:flex">
          <Building2 className="h-4 w-4 text-muted" /><span className="max-w-[140px] truncate">{cur ? cur.name.replace("Head office — ", "") : "All branches"}</span><ChevronDown className="h-3.5 w-3.5 text-muted" />
        </button>
      </MenuTrigger>
      <MenuContent align="end">
        <MenuLabel>Show records for</MenuLabel>
        <MenuItem onSelect={() => { branchApi.set(""); invalidate(); }}>{!pick && <CheckCheck className="h-4 w-4" />}All my branches</MenuItem>
        {allowed.map((b) => <MenuItem key={b.id} onSelect={() => { branchApi.set(b.id); invalidate(); }}>{pick === b.id && <CheckCheck className="h-4 w-4" />}{b.name}</MenuItem>)}
      </MenuContent>
    </Menu>
  );
}

function Notifications() {
  const nav = useNavigate();
  const { data, refetch } = useApi("/notifications", null, { refetchInterval: 60e3 });
  const [open, setOpen] = useState(false);
  const unread = data?.unread || 0;
  async function readAll() { await api.post("/notifications/read", {}); refetch(); }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="relative flex h-9 w-9 items-center justify-center rounded-md text-fg/80 hover:bg-fg/5 hover:text-fg" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}>
          <Bell className="h-[18px] w-[18px]" />
          {unread > 0 && <span className="absolute right-1 top-1 min-w-[16px] rounded-full bg-bad px-1 text-center text-[11px] font-bold leading-4 text-white tabular">{unread > 99 ? "99+" : unread}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(380px,calc(100vw-24px))] p-0">
        <div className="flex items-center justify-between border-b border-edge px-4 py-2.5"><p className="text-sm font-semibold">Notifications</p>{unread > 0 && <button type="button" onClick={readAll} className="tap text-xs text-cable hover:underline">Mark all read</button>}</div>
        <ul className="max-h-[60vh] divide-y divide-edge overflow-y-auto">
          {!data?.items.length && <li className="px-4 py-8 text-center text-sm text-muted">You're all caught up</li>}
          {data?.items.slice(0, 30).map((n) => (
            <li key={n.id}>
              <button type="button" onClick={async () => { setOpen(false); if (!n.read) api.post("/notifications/read", { ids: [n.id] }).then(() => refetch()); if (n.link) nav(n.link); }}
                className={cn("block w-full px-4 py-2.5 text-left hover:bg-canvas", !n.read && "bg-signal-soft/30")}>
                <p className={cn("text-sm", !n.read && "font-semibold")}>{n.title}</p>
                {n.body && <p className="line-clamp-2 text-xs text-muted">{n.body}</p>}
                <p className="mt-0.5 text-[12px] text-muted">{ago(n.created_at)}</p>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

// Things people add most, offered first when the search box is empty
const QUICK_NEW = ["leads", "activities", "dprs", "purchase_requests", "tickets", "expenses", "tasks"];
const HELP_ITEM = { to: "#help", label: "Help & keyboard shortcuts", Ic: CircleHelp, section: "Help", kw: "help shortcuts keyboard keys how guide", desc: "" };
const ME_ITEM = { to: "/erp/me", label: "My profile & attendance", Ic: User, section: "You" };
const GROUP = "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted";
const ITEM = "flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-sm data-[selected=true]:bg-fg/5";

function Palette({ open, setOpen, sections, onHelp }) {
  const nav = useNavigate();
  const { meta, user } = useAuth();
  const fine = useMedia(FINE);
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 220);
  const { data: hits } = useApi(dq.trim().length >= 2 ? "/search" : null, { q: dq.trim() });
  useEffect(() => { if (!open) setQ(""); }, [open]);
  const items = useMemo(() => [...sections.flatMap((s) => s.items.map((i) => ({ ...i, section: s.name }))), ME_ITEM, HELP_ITEM]
    .map((i) => ({ ...i, desc: i.desc ?? describe(i, meta), kw: i.kw ?? keywords(i) })), [sections, meta]);
  const creatable = useMemo(() => Object.entries(meta?.entities || {})
    .filter(([, e]) => (e.perm || "").includes("w") && !e.readonly && e.key !== "approvals")
    .map(([k, e]) => ({ key: k, label: `New ${lower(e.label)}`, plural: e.plural, icon: e.icon, kw: keywords({ key: k }) })), [meta]);
  const ql = q.trim().toLowerCase();
  const asNew = /^(new|add|create|\+)\b\s*/.test(ql);
  const words = ql.replace(/^(new|add|create|\+)\b\s*/, "").split(/\s+/).filter(Boolean);
  const score = (label, other) => {
    const l = label.toLowerCase();
    if (!words.length) return 1;
    if (!words.every((w) => l.includes(w) || other.includes(w))) return 0;
    return (l.startsWith(words[0]) ? 4 : 0) + words.filter((w) => l.includes(w)).length * 2 + 1;
  };
  const pages = ql && !asNew ? items.map((i) => [i, score(lower(i.label), `${i.section} ${i.kw} ${i.desc}`.toLowerCase())]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([i]) => i) : [];
  const news = ql
    ? creatable.map((c) => [c, score(c.label.replace(/^New /, ""), `${c.plural} ${c.kw}`.toLowerCase())]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).slice(0, asNew ? 8 : 3).map(([c]) => c)
    : QUICK_NEW.map((k) => creatable.find((c) => c.key === k)).filter(Boolean).slice(0, 4);
  const recents = ql ? [] : recent(user?.id).slice(0, 6);
  const go = (to) => { setOpen(false); if (to === "#help") onHelp(); else nav(to); };
  const goItem = (i) => (
    <Command.Item key={i.to} value={`page:${i.to}`} onSelect={() => go(i.to)} className={ITEM}>
      {i.Ic ? <i.Ic className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" /> : <Icon name={i.icon} className="h-4 w-4 shrink-0 text-muted" />}
      <span className="min-w-0"><span className="block truncate">{i.label}</span>{ql && i.desc && <span className="block truncate text-xs text-muted">{i.desc}</span>}</span>
      <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted">{goKeyFor(i.to) && <KeyHint k={`G ${goKeyFor(i.to).toUpperCase()}`} />}<span className="hidden sm:inline">{i.section}</span></span>
    </Command.Item>
  );
  const newGroup = news.length > 0 && (
    <Command.Group heading="Add new" className={cn("mt-1", GROUP)}>
      {news.map((c) => (
        <Command.Item key={c.key} value={`new:${c.key}`} onSelect={() => go(`/erp/e/${c.key}?new=1`)} className={ITEM}>
          <Plus className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><span className="truncate">{c.label}</span><span className="ml-auto hidden shrink-0 text-xs text-muted sm:inline">{c.plural}</span>
        </Command.Item>
      ))}
    </Command.Group>
  );
  return (
    <RDialog.Root open={open} onOpenChange={setOpen}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-50 bg-ink/50" />
        <RDialog.Content className="fixed left-1/2 top-[8vh] z-50 w-[calc(100vw-24px)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl bg-surface shadow-pop sm:top-[12vh]" aria-describedby={undefined}>
          <RDialog.Title className="sr-only">Search</RDialog.Title>
          <Command shouldFilter={false} loop>
            <div className="flex items-center gap-2 border-b border-edge px-4"><Search className="h-4 w-4 text-muted" />
              <Command.Input value={q} onValueChange={setQ} placeholder="Search records, screens, or type “new”…" className="h-12 min-w-0 flex-1 bg-transparent text-[16px] outline-none focus-visible:shadow-none focus-visible:outline-none" autoFocus /><span className="kbd-hint"><Kbd>Esc</Kbd></span></div>
            <Command.List className="max-h-[60vh] overflow-y-auto p-2">
              <Command.Empty className="px-3 py-6 text-center text-sm text-muted">{ql.length < 2 ? "Type a name, number or what you want to do" : "Nothing found. Try another word, such as “indent”, “salary” or “breakdown”."}</Command.Empty>
              {recents.length > 0 && (
                <Command.Group heading="Recently opened" className={GROUP}>
                  {recents.map((r) => (
                    <Command.Item key={r.to} value={`recent:${r.to}`} onSelect={() => go(r.to)} className={ITEM}>
                      {r.icon ? <Icon name={r.icon} className="h-4 w-4 shrink-0 text-muted" /> : <History className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />}<span className="truncate">{r.label}</span><span className="ml-auto hidden shrink-0 text-xs text-muted sm:inline">{r.sub}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {asNew && newGroup}
              {pages.length > 0 && <Command.Group heading="Screens" className={cn("mt-1", GROUP)}>{pages.map(goItem)}</Command.Group>}
              {hits?.length > 0 && (
                <Command.Group heading="Records" className={cn("mt-1", GROUP)}>
                  {hits.map((h) => (
                    <Command.Item key={`${h.entity}:${h.id}`} value={`rec:${h.entity}:${h.id}`} onSelect={() => go(`/erp/e/${h.entity}/${h.id}`)} className={ITEM}>
                      <Icon name={h.icon} className="h-4 w-4 shrink-0 text-muted" /><span className="truncate">{h.title}</span>{h.code && h.code !== h.title && <span className="shrink-0 text-xs text-muted tabular">{h.code}</span>}<span className="ml-auto shrink-0 text-xs text-muted">{h.entity_label}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {!asNew && newGroup}
            </Command.List>
            {fine && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-edge px-4 py-2 text-xs text-muted"><span><Kbd>↑</Kbd> <Kbd>↓</Kbd> move</span><span><Kbd>Enter</Kbd> open</span><button type="button" onClick={() => go("#help")} className="ml-auto inline-flex items-center gap-1 hover:text-fg"><Keyboard className="h-3.5 w-3.5" aria-hidden="true" />All shortcuts <Kbd>{MOD} /</Kbd></button></div>}
          </Command>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

export default function ErpLayout() {
  const { user, meta, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [theme, setTheme] = useTheme();
  const sections = useMemo(() => buildNav(meta, user), [meta, user]);
  const goTargets = useMemo(() => { const open = new Set(sections.flatMap((x) => x.items.map((i) => i.to))); return GO.filter((g) => g[1] === "/erp/me" || open.has(g[1])); }, [sections]);
  const openHelp = () => { setPalette(false); setHelp(true); };
  const goHint = useErpKeys({ goTargets, openPalette: () => setPalette((x) => !x), openHelp });
  const sp = specialFor(loc.pathname);
  const blocked = !!(sp?.need && !(user?.permissions?.[sp.need[0]] || "").includes(sp.need[1]));
  const { data: inbox } = useApi(user ? "/approvals/inbox" : null, null, { refetchInterval: 120e3 });
  useEffect(() => { setDrawer(false); }, [loc.pathname]);
  useEffect(() => {
    const h = () => openHelp();
    const sr = () => setPalette(true);
    window.addEventListener("spi:help", h);
    window.addEventListener("spi:search", sr);
    return () => { window.removeEventListener("spi:help", h); window.removeEventListener("spi:search", sr); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // remember screens for "Recently opened" in search (records remember themselves once loaded)
  useEffect(() => {
    const hit = sections.flatMap((x) => x.items.map((i) => ({ ...i, section: x.name }))).find((i) => i.to === loc.pathname);
    if (hit) remember(user?.id, { to: hit.to, label: hit.label, sub: hit.section, icon: hit.icon });
  }, [loc.pathname, sections, user?.id]);
  const install = useInstallFlow(loc.pathname);
  const [hideTip, setHideTip] = useState(() => { try { return localStorage.getItem("spi_install_tip") === "1"; } catch { return false; } });
  const dismissTip = () => { setHideTip(true); try { localStorage.setItem("spi_install_tip", "1"); } catch { /* private mode */ } };
  const DemoBar = IS_DEMO ? demoBar : null;
  const side = (
    <>
      <div className="flex h-14 shrink-0 items-center px-4"><Link to="/erp" aria-label="Dashboard"><Logo theme="dark" compact /></Link></div>
      <Sidebar sections={sections} counts={{ approvals: inbox?.count }} onNavigate={() => setDrawer(false)} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-white/10 p-3 text-xs text-white/65" style={{ paddingBottom: "max(.75rem, env(safe-area-inset-bottom))" }}>
        <Link to="/" className="inline-flex min-h-[32px] items-center gap-1 hover:text-white">Open the website<ExternalLink className="h-3 w-3" /></Link>
        {install.show && <button type="button" onClick={install.start} className="inline-flex min-h-[32px] items-center gap-1 hover:text-white"><Download className="h-3 w-3" />Install the app</button>}
      </div>
    </>
  );
  return (
    <div className={cn("min-h-screen bg-canvas", DemoBar && "pt-10")}>
      {DemoBar && <DemoBar />}
      <aside className={cn("fixed bottom-0 left-0 z-30 hidden w-[248px] flex-col bg-ink lg:flex", DemoBar ? "top-10" : "top-0")}>{side}</aside>
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-ink/50" onClick={() => setDrawer(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col bg-ink" style={{ paddingLeft: "env(safe-area-inset-left)", boxSizing: "content-box" }}>{side}<button type="button" onClick={() => setDrawer(false)} className="absolute right-2 top-3 rounded-md p-2 text-white/85" aria-label="Close menu"><X className="h-5 w-5" /></button></aside>
        </div>
      )}
      <div className="lg:pl-[248px]">
        <header className={cn("sticky z-20 flex h-14 items-center gap-2 border-b border-edge bg-surface/95 px-3 backdrop-blur sm:px-5", DemoBar ? "top-10" : "top-0")}>
          <button type="button" className="rounded-md p-2 lg:hidden" onClick={() => setDrawer(true)} aria-label="Open menu"><MenuIcon className="h-5 w-5" /></button>
          <button type="button" onClick={() => setPalette(true)} className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-edge bg-canvas px-3 text-left text-sm text-muted hover:border-fg/25 sm:max-w-md">
            <Search className="h-4 w-4 shrink-0" /><span className="truncate">Search or jump to…</span><KeyHint k={`${MOD} K`} className="ml-auto" />
          </button>
          <div className="ml-auto flex items-center gap-1.5">
            <BranchPicker />
            <button type="button" onClick={openHelp} className="flex h-9 w-9 items-center justify-center rounded-md text-fg/80 hover:bg-fg/5 hover:text-fg" aria-label="Help and keyboard shortcuts" title="Help & keyboard shortcuts (?)"><CircleHelp className="h-[18px] w-[18px]" /></button>
            <Notifications />
            <Menu>
              <MenuTrigger asChild>
                <button type="button" className="flex items-center gap-2 rounded-md p-1 pr-2 hover:bg-fg/5" aria-label="Your account">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink text-xs font-bold text-signal-bright">{initials(user?.name)}</span>
                  <span className="hidden text-left leading-tight md:block"><span className="block max-w-[140px] truncate text-sm font-medium">{user?.name}</span><span className="block max-w-[140px] truncate text-[12px] text-muted">{user?.role_label}</span></span>
                </button>
              </MenuTrigger>
              <MenuContent>
                <MenuItem onSelect={() => nav("/erp/me")}><User className="h-4 w-4" />My profile, attendance & security</MenuItem>
                <MenuItem onSelect={openHelp}><CircleHelp className="h-4 w-4" />Help & keyboard shortcuts</MenuItem>
                {install.show && <MenuItem onSelect={install.start}><Download className="h-4 w-4" />Install the app</MenuItem>}
                <MenuItem onSelect={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}{theme === "dark" ? "Light mode" : "Dark mode"}</MenuItem>
                <MenuSeparator />
                <MenuItem onSelect={async () => { await logout(); nav("/erp/login"); }}><LogOut className="h-4 w-4" />Sign out</MenuItem>
              </MenuContent>
            </Menu>
          </div>
        </header>
        <main id="main" className="mx-auto max-w-[1400px] px-3 py-5 sm:px-5 lg:px-7" style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}>
          {install.show && !hideTip && (
            <div className="mb-4 flex items-center gap-3 rounded-xl border border-edge bg-surface p-3 shadow-card lg:hidden">
              <img src="/icon-192.png?v=3" alt="" className="h-10 w-10 shrink-0 rounded-lg border border-edge" />
              <p className="min-w-0 flex-1 text-sm leading-snug"><span className="font-semibold">Use SPI ERP as an app</span><span className="block text-muted">Home-screen icon, full screen, faster to open.</span></p>
              <Button size="sm" onClick={install.start}>Install</Button>
              <button type="button" onClick={dismissTip} className="-mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted hover:bg-fg/5" aria-label="Hide this"><X className="h-4 w-4" /></button>
            </div>
          )}
          {meta ? <ErrorBoundary resetKey={loc.pathname}>{blocked ? <Empty title="This screen isn't part of your role" text="Ask your administrator if you need it." className="py-24" /> : <Outlet />}</ErrorBoundary> : <div className="space-y-4"><Skeleton className="h-10 w-1/3" /><Skeleton className="h-64" /></div>}
        </main>
      </div>
      <Palette open={palette} setOpen={setPalette} sections={sections} onHelp={openHelp} />
      <HelpDialog open={help} onOpenChange={setHelp} goTargets={goTargets} />
      <GoHint show={goHint} targets={goTargets} />
      {install.dialog}
    </div>
  );
}

export { Badge, Button };
