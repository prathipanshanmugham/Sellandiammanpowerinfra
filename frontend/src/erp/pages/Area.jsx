// One area of work: its daily screens as big rows with a count and a + button, everything else in small groups below.
import { Link, useOutletContext, useParams } from "react-router-dom";
import { ChevronRight, Plus } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { lower } from "@/lib/utils";
import { num } from "@/lib/format";
import { Empty, Skeleton } from "@/components/ui/kit";
import { Icon } from "@/components/ui/icons";
import { useApi } from "../lib";
import { PageHead, usePageTitle } from "../ui";
import { describeFor, useLearn } from "../learn/lessons";

export default function Area() {
  const { area } = useParams();
  const { meta } = useAuth();
  const { areas } = useOutletContext();
  const { lang } = useLearn();
  const a = areas.find((x) => x.key === area);
  const keys = (a?.main || []).map((i) => i.key || i.also?.[0]).filter(Boolean).join(",");
  const { data: counts } = useApi(keys ? "/counts" : null, { keys });
  usePageTitle(a?.label);
  if (!meta) return <Skeleton className="h-64" />;
  if (!a) return <Empty title="This area isn't part of your work" text="Ask your administrator if you need it." className="py-24" />;
  return (
    <div className="pb-6">
      <PageHead title={a.label} sub={a.d} />
      <ul data-tour="area-rows" className="grid gap-px overflow-hidden rounded-xl border border-edge bg-edge md:grid-cols-2">
        {a.main.map((i) => {
          const c = counts?.[i.key || i.also?.[0]];
          return (
            <li key={i.to} className="flex items-stretch bg-surface">
              <Link to={i.to} data-tour={`row-${i.key || i.id}`} className="flex min-w-0 flex-1 items-center gap-3.5 py-4 pl-4 pr-2 hover:bg-canvas">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-ink text-signal"><Icon name={i.icon} className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] font-semibold leading-tight">{i.label}</span>
                  <span className="mt-1 block text-[14px] leading-snug text-muted">{describeFor(i, lang)}</span>
                </span>
                {c && c.n > 0 && <span className="shrink-0 pl-1 text-right leading-tight"><span className="block font-display text-[22px] font-semibold tabular">{num(c.n, 0)}</span><span className="block max-w-[84px] text-[12px] text-muted">{c.label}</span></span>}
              </Link>
              {i.add ? (
                <Link to={`/erp/e/${i.add}?new=1`} aria-label={`New ${lower(i.addLabel)}`} title={`New ${lower(i.addLabel)}`} className="flex w-14 shrink-0 items-center justify-center text-fg/75 hover:bg-signal hover:text-ink"><Plus className="h-6 w-6" /></Link>
              ) : <span className="flex w-10 shrink-0 items-center justify-center text-muted/60" aria-hidden="true"><ChevronRight className="h-5 w-5" /></span>}
            </li>
          );
        })}
        {a.main.length % 2 === 1 && <li className="hidden bg-surface md:block" aria-hidden="true" />}
      </ul>
      {a.more.length > 0 && (
        <section className="mt-8" data-tour="more-list">
          <h2 className="font-sans text-[17px] font-semibold tracking-normal">More in {lower(a.label)}</h2>
          <div className="mt-3 grid gap-x-8 gap-y-6 sm:grid-cols-2 xl:grid-cols-4">
            {a.more.map((g) => (
              <div key={g.name}>
                <h3 className="border-b border-edge pb-1.5 text-[14px] font-medium text-muted">{g.name}</h3>
                <ul className="mt-1">
                  {g.items.map((i) => <li key={i.to}><Link to={i.to} title={i.d} className="-mx-2 flex min-h-[40px] items-center gap-2.5 rounded-md px-2 text-[15px] hover:bg-fg/5"><Icon name={i.icon} className="h-[17px] w-[17px] shrink-0 text-muted" />{i.label}</Link></li>)}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
