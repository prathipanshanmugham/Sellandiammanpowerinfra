// "Help" on any screen: what this screen is for and the lessons that go with it, in Tamil or English.
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BookOpen, ChevronRight, Keyboard, MonitorPlay, Volume2, Check } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Sheet } from "@/components/ui/kit";
import { useMedia } from "@/lib/api";
import { FINE } from "../keys";
import { AREAS, SPECIAL } from "../nav";
import { describeFor, lessonText, lessonsFor, useLearn } from "./lessons";
import { LangSwitch } from "./LangSwitch";

const W = {
  help: ["Help", "உதவி"], what: ["This screen", "இந்த பக்கம்"], learn: ["Lessons for this screen", "இந்த பக்கத்துக்கான பாடம்"], more: ["Good to start with", "முதல்ல இதைப் பாருங்க"], all: ["All lessons", "எல்லா பாடமும்"],
  live: ["Show me on the screen", "திரையிலேயே காட்டு"], read: ["Watch and listen", "பார்த்துக் கேளுங்க"], keys: ["Keyboard shortcuts", "கீபோர்டு ஷார்ட்கட்"], done: ["Done", "முடிச்சாச்சு"],
};

export function HelpPanel({ open, onOpenChange, areaKey, onKeys }) {
  const { meta } = useAuth();
  const { lang, lessons, done, startTour } = useLearn();
  const nav = useNavigate();
  const loc = useLocation();
  const fine = useMedia(FINE);
  const t = (k) => W[k][lang === "ta" ? 1 : 0];
  const list = loc.pathname.match(/^\/erp\/e\/([a-z_]+)/)?.[1];
  const area = AREAS.find((a) => a.key === loc.pathname.match(/^\/erp\/area\/([a-z]+)/)?.[1]);
  const special = Object.values(SPECIAL).find((x) => x.to === loc.pathname);
  const name = list ? meta?.entities?.[list]?.plural : area ? area.label : special?.label || (loc.pathname === "/erp" ? "Home" : loc.pathname === "/erp/approvals" ? "Approvals" : loc.pathname === "/erp/me" ? "My profile" : "");
  const what = describeFor(list ? { key: list, d: meta?.entities?.[list]?.help } : area ? { area: area.key, d: area.d } : { to: special?.to || loc.pathname }, lang);
  const here = lessonsFor(lessons, loc.pathname);
  const inArea = lessons.filter((l) => l.area === areaKey && !here.includes(l));
  const show = [...here, ...inArea].slice(0, 5);
  const offer = show.length ? show : lessons.slice(0, 3);
  const close = () => onOpenChange(false);
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t("help")} className="sm:max-w-md">
      <div lang={lang} className="space-y-6">
        <LangSwitch />
        {what && <section><h3 className="font-sans text-[17px] font-semibold tracking-normal">{name || t("what")}</h3><p className="mt-1 text-[16px] leading-relaxed text-fg/85">{what}</p></section>}
        <section>
          <h3 className="mb-1 font-sans text-[15px] font-semibold tracking-normal text-muted">{show.length ? t("learn") : t("more")}</h3>
          {offer[0] && (
            <div className="rounded-lg border border-edge bg-canvas p-4">
              <p className="text-[17px] font-semibold leading-snug">{lessonText(offer[0], lang).title}{done.includes(offer[0].id) && <Check className="ml-1.5 inline h-4 w-4 text-good" aria-label={t("done")} />}</p>
              <p className="mt-0.5 text-[15px] leading-snug text-muted">{lessonText(offer[0], lang).sub}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => { close(); startTour(offer[0].id); }} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-signal px-4 text-[15.5px] font-semibold text-ink hover:bg-signal-deep"><MonitorPlay className="h-[18px] w-[18px]" />{t("live")}</button>
                <button type="button" onClick={() => { close(); nav(`/erp/learn/${offer[0].id}`); }} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-steel-light bg-surface px-4 text-[15.5px] hover:bg-canvas"><Volume2 className="h-[18px] w-[18px]" />{t("read")}</button>
              </div>
            </div>
          )}
          <ul className="mt-2">
            {offer.slice(1).map((l) => (
              <li key={l.id} className="border-b border-edge">
                <button type="button" onClick={() => { close(); nav(`/erp/learn/${l.id}`); }} className="flex min-h-12 w-full items-center gap-3 py-2 text-left text-[16px] hover:bg-canvas"><span className="min-w-0 flex-1 leading-snug">{lessonText(l, lang).title}</span>{done.includes(l.id) ? <Check className="h-4 w-4 shrink-0 text-good" aria-label={t("done")} /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />}</button>
              </li>
            ))}
          </ul>
        </section>
        <div>
          <Link to="/erp/learn" onClick={close} className="flex min-h-12 items-center gap-3 border-b border-edge text-[16px] hover:bg-canvas"><BookOpen className="h-5 w-5 text-muted" aria-hidden="true" /><span className="flex-1">{t("all")}</span><ChevronRight className="h-4 w-4 text-muted" aria-hidden="true" /></Link>
          {fine && <button type="button" onClick={onKeys} className="flex min-h-12 w-full items-center gap-3 border-b border-edge text-left text-[16px] hover:bg-canvas"><Keyboard className="h-5 w-5 text-muted" aria-hidden="true" /><span className="flex-1">{t("keys")}</span><ChevronRight className="h-4 w-4 text-muted" aria-hidden="true" /></button>}
        </div>
      </div>
    </Sheet>
  );
}
