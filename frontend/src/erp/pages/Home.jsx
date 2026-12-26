import { useState } from "react";
import { Link, useNavigate, useOutletContext } from "react-router-dom";
import { ArrowRight, Check, X, CalendarClock, Stamp, LogIn, LogOut, CircleCheckBig, BookOpen } from "lucide-react";
import { api, errMsg, store } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { inr, fmtDate, fmtDateTime, ago } from "@/lib/format";
import { Button, Badge, Skeleton, Empty, Tabs, TabPanel, Confirm } from "@/components/ui/kit";
import { Icon } from "@/components/ui/icons";
import { toast } from "sonner";
import { useApi, useInvalidate } from "../lib";
import { PageHead, Panel, PlanBar, fmtBy, usePageTitle } from "../ui";
import { describeFor, useLearn } from "../learn/lessons";

const greet = () => { const h = Number(new Date().toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" })); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };

// ------------------------------------------------------------------ home
export function Dashboard() {
  const { user } = useAuth();
  const { areas, install } = useOutletContext();
  const { data, isLoading } = useApi("/dashboard");
  usePageTitle("Home");
  const todo = data?.todo || [];
  return (
    <div className="space-y-6 pb-6">
      <PageHead title={`${greet()}, ${user?.name?.split(" ")[0] || ""}`} sub={new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" })} className="mb-0" />
      <FirstTime />
      <CheckIn />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section aria-labelledby="todo-h" data-tour="todo" className="overflow-hidden rounded-xl border border-edge bg-surface">
          <header className="flex items-baseline justify-between gap-3 border-b border-edge px-4 py-3"><h2 id="todo-h" className="font-sans text-[17px] font-semibold tracking-normal">To do now</h2>{data && todo.length > 0 && <span className="text-sm text-muted tabular">{data.todo_total}</span>}</header>
          {isLoading ? <Skeleton className="m-4 h-56" /> : !todo.length ? <Empty icon={CircleCheckBig} title="Nothing is waiting for you" text="New work shows up here by itself." className="py-14" /> : (
            <ul className="divide-y divide-edge">{todo.map((x) => <TodoRow key={x.key} x={x} />)}</ul>
          )}
        </section>
        <div className="space-y-6">
          {data?.kpis.length > 0 && (
            <dl data-tour="numbers" className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-edge bg-edge">
              {data.kpis.map((k, i) => {
                const body = <><dt className="text-[13.5px] leading-snug text-muted">{k.label}</dt><dd className="mt-1 font-display text-[24px] font-semibold leading-none tabular">{fmtBy(k.fmt, k.value)}</dd></>;
                const cls = cn("block bg-surface p-4", data.kpis.length % 2 === 1 && i === data.kpis.length - 1 && "col-span-2");
                return k.link ? <Link key={k.key} to={k.link} className={cn(cls, "hover:bg-canvas")}>{body}</Link> : <div key={k.key} className={cls}>{body}</div>;
              })}
            </dl>
          )}
          {data?.projects.length > 0 && <Projects list={data.projects} />}
        </div>
      </div>
      <Shortcuts areas={areas} />
      <InstallTip install={install} />
    </div>
  );
}

function InstallTip({ install }) {
  const [hide, setHide] = useState(() => store.get("spi_install_tip", 0) === 1);
  if (!install.show || hide) return null;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-edge bg-surface p-3 lg:hidden">
      <img src="/icon-192.png?v=3" alt="" className="h-10 w-10 shrink-0 rounded-lg border border-edge" />
      <p className="min-w-0 flex-1 text-[15px] leading-snug"><span className="font-semibold">Use it as an app</span><span className="block text-muted">Opens faster, full screen.</span></p>
      <Button variant="outline" onClick={install.start}>Install</Button>
      <button type="button" onClick={() => { setHide(true); store.set("spi_install_tip", 1); }} className="-mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted hover:bg-fg/5" aria-label="Hide this"><X className="h-4 w-4" /></button>
    </div>
  );
}

function TodoRow({ x }) {
  const late = x.tone === "red";
  return (
    <li>
      <Link to={x.link} className="flex items-stretch gap-3.5 py-3 pl-4 pr-4 hover:bg-canvas">
        <span aria-hidden="true" className={cn("w-1 shrink-0 rounded-full", late ? "bg-bad" : x.tone === "amber" ? "bg-signal" : "bg-fg/15")} />
        <span className="w-[74px] shrink-0 self-start pt-px text-[15.5px] font-semibold leading-snug">{x.do}{late && <span className="sr-only"> (late)</span>}</span>
        <span className="min-w-0 flex-1"><span className="line-clamp-2 text-[15.5px] font-medium leading-snug">{x.title}</span>{x.sub && <span className="mt-0.5 line-clamp-2 text-[13.5px] leading-snug text-muted">{x.sub}</span>}</span>
        <ArrowRight className="h-4 w-4 shrink-0 self-center text-muted/70" aria-hidden="true" />
      </Link>
    </li>
  );
}

function Projects({ list }) {
  return (
    <section aria-labelledby="pj-h" className="overflow-hidden rounded-xl border border-edge bg-surface">
      <header className="flex items-baseline justify-between border-b border-edge px-4 py-3"><h2 id="pj-h" className="font-sans text-[17px] font-semibold tracking-normal">Projects</h2><Link to="/erp/e/projects" className="tap text-sm link">See all</Link></header>
      <ul className="divide-y divide-edge">
        {list.map((p) => {
          const behind = p.planned !== null && p.percent < p.planned - 5;
          return (
            <li key={p.id}><Link to={`/erp/e/projects/${p.id}`} className="block px-4 py-3 hover:bg-canvas">
              <span className="block truncate text-[15px] font-medium">{p.name}</span>
              <span className="mt-2 block"><PlanBar done={p.percent} plan={p.planned} behind={behind} /></span>
              <span className="mt-1.5 flex justify-between text-[13px] text-muted tabular"><span className={cn(behind && "font-semibold text-bad")}>{Math.round(p.percent)}% done</span>{p.planned !== null && <span>plan {Math.round(p.planned)}%</span>}</span>
            </Link></li>
          );
        })}
      </ul>
    </section>
  );
}

// Attendance from the home screen, for people with an employee record
export function CheckIn() {
  const { data, refetch } = useApi("/hr/me");
  const invalidate = useInvalidate();
  const [busy, setBusy] = useState(false);
  if (!data?.employee) return null;
  const today = data.today;
  if (today?.check_out) return null;
  async function go() {
    setBusy(true);
    try {
      const gps = await new Promise((ok, no) => {
        if (!navigator.geolocation) { no(new Error("This device can't tell its location")); return; }
        navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy) }), () => no(new Error("Allow location for this app, then try again")), { enableHighAccuracy: true, timeout: 15000 });
      });
      await api.post(today ? "/hr/check-out" : "/hr/check-in", { gps });
      toast.success(today ? "Checked out" : "Checked in");
      refetch(); invalidate("/dashboard");
    } catch (ex) { toast.error(ex?.response ? errMsg(ex) : ex.message); } finally { setBusy(false); }
  }
  return (
    <section data-tour="checkin" className="flex flex-wrap items-center gap-3 rounded-xl border border-edge bg-surface px-4 py-3">
      {today ? <LogOut className="h-5 w-5 text-muted" aria-hidden="true" /> : <LogIn className="h-5 w-5 text-muted" aria-hidden="true" />}
      <p className="min-w-0 flex-1 text-[15px]">{today ? <>You checked in at <span className="font-semibold tabular">{fmtDateTime(today.check_in).split(", ").pop()}</span></> : "You haven't checked in today"}</p>
      <Button onClick={go} loading={busy} variant={today ? "outline" : "primary"}>{today ? "Check out" : "Check in"}</Button>
    </section>
  );
}

// For somebody new: one line in both languages that leads to the first lesson, gone for good once closed or done
function FirstTime() {
  const { user } = useAuth();
  const nav = useNavigate();
  const { done, setLang } = useLearn();
  const key = `spi_first_${user?.id}`;
  const [hidden, setHidden] = useState(() => !!store.get(key, false));
  if (hidden || done.length) return null;
  const open = (l) => { setLang(l); nav("/erp/learn/start"); };
  const btn = "min-h-11 rounded-md bg-signal px-4 text-[15.5px] font-semibold text-ink hover:bg-signal-deep";
  return (
    <section aria-label="Learn" data-tour="first-time" className="relative flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl bg-ink py-4 pl-4 pr-14 text-white">
      <BookOpen className="h-6 w-6 shrink-0 text-signal" aria-hidden="true" />
      <p className="min-w-0 flex-[1_1_240px] text-[16px] leading-relaxed"><span lang="ta" className="block font-semibold">புதுசா? ரெண்டு நிமிஷத்துல கத்துக்கலாம்.</span><span className="block text-white/80">New here? Learn it in two minutes.</span></p>
      <div className="flex gap-2"><button type="button" lang="ta" onClick={() => open("ta")} className={btn}>தமிழ்ல பார்க்க</button><button type="button" onClick={() => open("en")} className={btn}>In English</button></div>
      <button type="button" onClick={() => { setHidden(true); store.set(key, true); }} className="absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-md text-white/70 hover:bg-white/10 hover:text-white" aria-label="Hide this"><X className="h-5 w-5" /></button>
    </section>
  );
}

// Every area in plain sight on phones and tablets, where the side menu isn't
function Shortcuts({ areas }) {
  const { lang } = useLearn();
  return (
    <section aria-label="Areas" className="lg:hidden">
      <h2 className="mb-2 font-sans text-[17px] font-semibold tracking-normal">Go to</h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {areas.map((a) => (
          <li key={a.key}><Link to={a.to} className="flex items-center gap-3 rounded-lg border border-edge bg-surface p-3 active:bg-canvas">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-ink text-signal"><Icon name={a.icon} className="h-5 w-5" /></span>
            <span className="min-w-0"><span className="block text-[16px] font-semibold leading-tight">{a.label}</span><span className="mt-0.5 block text-[13.5px] leading-snug text-muted">{describeFor({ area: a.key, d: a.d }, lang)}</span></span>
          </Link></li>
        ))}
      </ul>
    </section>
  );
}

// ------------------------------------------------------------------ approvals inbox
export function Approvals() {
  const { data, isLoading, refetch } = useApi("/approvals/inbox");
  const [tab, setTab] = useState("decide");
  const [rej, setRej] = useState(null);
  const [busy, setBusy] = useState("");
  const invalidate = useInvalidate();
  usePageTitle("Approvals");
  async function decide(a, decision, reason) {
    setBusy(a.id);
    try {
      await api.post(`/approvals/${a.id}/decide`, { decision, reason });
      toast.success(decision === "approve" ? "Approved" : "Rejected");
      refetch(); invalidate("/dashboard"); invalidate(`/e/${a.doc_entity}`);
    } catch (ex) { toast.error(errMsg(ex)); } finally { setBusy(""); }
  }
  return (
    <div className="pb-6">
      <PageHead title="Approvals" sub="Say yes or no. Open a request first if you want to see its details. Nobody approves their own request." />
      <Tabs value={tab} onValueChange={setTab} tabs={[{ value: "decide", label: "Waiting for me", count: data?.to_decide.length }, { value: "mine", label: "I asked for", count: data?.my_requests.length }]}>
        <TabPanel value="decide">
          {isLoading ? <Skeleton className="h-40" /> : !data.to_decide.length ? <Empty icon={Stamp} title="Nothing is waiting for you" text="New requests appear here, on Home and in your notifications." /> : (
            <ul className="divide-y divide-edge overflow-hidden rounded-xl border border-edge bg-surface">
              {data.to_decide.map((a, i) => (
                <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
                  <div className="min-w-0 flex-[1_1_15rem]" data-tour={i ? undefined : "approval-row"}>
                    <Link to={`/erp/e/${a.doc_entity}/${a.doc_id}`} className="tap text-[16px] font-semibold hover:underline">{a.name ? `${a.entity_label}: ${a.name}` : a.title}</Link>
                    {a.about && <p className="mt-0.5 text-[15px]">{a.about}</p>}
                    <p className="mt-0.5 text-sm text-muted">Asked by {a.requested_by_name || "someone"} {ago(a.created_at)}{a.code ? <span className="tabular">. {a.code}</span> : null}</p>
                  </div>
                  {a.amount > 0 && <p className="font-display text-[22px] font-semibold tabular">{inr(a.amount)}</p>}
                  <div className="ms-auto flex gap-2" data-tour={i ? undefined : "approval-buttons"}>
                    <Button variant="outline" onClick={() => setRej(a)}><X className="h-4 w-4" />Reject</Button>
                    <Button loading={busy === a.id} onClick={() => decide(a, "approve", "")}><Check className="h-4 w-4" />Approve</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </TabPanel>
        <TabPanel value="mine">
          {!data?.my_requests.length ? <Empty title="You haven't asked for any approvals" /> : (
            <ul className="divide-y divide-edge rounded-xl border border-edge bg-surface">
              {data.my_requests.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0"><Link to={`/erp/e/${a.doc_entity}/${a.doc_id}`} className="block truncate font-medium hover:underline [@media(pointer:coarse)]:py-2.5">{a.name ? `${a.entity_label}: ${a.name}` : a.title}</Link><span className="text-sm text-muted">{ago(a.created_at)}{a.reason ? `. ${a.reason}` : ""}</span></span>
                  <Badge tone={a.status === "approved" ? "green" : a.status === "rejected" ? "red" : "amber"}>{{ pending: "Waiting", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled" }[a.status] || a.status}</Badge>
                </li>
              ))}
            </ul>
          )}
        </TabPanel>
      </Tabs>
      <Confirm open={!!rej} onOpenChange={(v) => !v && setRej(null)} title={rej ? `Reject: ${rej.name || rej.title}` : "Reject"} text="The person who asked sees your reason." tone="danger" confirmLabel="Reject" reason reasonLabel="Why are you rejecting it?"
        onConfirm={(reason) => decide(rej, "reject", reason)} />
    </div>
  );
}

// an address that no longer leads anywhere
export function NoScreen() {
  usePageTitle("Screen not found");
  return <Empty title="There is no screen at this address" text="The link may be old. Use the menu, or press Find anything at the top." className="py-24" action={<Button as={Link} to="/erp" variant="outline">Go to Home</Button>} />;
}

// ------------------------------------------------------------------ expiry calendar
const KIND = { instruments: "Calibration", bank_guarantees: "Bank guarantee", compliance_items: "Licence or filing", amc_contracts: "AMC", vehicles: "Vehicle papers", authorised_persons: "HT authorisation", employees: "Staff licence", workers: "Worker papers",
  trainings: "Training", vendors: "Vendor licence", prequal_docs: "Tender paper" };
export function CalendarPage() {
  const { data, isLoading } = useApi("/calendar/expiries", { days: 120 });
  usePageTitle("Expiry calendar");
  const months = {};
  (data || []).forEach((x) => { const m = x.days_left < 0 ? "Already ended" : new Date(`${x.date}T00:00:00+05:30`).toLocaleDateString("en-IN", { month: "long", year: "numeric" }); (months[m] = months[m] || []).push(x); });
  const left = (n) => (n < 0 ? `${-n} day${n === -1 ? "" : "s"} ago` : n === 0 ? "today" : `in ${n} day${n === 1 ? "" : "s"}`);
  return (
    <div className="pb-6">
      <PageHead title="Expiry calendar" sub="Licences, insurance, calibration, guarantees, AMCs and permits that end in the next four months. In the last 30 days the person who looks after it gets a reminder every week." />
      {isLoading ? <Skeleton className="h-64" /> : !data?.length ? <Empty icon={CalendarClock} title="Nothing ends in the next four months" /> : (
        <div className="space-y-5" data-tour="expiry">
          {Object.entries(months).map(([m, list]) => (
            <Panel key={m} title={m} bodyClass="p-0">
              <ul className="divide-y divide-edge">
                {list.map((x, i) => (
                  <li key={i}><Link to={x.link} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas">
                    <span className="min-w-0 flex-1"><span className="block truncate text-[15px]">{x.what}</span><span className="text-[13px] text-muted">{KIND[x.kind] || x.kind}</span></span>
                    <span className="shrink-0 text-right text-sm tabular"><span className={cn("block font-semibold", x.days_left < 0 ? "text-bad" : x.days_left <= 15 && "text-warn")}>{fmtDate(x.date)}</span><span className="text-[13px] text-muted">{left(x.days_left)}</span></span>
                  </Link></li>
                ))}
              </ul>
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
}
