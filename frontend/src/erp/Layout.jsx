import { useEffect, useMemo, useState } from "react";
import { useInstallFlow } from "@/components/InstallApp";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import * as RDialog from "@radix-ui/react-dialog";
import { X, Search, Bell, ChevronDown, ChevronRight, LogOut, User, ExternalLink, Building2, CheckCheck, Moon, Sun, Download, CircleHelp, Plus, LayoutGrid, BookOpen, Keyboard } from "lucide-react";
import { api, branchApi, useBranchPick, store, IS_DEMO } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, lower } from "@/lib/utils";
import { ago, initials } from "@/lib/format";
import { Logo, Mark } from "@/components/brand/Logo";
import { Icon } from "@/components/ui/icons";
import { Skeleton, Menu, MenuTrigger, MenuContent, MenuItem, MenuSeparator, MenuLabel, Popover, PopoverTrigger, PopoverContent, Badge, Button, Empty, keepForTour } from "@/components/ui/kit";
import ErrorBoundary from "@/components/ErrorBoundary";
import { useApi, useInvalidate } from "./lib";
import { APPROVALS, LEARN, addList, allItems, areaOf, barAreas, buildAreas, specialFor } from "./nav";
import { GO } from "./guide";
import { useErpKeys, GoHint, KeysDialog, KeyHint, remember, MOD } from "./keys";
import { Find } from "./Find";
import { HelpPanel } from "./learn/HelpPanel";
import { TourHost } from "./learn/Tour";
import { LearnProvider } from "./learn/lessons";

// Demo-only banner slot (role switcher) supplied by the preview build
let demoBar = null;
export const setDemoBar = (C) => { demoBar = C; };

function useTheme() {
  const [t, setT] = useState(() => store.get("spi_theme", "light"));
  useEffect(() => { document.documentElement.dataset.spiTheme = t; store.set("spi_theme", t); return () => { document.documentElement.dataset.spiTheme = "light"; }; }, [t]);
  return [t, setT];
}

// ------------------------------------------------------------------ the menu (computers)
const ROW = "relative flex min-h-[42px] items-center gap-3 rounded-md px-3 text-[15px] text-white/85 hover:bg-white/[.07] hover:text-white";
const Count = ({ n }) => (n > 0 ? <span className="ml-auto rounded-full bg-signal px-1.5 text-[12px] font-bold leading-5 text-ink tabular">{n > 99 ? "99+" : n}</span> : null);

function SideMenu({ areas, here, waiting }) {
  const loc = useLocation();
  const on = (i) => loc.pathname === i.to || loc.pathname.startsWith(`${i.to}/`) || i.also?.some((k) => loc.pathname.startsWith(`/erp/e/${k}`));
  return (
    <nav aria-label="Staff menu" className="scrollbar-thin flex-1 overflow-y-auto px-2.5 pb-4 pt-1">
      <ul className="space-y-0.5" data-tour="menu">
        <li><NavLink to="/erp" end data-tour="home" className={({ isActive }) => cn(ROW, isActive && "bg-white/[.1] font-semibold text-white")}><Icon name="house" className="h-[18px] w-[18px] shrink-0 text-white/70" />Home</NavLink></li>
        {waiting !== null && <li><NavLink to={APPROVALS.to} data-tour="approvals" className={({ isActive }) => cn(ROW, isActive && "bg-white/[.1] font-semibold text-white")}><Icon name={APPROVALS.icon} className="h-[18px] w-[18px] shrink-0 text-white/70" />Approvals<Count n={waiting} /></NavLink></li>}
        {areas.map((a) => {
          const open = here?.key === a.key;
          const list = [...a.main, ...(a.more.length ? [{ to: `/erp/area/${a.key}`, label: "More", hub: true }] : [])];
          return (
            <li key={a.key}>
              <Link to={a.to} data-tour={`area-${a.key}`} aria-expanded={list.length > 1 ? open : undefined} className={cn(ROW, open && "font-semibold text-white")}>
                <Icon name={a.icon} className={cn("h-[18px] w-[18px] shrink-0", open ? "text-signal" : "text-white/70")} />{a.label}
                {list.length > 1 && <ChevronRight className={cn("ml-auto h-4 w-4 text-white/45 transition-transform", open && "rotate-90")} aria-hidden="true" />}
              </Link>
              {open && list.length > 1 && (
                <ul className="mb-1.5 ml-[21px] mt-0.5 border-l border-white/15 pl-2.5">
                  {list.map((i) => {
                    const now = i.hub ? false : on(i);
                    return (
                      <li key={i.to + i.label}>
                        <Link to={i.to} data-tour={`item-${i.key || i.id || "more"}`} aria-current={now ? "page" : undefined} className={cn("flex min-h-[34px] items-center rounded-md px-2.5 text-[14.5px] text-white/75 hover:bg-white/[.07] hover:text-white", now && "bg-white/[.1] font-semibold text-white", i.hub && "text-white/60")}>{i.label}{i.hub && <ChevronRight className="ml-1 h-3.5 w-3.5" aria-hidden="true" />}</Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

// ------------------------------------------------------------------ branch, notifications, account
function useBranches() {
  const { user } = useAuth();
  const pick = useBranchPick();
  const { data: all } = useApi("/branches/all", null, { staleTime: 10 * 60e3 });
  const invalidate = useInvalidate();
  const list = useMemo(() => (!all ? [] : user.branch_ids?.length ? all.filter((b) => user.branch_ids.includes(b.id)) : all).map((b) => ({ ...b, short: b.name.replace("Head office — ", "") })), [all, user]);
  return { list, pick, cur: list.find((b) => b.id === pick), set: (id) => { branchApi.set(id); invalidate(); } };
}

function BranchPicker() {
  const { list, pick, cur, set } = useBranches();
  if (list.length < 2) return null;
  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" data-tour="branch" className="hidden h-10 items-center gap-1.5 rounded-md border border-edge bg-surface px-3 text-sm hover:bg-canvas lg:flex">
          <Building2 className="h-4 w-4 text-muted" /><span className="max-w-[130px] truncate">{cur ? cur.short : "All branches"}</span><ChevronDown className="h-3.5 w-3.5 text-muted" />
        </button>
      </MenuTrigger>
      <MenuContent align="end">
        <MenuLabel>Show records of</MenuLabel>
        <MenuItem onSelect={() => set("")}>{!pick && <CheckCheck className="h-4 w-4" />}All branches</MenuItem>
        {list.map((b) => <MenuItem key={b.id} onSelect={() => set(b.id)}>{pick === b.id && <CheckCheck className="h-4 w-4" />}{b.short}</MenuItem>)}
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
        <button type="button" data-tour="bell" className="relative flex h-10 w-10 items-center justify-center rounded-md text-fg/80 hover:bg-fg/5 hover:text-fg" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}>
          <Bell className="h-5 w-5" />
          {unread > 0 && <span className="absolute right-0.5 top-0.5 min-w-[17px] rounded-full bg-bad px-1 text-center text-[11px] font-bold leading-[17px] text-white tabular">{unread > 99 ? "99+" : unread}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(380px,calc(100vw-24px))] p-0">
        <div className="flex items-center justify-between border-b border-edge px-4 py-2.5"><p className="text-sm font-semibold">Notifications</p>{unread > 0 && <button type="button" onClick={readAll} className="tap text-xs link">Mark all read</button>}</div>
        <ul className="max-h-[60vh] divide-y divide-edge overflow-y-auto">
          {!data?.items.length && <li className="px-4 py-8 text-center text-sm text-muted">Nothing new</li>}
          {data?.items.slice(0, 30).map((n) => (
            <li key={n.id}>
              <button type="button" onClick={async () => { setOpen(false); if (!n.read) api.post("/notifications/read", { ids: [n.id] }).then(() => refetch()); if (n.link) nav(n.link); }}
                className={cn("block w-full px-4 py-2.5 text-left hover:bg-canvas", !n.read && "bg-signal-soft/40")}>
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

// ------------------------------------------------------------------ "+ New"
function AddGrid({ onPick, onMore }) {
  const { meta, user } = useAuth();
  const list = addList(meta, user?.role);
  return (
    <>
      <ul className="grid grid-cols-2 gap-1.5">
        {list.map((x) => (
          <li key={x.key}><button type="button" onClick={() => onPick(`/erp/e/${x.key}?new=1`)} className="flex min-h-[52px] w-full items-center gap-2.5 rounded-md border border-edge px-3 text-left text-[15px] leading-tight hover:border-fg/30 hover:bg-canvas">
            <Icon name={x.icon} className="h-[18px] w-[18px] shrink-0 text-muted" /><span className="min-w-0">{x.label}</span></button></li>
        ))}
      </ul>
      <button type="button" onClick={onMore} className="mt-1.5 flex min-h-[44px] w-full items-center gap-2.5 rounded-md px-3 text-left text-[15px] text-muted hover:bg-canvas hover:text-fg"><Search className="h-[18px] w-[18px]" />Something else…</button>
    </>
  );
}

function BottomSheet({ open, onOpenChange, title, children }) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-50 bg-ink/50" />
        <RDialog.Content aria-describedby={undefined} onInteractOutside={keepForTour} className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[88vh] max-w-2xl flex-col rounded-t-2xl bg-surface shadow-pop focus:outline-none">
          <div className="flex items-center justify-between border-b border-edge py-2 pl-5 pr-2"><RDialog.Title className="font-display text-lg font-semibold">{title}</RDialog.Title>
            <RDialog.Close asChild><button type="button" className="flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-fg/5" aria-label="Close"><X className="h-5 w-5" /></button></RDialog.Close></div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4" style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>{children}</div>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

// ------------------------------------------------------------------ phones and tablets: bar at the bottom, areas in a sheet
const TAB = "flex min-h-[58px] flex-1 flex-col items-center justify-center gap-0.5 text-[12px] font-medium text-fg/70";
function BottomBar({ areas, here, onAdd, onMenu, menuOpen, waiting }) {
  const { user } = useAuth();
  const loc = useLocation();
  const [a, b] = barAreas(areas, user?.role);
  const tab = (x) => x && (
    <Link key={x.key} to={x.to} data-tour={`bar-${x.key}`} aria-current={here?.key === x.key ? "page" : undefined} className={cn(TAB, here?.key === x.key && "text-fg")}>
      <Icon name={x.icon} className={cn("h-[22px] w-[22px]", here?.key === x.key ? "text-fg" : "text-muted")} />{x.label}{here?.key === x.key && <span className="absolute top-0 h-[3px] w-9 rounded-b bg-signal" aria-hidden="true" />}
    </Link>
  );
  const home = loc.pathname === "/erp" || loc.pathname === APPROVALS.to;
  const showMenu = !areas.some((x) => (x === a || x === b) && here?.key === x.key) && !home && here;
  return (
    <nav aria-label="Main" data-tour="bar" className="fixed inset-x-0 bottom-0 z-30 border-t border-edge bg-surface lg:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
      <div className="mx-auto flex max-w-2xl items-stretch [&>*]:relative">
        <Link to="/erp" data-tour="bar-home" aria-current={home ? "page" : undefined} className={cn(TAB, home && "text-fg")}><span className="relative"><Icon name="house" className={cn("h-[22px] w-[22px]", home ? "text-fg" : "text-muted")} />{waiting > 0 && <span className="absolute -right-2 -top-1 h-2.5 w-2.5 rounded-full bg-bad ring-2 ring-surface" aria-label={`${waiting} approvals waiting`} />}</span>Home{home && <span className="absolute top-0 h-[3px] w-9 rounded-b bg-signal" aria-hidden="true" />}</Link>
        {tab(a)}
        <button type="button" onClick={onAdd} data-tour="new" className="flex flex-1 flex-col items-center justify-center" aria-label="Add new"><span className="flex h-11 w-11 items-center justify-center rounded-lg bg-signal text-ink"><Plus className="h-6 w-6" strokeWidth={2.4} /></span></button>
        {tab(b)}
        <button type="button" onClick={onMenu} data-tour="bar-menu" aria-expanded={menuOpen} className={cn(TAB, (showMenu || menuOpen) && "text-fg")}><LayoutGrid className={cn("h-[22px] w-[22px]", showMenu ? "text-fg" : "text-muted")} />{showMenu ? here.label : "Menu"}{showMenu && <span className="absolute top-0 h-[3px] w-9 rounded-b bg-signal" aria-hidden="true" />}</button>
      </div>
    </nav>
  );
}

function MenuSheet({ open, setOpen, areas, waiting, theme, setTheme, install, onSignOut }) {
  const { user } = useAuth();
  const nav = useNavigate();
  const { list, pick, set } = useBranches();
  const go = (to) => { setOpen(false); nav(to); };
  const line = "flex min-h-[46px] w-full items-center gap-3 rounded-md px-2 text-left text-[15px] hover:bg-canvas";
  return (
    <BottomSheet open={open} onOpenChange={setOpen} title="Menu">
      <ul className="grid gap-2 sm:grid-cols-2">
        {areas.map((a) => (
          <li key={a.key}><button type="button" onClick={() => go(a.to)} data-tour={`sheet-${a.key}`} className="flex w-full items-center gap-3 rounded-lg border border-edge p-3 text-left active:bg-canvas">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-ink text-signal"><Icon name={a.icon} className="h-5 w-5" /></span>
            <span className="min-w-0"><span className="block text-[16px] font-semibold leading-tight">{a.label}</span><span className="mt-0.5 block truncate text-[13px] text-muted">{a.main.slice(0, 4).map((i) => i.label).join(", ")}</span></span>
          </button></li>
        ))}
      </ul>
      {list.length > 1 && (
        <label className="mt-4 block text-sm"><span className="mb-1 block font-medium">Show records of</span>
          <span className="relative block"><select value={pick} onChange={(e) => set(e.target.value)} className="h-11 w-full appearance-none rounded-md border border-edge bg-surface px-3 pr-9"><option value="">All branches</option>{list.map((b) => <option key={b.id} value={b.id}>{b.short}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /></span></label>
      )}
      <ul className="mt-3 border-t border-edge pt-2">
        <li><button type="button" className={line} onClick={() => go(LEARN.to)}><BookOpen className="h-5 w-5 text-muted" />Learn: how to use the app</button></li>
        {waiting !== null && <li><button type="button" className={line} onClick={() => go(APPROVALS.to)}><Icon name={APPROVALS.icon} className="h-5 w-5 text-muted" />Approvals{waiting > 0 && <Badge tone="signal" className="ml-auto">{waiting} waiting</Badge>}</button></li>}
        <li><button type="button" className={line} onClick={() => go("/erp/me")}><User className="h-5 w-5 text-muted" />{user?.name}: profile & attendance</button></li>
        <li><button type="button" className={line} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun className="h-5 w-5 text-muted" /> : <Moon className="h-5 w-5 text-muted" />}{theme === "dark" ? "Light colours" : "Dark colours"}</button></li>
        {install.show && <li><button type="button" className={line} onClick={() => { setOpen(false); install.start(); }}><Download className="h-5 w-5 text-muted" />Install the app</button></li>}
        <li><Link to="/" className={line}><ExternalLink className="h-5 w-5 text-muted" />Open the website</Link></li>
        <li><button type="button" className={line} onClick={onSignOut}><LogOut className="h-5 w-5 text-muted" />Sign out</button></li>
      </ul>
    </BottomSheet>
  );
}

// ------------------------------------------------------------------ layout
export default function ErpLayout() {
  return <LearnProvider><Shell /></LearnProvider>;
}

function Shell() {
  const { user, meta, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [find, setFind] = useState(null); // null = closed, text = open with this text
  const [sheet, setSheet] = useState(""); // "", "add" or "menu" (phones)
  const [addOpen, setAddOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [keys, setKeys] = useState(false);
  const [theme, setTheme] = useTheme();
  const areas = useMemo(() => buildAreas(meta, user), [meta, user]);
  const here = useMemo(() => areaOf(areas, loc.pathname), [areas, loc.pathname]);
  const goTargets = useMemo(() => { const open = new Set(["/erp", "/erp/me", LEARN.to, ...allItems(areas).flatMap((i) => [i.to, ...(i.also || []).map((k) => `/erp/e/${k}`)])]); if (user?.permissions?.approvals) open.add(APPROVALS.to); return GO.filter((g) => open.has(g[1])); }, [areas, user]);
  const goHint = useErpKeys({ goTargets, openFind: () => setFind((x) => (x === null ? "" : null)), openHelp: () => setHelp((x) => !x), openKeys: () => setKeys(true) });
  const sp = specialFor(loc.pathname);
  const blocked = !!(sp?.need && !(user?.permissions?.[sp.need[0]] || "").includes(sp.need[1])) || (sp?.full && meta && !meta.entities.bank_accounts);
  const { data: inbox } = useApi(user ? "/approvals/inbox" : null, null, { refetchInterval: 120e3 });
  const approver = (user?.permissions?.approvals || "").includes("a");
  const waiting = approver || inbox?.count > 0 || inbox?.my_requests?.length > 0 ? inbox?.count || 0 : null; // nobody who never approves anything needs the entry
  useEffect(() => { setSheet(""); setAddOpen(false); setHelp(false); window.scrollTo(0, 0); }, [loc.pathname]);
  // screens for "Opened last" (records remember themselves once loaded)
  useEffect(() => {
    const hit = allItems(areas).find((i) => i.to === loc.pathname);
    if (hit) remember(user?.id, { to: hit.to, label: hit.label, sub: hit.area, icon: hit.icon });
  }, [loc.pathname, areas, user?.id]);
  const install = useInstallFlow(loc.pathname);
  const signOut = async () => { await logout(); nav("/erp/login"); };
  const DemoBar = IS_DEMO ? demoBar : null;
  const canAdd = addList(meta, user?.role).length > 0;
  return (
    <div className={cn("min-h-screen bg-canvas", DemoBar && "pt-10")}>
      {DemoBar && <DemoBar />}
      <aside className={cn("fixed bottom-0 left-0 z-30 hidden w-[232px] flex-col bg-ink lg:flex", DemoBar ? "top-10" : "top-0")}>
        <div className="flex h-16 shrink-0 items-center px-4"><Link to="/erp" aria-label="Home"><Logo theme="dark" compact /></Link></div>
        <SideMenu areas={areas} here={here} waiting={waiting} />
        <div className="border-t border-white/10 px-2.5 py-2">
          <NavLink to={LEARN.to} data-tour="learn" className={({ isActive }) => cn(ROW, isActive && "bg-white/[.1] font-semibold text-white")}><BookOpen className="h-[18px] w-[18px] shrink-0 text-signal" />Learn<span className="ml-auto text-[12.5px] text-white/60">தமிழ், English</span></NavLink>
          <div className="flex flex-wrap gap-x-4 px-3 text-[13px] text-white/60">
            <Link to="/" className="inline-flex min-h-[32px] items-center gap-1 hover:text-white">Website<ExternalLink className="h-3 w-3" /></Link>
            {install.show && <button type="button" onClick={install.start} className="inline-flex min-h-[32px] items-center gap-1 hover:text-white"><Download className="h-3 w-3" />Install the app</button>}
          </div>
        </div>
      </aside>
      <div className="lg:pl-[232px]">
        <header className={cn("sticky z-20 border-b border-edge bg-surface", DemoBar ? "top-10" : "top-0")}>
          <div className="mx-auto flex h-16 max-w-[1320px] items-center gap-2 px-3 sm:px-5 lg:px-7">
            <Link to="/erp" aria-label="Home" className="mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-ink lg:hidden"><Mark theme="dark" className="h-[18px] w-auto" /></Link>
            <button type="button" onClick={() => setFind("")} data-tour="find" className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-md border border-edge bg-canvas px-3 text-left text-[15px] text-muted hover:border-fg/25 sm:max-w-md">
              <Search className="h-[18px] w-[18px] shrink-0" /><span className="truncate">Find anything</span><KeyHint k={`${MOD} K`} className="ml-auto" />
            </button>
            <div className="ml-auto flex items-center gap-1">
              {canAdd && (
                <Popover open={addOpen} onOpenChange={setAddOpen}>
                  <PopoverTrigger asChild><button type="button" data-tour="new" className="mr-1 hidden h-10 items-center gap-1.5 rounded-md bg-ink px-4 text-[15px] font-semibold text-white hover:bg-ink-700 lg:flex"><Plus className="h-[18px] w-[18px]" />New</button></PopoverTrigger>
                  <PopoverContent align="end" className="w-[400px]"><AddGrid onPick={(to) => { setAddOpen(false); nav(to); }} onMore={() => { setAddOpen(false); setFind("new "); }} /></PopoverContent>
                </Popover>
              )}
              <BranchPicker />
              <button type="button" onClick={() => setHelp(true)} data-tour="help" className="flex h-10 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-fg/85 hover:bg-fg/5" title="Help for this screen (?)"><CircleHelp className="h-5 w-5" /><span className="hidden sm:inline">Help</span><span className="sr-only sm:hidden">Help</span></button>
              <Notifications />
              <Menu>
                <MenuTrigger asChild>
                  <button type="button" data-tour="account" className="ml-0.5 flex h-10 w-10 items-center justify-center rounded-full bg-ink text-[13px] font-bold text-signal-bright" aria-label="Your account">{initials(user?.name)}</button>
                </MenuTrigger>
                <MenuContent>
                  <div className="border-b border-edge px-2.5 pb-2 pt-1.5"><p className="text-sm font-semibold">{user?.name}</p><p className="text-xs text-muted">{user?.role_label}</p></div>
                  <MenuItem onSelect={() => nav("/erp/me")} className="mt-1"><User className="h-4 w-4" />My profile & attendance</MenuItem>
                  <MenuItem onSelect={() => nav(LEARN.to)}><BookOpen className="h-4 w-4" />Learn how to use the app</MenuItem>
                  <MenuItem onSelect={() => setKeys(true)} className="kbd-hint w-full"><Keyboard className="h-4 w-4" />Keyboard shortcuts</MenuItem>
                  {install.show && <MenuItem onSelect={install.start}><Download className="h-4 w-4" />Install the app</MenuItem>}
                  <MenuItem onSelect={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}{theme === "dark" ? "Light colours" : "Dark colours"}</MenuItem>
                  <MenuSeparator />
                  <MenuItem onSelect={signOut}><LogOut className="h-4 w-4" />Sign out</MenuItem>
                </MenuContent>
              </Menu>
            </div>
          </div>
        </header>
        <main id="main" className="mx-auto max-w-[1320px] px-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-5 sm:px-5 lg:px-7 lg:pb-10">
          {meta ? <ErrorBoundary resetKey={loc.pathname}>{blocked ? <Empty title="This screen isn't part of your work" text="Ask your administrator if you need it." className="py-24" /> : <Outlet context={{ areas, waiting, install }} />}</ErrorBoundary> : <div className="space-y-4"><Skeleton className="h-10 w-1/3" /><Skeleton className="h-64" /></div>}
        </main>
      </div>
      <BottomBar areas={areas} here={here} waiting={waiting} menuOpen={sheet === "menu"} onAdd={() => (canAdd ? setSheet("add") : setFind(""))} onMenu={() => setSheet("menu")} />
      <BottomSheet open={sheet === "add"} onOpenChange={(x) => setSheet(x ? "add" : "")} title="Add new"><AddGrid onPick={(to) => { setSheet(""); nav(to); }} onMore={() => { setSheet(""); setFind("new "); }} /></BottomSheet>
      <MenuSheet open={sheet === "menu"} setOpen={(x) => setSheet(x ? "menu" : "")} areas={areas} waiting={waiting} theme={theme} setTheme={setTheme} install={install} onSignOut={signOut} />
      <Find open={find !== null} start={find || ""} setOpen={(x) => setFind(x ? "" : null)} areas={areas} onKeys={() => setKeys(true)} />
      <HelpPanel open={help} onOpenChange={setHelp} areaKey={here?.key} onKeys={() => { setHelp(false); setKeys(true); }} />
      <KeysDialog open={keys} onOpenChange={setKeys} goTargets={goTargets} />
      <GoHint show={goHint} targets={goTargets} />
      <TourHost />
      {install.dialog}
    </div>
  );
}

export { Badge, Button, lower };
