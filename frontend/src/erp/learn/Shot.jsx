// A picture of one step of a lesson, taken from the app with sample data, with a yellow frame on the thing it is about.
import { useState } from "react";
import { asset } from "@/lib/api";
import { cn } from "@/lib/utils";
import SHOTS from "./shots.json";

export const shotOf = (id, n, phone) => SHOTS[`${id}-${n + 1}`]?.[phone ? "m" : "d"] || null;
export const shotUrl = (s) => asset(`/learn/${s.f}.webp`); // steps that look the same share one picture

// On a computer the picture moves in on the framed part, so small text can be read. On a phone the picture is as wide as the
// page and a window (view: its height as a share of the width) moves to the framed part, so the words and Play stay in sight.
export function Shot({ id, n, phone, view = 0.78, className, alt = "" }) {
  const s = shotOf(id, n, phone);
  const [bad, setBad] = useState(false);
  if (!s || bad) return null;
  const { W, H, box } = s;
  const pc = (v, of) => `${(v / of) * 100}%`;
  const tall = phone ? Math.min(H, W * view) : H; // what can be seen at once, in the picture's own points
  let move;
  if (phone) {
    const y = !box ? 0 : box.h > tall - 24 ? box.y - 12 : box.y + box.h / 2 - tall / 2;
    move = { transform: `translateY(${pc(-Math.min(Math.max(0, y), H - tall), H)})` };
  } else if (box) {
    const k = Math.min(1.75, Math.max(1, Math.min((W * 0.72) / box.w, (H * 0.6) / box.h)));
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    // keep the framed part near the middle, without showing past the edges of the picture
    const tx = Math.min(0, Math.max(W - W * k, W / 2 - cx * k));
    const ty = Math.min(0, Math.max(H - H * k, H / 2 - cy * k));
    move = { transform: `translate(${pc(tx, W)}, ${pc(ty, H)}) scale(${k})`, transformOrigin: "0 0" };
  }
  return (
    <div className={cn("relative overflow-hidden rounded-lg border border-edge bg-canvas", className)} style={{ aspectRatio: `${W} / ${tall}` }}>
      <div className="absolute inset-x-0 top-0 transition-transform duration-500 ease-out" style={{ aspectRatio: `${W} / ${H}`, ...move }}>
        <img src={shotUrl(s)} alt={alt} width={W} height={H} className="h-full w-full object-cover" onError={() => setBad(true)} />
        {box && <span aria-hidden="true" className="absolute rounded-md" style={{ left: pc(Math.max(2, box.x - 5), W), top: pc(Math.max(2, box.y - 5), H), width: pc(Math.min(box.w + 10, W - Math.max(2, box.x - 5) - 2), W), height: pc(Math.min(box.h + 10, H - Math.max(2, box.y - 5) - 2), H), boxShadow: "0 0 0 3px #FFC400, 0 0 0 2000px rgba(15,23,42,.28)" }} />}
      </div>
    </div>
  );
}
