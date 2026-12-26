// "Show me on the screen": walks through a lesson on the real screens. It opens the right screen, puts a yellow frame around
// the thing it talks about and explains it in a small box. The person may press anything meanwhile: nothing is saved.
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { X, ArrowLeft, ArrowRight, Check } from "lucide-react";
import { api, setLessonNote, useMedia } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { buildAreas } from "../nav";
import { LESSONS, lessonText, stepText, useLearn } from "./lessons";
import { Shot } from "./Shot";

export const T = {
  next: ["Next", "அடுத்தது"], back: ["Back", "முந்தையது"], done: ["Finish", "முடிஞ்சது"], close: ["Close the lesson", "பாடத்தை மூடு"], wait: ["Opening the screen…", "பக்கம் திறக்குது…"],
  sample: ["You have nothing like this yet, so here is a picture of it.", "இது மாதிரி இன்னும் உங்ககிட்ட இல்ல, அதனால ஒரு படம்."], well: ["That's the lesson.", "பாடம் முடிஞ்சது."], again: ["Next lesson", "அடுத்த பாடம்"],
  safe: ["You can press anything. Nothing is saved during a lesson.", "எதை வேணும்னாலும் அழுத்திப் பாருங்க. பாடம் நடக்கும்போது எதுவும் சேவ் ஆகாது."],
  note: ["This is a lesson, so nothing was saved. Close the lesson to do it for real.", "இது பாடம், அதனால எதுவும் சேவ் ஆகல. நிஜமா செய்யணும்னா பாடத்தை மூடிட்டு செய்யுங்க."],
};
export const tx = (k, lang) => T[k][lang === "ta" ? 1 : 0];

const firstOf = async (entity, filter) => { try { return (await api.get(`/e/${entity}`, { params: { ...filter, size: 1 } })).data.items[0] || null; } catch { return null; } };

// The real address of a step (see the top of content.js), or null when there is no such record yet
export async function resolveTo(to, areas = []) {
  const [path, query = ""] = String(to || "").split("?");
  const q = new URLSearchParams(query);
  if (path === "/erp/area/:mine") return areas[0] ? `/erp/area/${areas[0].key}` : null;
  const m = /^\/erp\/e\/([a-z_]+)\/:first$/.exec(path);
  if (m) {
    const { tab, ...filter } = Object.fromEntries(q);
    const d = await firstOf(m[1], filter);
    return d ? `/erp/e/${m[1]}/${d.id}${tab ? `?tab=${tab}` : ""}` : null;
  }
  for (const [k, v] of [...q]) { // pr_id=:purchase_requests~status=approved, amount=:invoices.balance~status=issued
    const r = /^:([a-z_]+)(?:\.([a-z_]+))?((?:~[a-z_]+=[^~]+)*)$/.exec(v);
    if (!r) continue;
    const d = await firstOf(r[1], Object.fromEntries(r[3].split("~").filter(Boolean).map((x) => x.split("="))));
    if (d?.[r[2] || "id"]) q.set(k, d[r[2] || "id"]); else q.delete(k);
  }
  const rest = q.toString();
  return rest ? `${path}?${rest}` : path;
}

const seen = (el) => { const r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(el).visibility !== "hidden"; };
export function findTarget(at) {
  for (const name of [].concat(at || [])) {
    const el = [...document.querySelectorAll(`[data-tour="${name}"]`)].filter(seen).pop(); // the last one is on top (a form over a list)
    if (el) return el;
  }
  return null;
}

export function TourHost() {
  const { tour, setTour, startTour, lessons, lang, setLang, markDone } = useLearn();
  const { meta, user } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const phone = useMedia("(max-width: 767.98px)");
  const lesson = tour && LESSONS.find((l) => l.id === tour.id);
  const step = lesson?.steps[tour.i];
  const last = lesson && tour.i >= lesson.steps.length;
  const [box, setBox] = useState(null); // where the frame goes
  const [look, setLook] = useState("wait"); // wait, live or picture
  const shownTo = useRef(null);
  const path = useRef("");
  path.current = loc.pathname + loc.search;

  const stop = useCallback(() => { shownTo.current = null; setBox(null); setTour(null); }, [setTour]);
  const go = useCallback((d) => setTour((t) => (t ? { ...t, i: Math.max(0, t.i + d) } : t)), [setTour]);

  // open the step's screen, then wait for the thing to appear
  useEffect(() => {
    if (!step) return undefined;
    let on = true;
    let timer;
    let el = null;
    setBox(null);
    setLook("wait");
    (async () => {
      if (step.to !== shownTo.current) {
        const to = await resolveTo(step.to, buildAreas(meta, user));
        if (!on) return;
        shownTo.current = step.to;
        if (!to) { setLook("picture"); shownTo.current = null; return; }
        if (to !== path.current) nav(to);
      }
      const from = Date.now();
      let same = 0;
      let old = "";
      const look_ = () => {
        if (!on) return;
        el = el && el.isConnected && seen(el) ? el : findTarget(step.at);
        if (el) {
          const r = el.getBoundingClientRect();
          if (!el.dataset.tourSeen || el.dataset.tourSeen !== `${lesson.id}${tour.i}`) {
            el.dataset.tourSeen = `${lesson.id}${tour.i}`;
            el.scrollIntoView({ block: r.height > window.innerHeight * 0.6 ? "start" : "center", inline: "center" });
            same = 0;
          }
          const key = [r.left, r.top, r.width, r.height].map(Math.round).join();
          same = key === old ? same + 1 : 0;
          if (key !== old) { old = key; setBox({ x: r.left, y: r.top, w: r.width, h: r.height }); }
          setLook("live");
        } else if (Date.now() - from > (step.at ? 6000 : 300)) setLook(step.at ? "picture" : "live");
        timer = setTimeout(look_, same > 8 ? 250 : 60);
      };
      look_();
    })();
    return () => { on = false; clearTimeout(timer); };
  }, [tour?.id, tour?.i]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (last && lesson) markDone(lesson.id); }, [last, lesson]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setLessonNote(tour ? tx("note", lang) : ""); return () => setLessonNote(""); }, [!!tour, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  // keys: right and left to move, Esc to close the lesson (and nothing under it)
  useEffect(() => {
    if (!tour) return undefined;
    const key = (e) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName || "");
      if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); stop(); }
      if (!typing && e.key === "ArrowRight" && !last) { e.preventDefault(); go(1); }
      if (!typing && e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [tour, last, go, stop]);

  if (!tour || !lesson) return null;
  const n = lesson.steps.length;
  const after = lessons[lessons.findIndex((l) => l.id === lesson.id) + 1];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const live = look === "live" && box && step;
  const pad = 6;
  const f = live ? { left: Math.max(4, box.x - pad), top: Math.max(4, box.y - pad), width: Math.min(box.w + pad * 2, vw - 8), height: Math.min(box.h + pad * 2, vh - Math.max(4, box.y - pad) - 4) } : null;
  // the box goes below the frame if there is room, else above; on phones it sits at the edge away from the frame
  const wide = Math.min(400, vw - 24);
  let place = { left: (vw - wide) / 2, bottom: 24, width: wide };
  if (phone) place = f && f.top + f.height / 2 > vh * 0.52 ? { left: 8, right: 8, top: 8 } : { left: 8, right: 8, bottom: "calc(8px + env(safe-area-inset-bottom))" };
  else if (f) {
    const left = Math.min(Math.max(12, f.left + Math.min(f.width / 2, 260) - wide / 2), vw - wide - 12);
    if (vh - f.top - f.height > 230) place = { left, top: f.top + f.height + 14, width: wide };
    else if (f.top > 230) place = { left, bottom: vh - f.top + 14, width: wide };
    else if (vw - f.left - f.width > wide + 30) place = { left: f.left + f.width + 14, top: Math.min(Math.max(12, f.top), vh - 260), width: wide };
    else if (f.left > wide + 30) place = { left: f.left - wide - 14, top: Math.min(Math.max(12, f.top), vh - 260), width: wide };
  }
  return (
    <div data-tour-ui="" className="pointer-events-none fixed inset-0 z-[90]">
      {f ? <div className="fixed rounded-md" style={{ ...f, boxShadow: "0 0 0 3px #FFC400, 0 0 0 9999px rgba(15,23,42,.5)", transition: "left .18s, top .18s, width .18s, height .18s" }} /> : <div className="fixed inset-0 bg-ink/50" />}
      <section role="dialog" aria-label={lessonText(lesson, lang).title} lang={lang} className={cn("pointer-events-auto fixed rounded-xl bg-surface text-fg shadow-pop")} style={{ ...place, pointerEvents: "auto" }}>
        <header className="flex items-center gap-2 border-b border-edge py-1.5 pl-4 pr-1.5">
          <p className="min-w-0 flex-1 truncate text-[13.5px] text-muted">{lessonText(lesson, lang).title}</p>
          <button type="button" onClick={() => setLang(lang === "ta" ? "en" : "ta")} className="min-h-9 rounded-md px-2.5 text-[14px] font-medium text-cable hover:bg-fg/5">{lang === "ta" ? "English" : "தமிழ்"}</button>
          <button type="button" onClick={stop} className="flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-fg/5" aria-label={tx("close", lang)}><X className="h-4 w-4" /></button>
        </header>
        <div className="px-4 py-3">
          {last ? (
            <p className="flex items-center gap-2 text-[16px] font-medium"><Check className="h-5 w-5 text-good" aria-hidden="true" />{tx("well", lang)}</p>
          ) : (
            <>
              <p className="text-[16px] leading-relaxed" aria-live="polite">{stepText(step, lang)}</p>
              {tour.i === 0 && look !== "wait" && <p className="mt-1.5 text-[14px] text-muted">{tx("safe", lang)}</p>}
              {look === "wait" && <p className="mt-1.5 text-[13.5px] text-muted">{tx("wait", lang)}</p>}
              {look === "picture" && <div className="mt-3"><Shot id={lesson.id} n={tour.i} phone={phone} view={0.7} /><p className="mt-1.5 text-[13.5px] text-muted">{tx("sample", lang)}</p></div>}
            </>
          )}
        </div>
        <footer className="flex items-center gap-2 px-4 pb-3">
          <span className="mr-auto text-[13.5px] text-muted tabular">{last ? "" : `${tour.i + 1} / ${n}`}</span>
          {tour.i > 0 && <button type="button" onClick={() => go(-1)} className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-steel-light px-3 text-[15px] hover:bg-canvas"><ArrowLeft className="h-4 w-4" />{tx("back", lang)}</button>}
          {!last ? <button type="button" autoFocus onClick={() => go(1)} className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-signal px-4 text-[15px] font-semibold text-ink hover:bg-signal-deep">{tour.i === n - 1 ? tx("done", lang) : tx("next", lang)}{tour.i < n - 1 && <ArrowRight className="h-4 w-4" />}</button>
            : after ? <button type="button" onClick={() => { shownTo.current = null; startTour(after.id); }} className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-signal px-4 text-[15px] font-semibold text-ink hover:bg-signal-deep">{tx("again", lang)}: {lessonText(after, lang).title}</button>
              : <button type="button" onClick={stop} className="inline-flex min-h-10 items-center rounded-md bg-signal px-4 text-[15px] font-semibold text-ink hover:bg-signal-deep">{tx("done", lang)}</button>}
        </footer>
      </section>
    </div>
  );
}
