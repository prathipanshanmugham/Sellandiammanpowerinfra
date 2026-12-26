// The spoken lesson. A lesson has one sound file per language with the second at which each step starts (voice.json, made by
// scripts/learn/voice.py). Where there is none, or it can't be loaded, the phone's or computer's own voice reads the text; without
// any voice the steps move on by themselves, slowly enough to read.
import { useCallback, useEffect, useRef, useState } from "react";
import { asset, IS_DEMO } from "@/lib/api";
import VOICE from "./voice.json";

const canSpeak = typeof speechSynthesis !== "undefined";
const deviceVoice = (lang) => (canSpeak ? speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith(lang === "ta" ? "ta" : "en")) || null : null);

// Plays from a step on. onStep(i) moves the picture along, onEnd() when the lesson is over.
export function useVoice(lesson, lang, texts, onStep, onEnd) {
  const [broken, setBroken] = useState(false);
  const track = broken ? null : VOICE[lang]?.[lesson.id];
  const audio = useRef(null);
  const from = useRef(null); // second to start at, until the sound has got there
  const timer = useRef(null);
  const latest = useRef({});
  latest.current = { onStep, onEnd, texts };
  const [playing, setPlaying] = useState(false);
  const [, ready] = useState(0);
  useEffect(() => { // some browsers load their voices a moment later
    if (!canSpeak || track) return undefined;
    const on = () => ready((x) => x + 1);
    speechSynthesis.addEventListener?.("voiceschanged", on);
    return () => speechSynthesis.removeEventListener?.("voiceschanged", on);
  }, [track]);
  const spoken = !!track || !!deviceVoice(lang);

  const stop = useCallback(() => {
    audio.current?.pause();
    clearTimeout(timer.current);
    if (canSpeak) speechSynthesis.cancel();
    setPlaying(false);
  }, []);
  useEffect(() => stop, [stop, lesson.id, lang]);

  // read a step, then go to the next one
  const say = useCallback((i) => {
    const { texts: all, onStep: step, onEnd: over } = latest.current;
    if (i >= all.length) { setPlaying(false); over?.(); return; }
    step(i);
    const next = () => { timer.current = setTimeout(() => say(i + 1), 500); };
    const v = deviceVoice(lang);
    if (!v) { timer.current = setTimeout(() => say(i + 1), Math.max(3500, all[i].length * 75)); return; }
    const u = new SpeechSynthesisUtterance(all[i]);
    u.voice = v; u.lang = v.lang; u.rate = 0.95;
    u.onend = next;
    u.onerror = (e) => { if (e.error !== "canceled" && e.error !== "interrupted") next(); };
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }, [lang]);

  useEffect(() => { // a new lesson or language is a new sound
    audio.current = null;
    if (!track) return undefined;
    const a = new Audio(asset(`/learn/voice/${lang}/${lesson.id}.mp3${IS_DEMO ? "" : `?${track.h}`}`)); // new words, new mark: browsers keep the file for long
    a.preload = "none";
    let whole = "";
    // a server that can only send a file from its beginning: fetch the whole of it, then any second can be reached
    const seek = async () => {
      const to = from.current;
      if (to === null || Math.abs(a.currentTime - to) < 0.2) return;
      const end = a.seekable.length ? a.seekable.end(a.seekable.length - 1) : 0;
      if (end >= to) { a.currentTime = to; return; }
      if (whole) return;
      try { whole = URL.createObjectURL(await (await fetch(a.src)).blob()); a.src = whole; await a.play(); } catch { /* it plays from the start */ from.current = null; }
    };
    const at = () => {
      if (from.current !== null) { if (a.currentTime < from.current - 0.3) return; from.current = null; }
      let i = 0;
      while (i + 1 < track.t.length && a.currentTime >= track.t[i + 1] - 0.05) i += 1;
      latest.current.onStep(i);
    };
    const end = () => { setPlaying(false); latest.current.onEnd?.(); };
    const fail = () => { if (a.error && a.currentSrc) { setPlaying(false); setBroken(true); } };
    const on = { loadedmetadata: seek, timeupdate: at, ended: end, error: fail };
    Object.entries(on).forEach(([k, f]) => a.addEventListener(k, f));
    a.seekNow = seek;
    audio.current = a;
    return () => { a.pause(); Object.entries(on).forEach(([k, f]) => a.removeEventListener(k, f)); if (whole) URL.revokeObjectURL(whole); };
  }, [track, lesson.id, lang]);

  const play = useCallback((i) => {
    const a = audio.current;
    if (!track || !a) { clearTimeout(timer.current); setPlaying(true); say(i); return; }
    from.current = track.t[i] || 0;
    if (a.readyState >= 1) a.seekNow();
    a.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  }, [track, say]);
  // moving to a step by hand keeps playing from there
  const jump = useCallback((i) => { if (playing) play(i); }, [playing, play]);
  return { playing, spoken, play, stop, jump };
}
