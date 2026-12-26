// The lessons inside the staff app: who they are for, what language they show in, what has been learnt, and the live tour.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, store } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ENTITIES, SCREENS } from "../guide";
import { LESSONS } from "./content";
import { TA_LISTS, TA_SCREENS } from "./tamil";

export { LESSONS };

// Text of a lesson in one language: { title, sub }
export const lessonText = (l, lang) => (lang === "ta" ? l.ta : l.en) || l.en;
// Text of a step. An English name with a Tamil ending (More-ல) stays on one line.
export const stepText = (s, lang) => (s[lang] || s.en).replace(/-(?=[\u0B80-\u0BFF])/g, "-\u2060");

// One line on what a list or screen is for. item: { key } a list, { to } a screen, { area } a menu area
export function describeFor(item, lang) {
  if (!item) return "";
  if (lang === "ta") {
    const t = item.key ? TA_LISTS[item.key] : item.area ? TA_SCREENS[item.area] : TA_SCREENS[item.to];
    if (t) return t;
  }
  return item.d || (item.key ? ENTITIES[item.key]?.d : SCREENS[item.to]?.d) || "";
}

const Ctx = createContext({ lang: "en", setLang: () => {}, chosen: false, done: [], markDone: () => {}, tour: null, startTour: () => {}, setTour: () => {} });
export const useLearn = () => useContext(Ctx);

export function LearnProvider({ children }) {
  const { user, meta } = useAuth();
  const saved = user?.learn || {};
  const key = `spi_learn_${user?.id || ""}`;
  const [local, setLocal] = useState(() => store.get(key, {}));
  const [tour, setTour] = useState(null); // { id, i }
  const lang = local.lang || saved.lang || "en";
  const done = useMemo(() => [...new Set([...(saved.done || []), ...(local.done || [])])], [saved.done, local.done]);
  const put = useCallback((change) => {
    const n = { lang, done, ...change };
    setLocal(n);
    store.set(key, n);
    api.put("/me/preferences", { learn: n }).catch(() => { /* kept on this device */ });
  }, [key, lang, done]);
  const setLang = useCallback((l) => put({ lang: l }), [put]);
  const markDone = useCallback((id) => { if (!done.includes(id)) put({ done: [...done, id] }); }, [done, put]);
  const startTour = useCallback((id) => setTour({ id, i: 0 }), []);
  useEffect(() => { document.documentElement.dataset.learnLang = lang; }, [lang]);
  // the lessons for this person's work, in order
  const lessons = useMemo(() => (meta && user ? LESSONS.filter((l) => !l.need || l.need(meta, user)) : []), [meta, user]);
  const v = useMemo(() => ({ lang, setLang, chosen: !!(local.lang || saved.lang), done, markDone, lessons, tour, setTour, startTour }), [lang, setLang, local.lang, saved.lang, done, markDone, lessons, tour, startTour]);
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>;
}

// Lessons that teach something on this screen, best match first
export function lessonsFor(lessons, pathname) {
  const list = pathname.match(/^\/erp\/e\/([a-z_]+)/)?.[1];
  return lessons.filter((l) => (l.on || []).some((x) => (list ? x === list : pathname === x || pathname.startsWith(`${x}/`))));
}
