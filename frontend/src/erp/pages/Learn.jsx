// Learn: every lesson for this person's work, in Tamil or English. A lesson plays like a short film: a picture of the
// screen, a yellow frame on the thing it is about, a voice and the words. It can also be done live on the real screens.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, ChevronRight, MonitorPlay, Pause, Play, Volume2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useMedia } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Empty, Skeleton } from "@/components/ui/kit";
import { Icon } from "@/components/ui/icons";
import { usePageTitle } from "../ui";
import { AREAS, barAreas, buildAreas } from "../nav";
import { LESSONS, lessonText, stepText, useLearn } from "../learn/lessons";
import { LangSwitch } from "../learn/LangSwitch";
import { Shot } from "../learn/Shot";
import { useVoice } from "../learn/voice";

const W = {
  title: ["Learn", "கத்துக்கோங்க"], sub: ["Short lessons for your work. Watch and listen, or let the app show you on the real screen.", "உங்க வேலைக்கு சின்ன சின்ன பாடம். பார்த்துக் கேளுங்க, இல்லன்னா திரையிலேயே ஆப் காட்டும்."],
  first: ["Start with these", "முதல்ல இதைப் பாருங்க"], done: ["Done", "முடிச்சாச்சு"], steps: ["steps", "படி"], of: ["done", "முடிச்சாச்சு"], back: ["← All lessons", "← எல்லா பாடமும்"],
  play: ["Play", "கேளுங்க"], pause: ["Stop", "நிறுத்து"], live: ["Show me on the screen", "திரையிலேயே காட்டு"], prev: ["Back", "முந்தையது"], next: ["Next", "அடுத்தது"], read: ["The steps", "படிகள்"], after: ["Next lesson", "அடுத்த பாடம்"],
  mark: ["I know this now", "இது புரிஞ்சிடுச்சு"], none: ["This lesson isn't part of your work", "இந்த பாடம் உங்க வேலைக்கு இல்ல"],
};
const AREA_TA = { sales: "விற்பனை", projects: "ப்ராஜெக்ட்", materials: "பொருட்கள்", service: "சர்வீஸ்", money: "பணம்", people: "ஆட்கள்", reports: "ரிப்போர்ட்", office: "ஆபீஸ்" };
const useWords = (lang) => useCallback((k) => W[k][lang === "ta" ? 1 : 0], [lang]);

export function LearnHome() {
  const { user, meta } = useAuth();
  const { lang, lessons, done } = useLearn();
  const t = useWords(lang);
  usePageTitle("Learn");
  // the areas this person works in most come first
  const groups = useMemo(() => {
    const front = barAreas(buildAreas(meta, user), user?.role).map((a) => a.key);
    const order = [...front, ...AREAS.map((a) => a.key).filter((k) => !front.includes(k))];
    return order.map((k) => ({ key: k, name: lang === "ta" ? AREA_TA[k] : AREAS.find((a) => a.key === k).label, list: lessons.filter((l) => l.area === k) })).filter((g) => g.list.length);
  }, [lessons, meta, user, lang]);
  if (!meta) return <Skeleton className="h-64" />;
  const start = lessons.filter((l) => l.area === "start");
  const finished = lessons.filter((l) => done.includes(l.id)).length;
  return (
    <div lang={lang} className="pb-6">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 flex-[1_1_300px]">
          <h1 className="font-display text-[24px] font-semibold leading-snug md:text-[28px]">{t("title")}</h1>
          <p className="mt-1 max-w-xl text-[16px] leading-relaxed text-muted">{t("sub")}</p>
        </div>
        <LangSwitch />
      </header>
      {finished > 0 && <p className="mb-5 flex items-center gap-2 text-[15px] text-muted"><Check className="h-4 w-4 text-good" aria-hidden="true" /><span className="tabular">{finished} / {lessons.length}</span> {t("of")}</p>}
      <Group name={t("first")} list={start} />
      {groups.map((g) => <Group key={g.key} name={g.name} list={g.list} />)}
    </div>
  );
}

function Group({ name, list }) {
  const { lang, done } = useLearn();
  const t = useWords(lang);
  if (!list.length) return null;
  return (
    <section className="mb-8">
      <h2 className="mb-2 font-sans text-[17px] font-semibold tracking-normal">{name}</h2>
      <ul className="grid gap-px overflow-hidden rounded-xl border border-edge bg-edge md:grid-cols-2">
        {list.map((l) => {
          const x = lessonText(l, lang);
          const ok = done.includes(l.id);
          return (
            <li key={l.id} className="bg-surface">
              <Link to={`/erp/learn/${l.id}`} className="flex h-full items-center gap-3.5 px-4 py-3.5 hover:bg-canvas">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-ink text-signal"><Icon name={l.icon} className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1"><span className="block text-[16.5px] font-semibold leading-snug">{x.title}</span><span className="mt-0.5 block text-[14.5px] leading-snug text-muted">{x.sub}</span></span>
                {ok ? <span className="flex shrink-0 items-center gap-1 text-[14px] text-good"><Check className="h-4 w-4" aria-hidden="true" />{t("done")}</span> : <ChevronRight className="h-5 w-5 shrink-0 text-muted/70" aria-hidden="true" />}
              </Link>
            </li>
          );
        })}
        {list.length % 2 === 1 && <li className="hidden bg-surface md:block" aria-hidden="true" />}
      </ul>
    </section>
  );
}

export function LessonPage() {
  const { id } = useParams();
  const { meta } = useAuth();
  const { lang, lessons } = useLearn();
  const t = useWords(lang);
  if (!meta) return <Skeleton className="h-64" />;
  const lesson = lessons.find((l) => l.id === id);
  if (!lesson) return <Empty title={t("none")} action={<Link to="/erp/learn" className="tap link">{t("back")}</Link>} className="py-24" />;
  return <Lesson key={`${id}:${lang}`} lesson={lesson} />;
}

function Lesson({ lesson }) {
  const { lang, lessons, done, markDone, startTour } = useLearn();
  const t = useWords(lang);
  const phone = useMedia("(max-width: 767.98px)");
  const [i, setI] = useState(0);
  const x = lessonText(lesson, lang);
  const texts = useMemo(() => lesson.steps.map((s) => stepText(s, lang)), [lesson, lang]);
  const finish = useCallback(() => markDone(lesson.id), [markDone, lesson.id]);
  const voice = useVoice(lesson, lang, texts, setI, finish);
  usePageTitle(x.title);
  const n = texts.length;
  const go = (k) => { const to = Math.max(0, Math.min(n - 1, k)); setI(to); voice.jump(to); if (to === n - 1 && k >= n - 1) finish(); };
  useEffect(() => {
    const on = (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName || "") || document.querySelector('[role="dialog"]')) return;
      if (e.key === "ArrowRight") go(i + 1); else if (e.key === "ArrowLeft") go(i - 1); else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });
  const after = lessons[lessons.findIndex((l) => l.id === lesson.id) + 1];
  const isDone = done.includes(lesson.id);
  const btn = "inline-flex min-h-12 items-center justify-center gap-2 rounded-md px-4 text-[16px]";
  return (
    <article lang={lang} className="pb-6">
      <header className="mb-3 md:mb-4">
        <div className="flex items-center justify-between gap-3">
          <Link to="/erp/learn" className="tap min-w-0 text-[14.5px] text-muted hover:text-fg">{t("back")}</Link>
          <LangSwitch />
        </div>
        <h1 className="mt-2 font-display text-[21px] font-semibold leading-snug [overflow-wrap:anywhere] md:mt-0 md:text-[28px]">{x.title}</h1>
      </header>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section aria-label={x.title} className="overflow-hidden rounded-xl border border-edge bg-surface">
          <div className={cn("bg-canvas", phone ? "p-2" : "p-4")}><Shot id={lesson.id} n={i} phone={phone} className="w-full" alt={texts[i]} /></div>
          <div className="px-4 pb-4 pt-3 sm:p-5">
            <p aria-live="polite" className="min-h-[4.9em] text-[17px] leading-relaxed sm:min-h-[5.2em] sm:text-[18px]">{texts[i]}</p>
            <div className="mt-2 flex gap-1.5 sm:mt-3" aria-hidden="true">{texts.map((_, k) => <button key={k} type="button" tabIndex={-1} onClick={() => go(k)} className="flex h-6 flex-1 items-center"><span className={cn("h-1.5 w-full rounded-full", k < i ? "bg-fg/50" : k === i ? "bg-signal" : "bg-fg/[.12]")} /></button>)}</div>
            <div className="mt-2 grid grid-cols-[auto_1fr_auto] gap-2 sm:flex sm:items-center">
              <button type="button" disabled={i === 0} onClick={() => go(i - 1)} className={cn(btn, "border border-steel-light hover:bg-canvas disabled:opacity-40")} aria-label={t("prev")}><ArrowLeft className="h-5 w-5" /></button>
              <button type="button" onClick={() => (voice.playing ? voice.stop() : voice.play(i === n - 1 ? 0 : i))} className={cn(btn, "bg-signal px-6 font-semibold text-ink hover:bg-signal-deep")}>{voice.playing ? <Pause className="h-5 w-5" /> : voice.spoken ? <Volume2 className="h-5 w-5" /> : <Play className="h-5 w-5" />}{voice.playing ? t("pause") : t("play")}</button>
              <button type="button" disabled={i === n - 1} onClick={() => go(i + 1)} className={cn(btn, "border border-steel-light hover:bg-canvas disabled:opacity-40 sm:order-none")} aria-label={t("next")}><ArrowRight className="h-5 w-5" /></button>
              <span className="hidden text-[14.5px] text-muted tabular sm:ml-auto sm:inline">{i + 1} / {n}</span>
            </div>
          </div>
        </section>
        <div className="space-y-5">
          <button type="button" onClick={() => { voice.stop(); startTour(lesson.id); }} className={cn(btn, "w-full bg-ink font-semibold text-white hover:bg-ink-700")}><MonitorPlay className="h-5 w-5 text-signal" />{t("live")}</button>
          <section>
            <h2 className="mb-1 font-sans text-[16px] font-semibold tracking-normal">{t("read")}</h2>
            <ol className="divide-y divide-edge border-y border-edge">
              {texts.map((s, k) => <li key={k}><button type="button" aria-current={k === i ? "step" : undefined} onClick={() => go(k)} className={cn("flex w-full gap-3 px-1 py-2.5 text-left text-[15.5px] leading-relaxed hover:bg-fg/[.04]", k === i ? "font-medium" : "text-fg/80")}><span className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold tabular", k === i ? "bg-signal text-ink" : "bg-fg/[.08]")}>{k + 1}</span><span className="min-w-0">{s}</span></button></li>)}
            </ol>
          </section>
          {isDone ? <p className="flex items-center gap-2 text-[15.5px] text-good"><Check className="h-5 w-5" aria-hidden="true" />{t("done")}</p> : <button type="button" onClick={finish} className={cn(btn, "w-full border border-steel-light hover:bg-canvas")}><Check className="h-5 w-5" />{t("mark")}</button>}
          {after && <Link to={`/erp/learn/${after.id}`} className="flex items-center gap-3 rounded-lg border border-edge bg-surface p-3.5 hover:bg-canvas"><span className="min-w-0 flex-1"><span className="block text-[14px] text-muted">{t("after")}</span><span className="block text-[16px] font-semibold leading-snug">{lessonText(after, lang).title}</span></span><ChevronRight className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" /></Link>}
        </div>
      </div>
    </article>
  );
}
export { LESSONS };
