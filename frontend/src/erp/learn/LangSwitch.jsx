import { cn } from "@/lib/utils";
import { useLearn } from "./lessons";

export function LangSwitch({ className }) {
  const { lang, setLang } = useLearn();
  return (
    <div role="group" aria-label="Language / மொழி" className={cn("inline-flex overflow-hidden rounded-md border border-steel-light", className)}>
      {[["ta", "தமிழ்"], ["en", "English"]].map(([k, l]) => <button key={k} type="button" lang={k} aria-pressed={lang === k} onClick={() => setLang(k)} className={cn("min-h-11 min-w-[104px] px-4 text-[16px]", lang === k ? "bg-ink font-semibold text-white" : "bg-surface text-fg/85 hover:bg-canvas")}>{l}</button>)}
    </div>
  );
}
