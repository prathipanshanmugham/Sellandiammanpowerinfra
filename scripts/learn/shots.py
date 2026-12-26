#!/usr/bin/env python3
"""Takes the pictures of the lessons (frontend/public/learn/*.webp and frontend/src/erp/learn/shots.json).

Every step of every lesson in content.js is opened in the real app with the sample data, on a computer screen and on a phone,
and the place of the thing the step is about is written down, so the lesson can draw its yellow frame there. A picture that
looks the same for several steps is kept once.

    pip install playwright pillow      (and a Chrome or Chromium)
    1. run the app with sample data    (README.md in this folder)
    2. python3 scripts/learn/shots.py [lesson ...]

Without names it takes all of them and removes pictures nothing uses any more."""
import asyncio
import hashlib
import io
import json
import os
import shutil
import sys
from pathlib import Path

from PIL import Image
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2] / "frontend"
OUT = ROOT / "public" / "learn"
INDEX = ROOT / "src" / "erp" / "learn" / "shots.json"
BASE = os.environ.get("LEARN_URL", "http://127.0.0.1:5173")
MAIL = os.environ.get("LEARN_DOMAIN", "demo.sellandiammanpowerinfra.test")
PASSWORD = os.environ.get("LEARN_PASSWORD", "Demo@12345")
AS = {"setup": "admin", "logins": "admin", "website": "admin", "approve": "manager.erode"}  # everything else as the director
SCREENS = {"d": dict(viewport={"width": 1280, "height": 800}, device_scale_factor=1.5), "m": dict(viewport={"width": 390, "height": 760}, device_scale_factor=2, is_mobile=True, has_touch=True)}
QUIET = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}[data-sonner-toaster]{display:none!important}"
LESSONS = "import('/src/erp/learn/content.js').then((m) => m.LESSONS.map((l) => ({ id: l.id, steps: l.steps.map((s) => ({ to: s.to, at: s.at })) })))"
ADDRESS = "(to) => import('/src/erp/learn/Tour.jsx').then((m) => m.resolveTo(to, [{ key: 'projects' }]))"
# puts the thing in view and gives its place on the screen, cut off at the edges and at the bar at the bottom of a phone
PLACE = """async (at) => {
  const { findTarget } = await import('/src/erp/learn/Tour.jsx');
  document.activeElement?.blur?.();
  let el = null;
  for (let i = 0; i < 60 && !(el = findTarget(at)); i += 1) await new Promise((ok) => setTimeout(ok, 100));
  if (!el) return null;
  const h = el.getBoundingClientRect().height;
  el.scrollIntoView({ block: h > innerHeight * 0.6 ? 'start' : 'center', inline: 'center' });
  await new Promise((ok) => setTimeout(ok, 250));
  const r = el.getBoundingClientRect();
  const bar = !el.closest('[role=dialog]') && document.querySelector('[data-tour=bar]');
  const edge = bar && bar.getBoundingClientRect().height && !bar.contains(el) ? bar.getBoundingClientRect().top : innerHeight;
  const x = Math.max(0, r.left), y = Math.max(0, r.top);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(Math.min(innerWidth, r.right) - x), h: Math.round(Math.min(edge, r.bottom) - y) };
}"""


async def main(only):
    index = json.loads(INDEX.read_text()) if INDEX.exists() else {}
    OUT.mkdir(parents=True, exist_ok=True)
    missing = []
    async with async_playwright() as pw:
        chrome = shutil.which("google-chrome") or shutil.which("chromium")
        b = await pw.chromium.launch(**({"executable_path": chrome} if chrome else {}), args=["--no-sandbox", "--disable-gpu", "--host-resolver-rules=MAP accounts.google.com 127.0.0.1"])
        pages = {}

        async def page_for(who, kind):
            if (who, kind) not in pages:
                ctx = await b.new_context(**SCREENS[kind], locale="en-GB", timezone_id="Asia/Kolkata", color_scheme="light")
                r = await ctx.request.post(f"{BASE}/api/auth/login", data={"email": f"{who}@{MAIL}", "password": PASSWORD})
                assert r.ok, f"{who} could not sign in: {await r.text()}"
                p = await ctx.new_page()
                await p.goto(f"{BASE}/erp", wait_until="networkidle")
                close = p.locator('[data-tour="first-time"] button[aria-label]')  # the welcome strip is not part of the lessons
                if await close.count():
                    await close.first.click()
                pages[who, kind] = p
            return pages[who, kind]

        lessons = await (await page_for("director", "d")).evaluate(LESSONS)
        for les in lessons:
            if only and les["id"] not in only:
                continue
            for kind in SCREENS:
                p = await page_for(AS.get(les["id"], "director"), kind)
                now = None
                for n, s in enumerate(les["steps"], 1):
                    key = f"{les['id']}-{n}"
                    index.setdefault(key, {}).pop(kind, None)
                    if s["to"] != now:
                        to = await p.evaluate(ADDRESS, s["to"])
                        if not to:
                            missing.append(f"{key}: no sample record for {s['to']}")
                            now = None
                            continue
                        await p.goto(BASE + to, wait_until="networkidle")
                        await p.add_style_tag(content=QUIET)
                        await p.wait_for_timeout(500)
                        now = s["to"]
                    box = await p.evaluate(PLACE, s["at"])
                    if not box or box["w"] < 8 or box["h"] < 8:
                        missing.append(f"{key} ({'computer' if kind == 'd' else 'phone'}): {s['at']} is not on {s['to']}")
                        continue
                    im = Image.open(io.BytesIO(await p.screenshot())).convert("RGB")
                    buf = io.BytesIO()
                    im.save(buf, "WEBP", quality=74, method=6)
                    f = hashlib.sha256(im.tobytes()).hexdigest()[:10]
                    (OUT / f"{f}.webp").write_bytes(buf.getvalue())
                    vp = SCREENS[kind]["viewport"]
                    index[key][kind] = {"f": f, "W": vp["width"], "H": vp["height"], "box": box}
            print(les["id"], "done", flush=True)
        await b.close()
    known = {f"{les['id']}-{n}" for les in lessons for n in range(1, len(les["steps"]) + 1)}
    index = {k: v for k, v in sorted(index.items()) if k in known and v}
    INDEX.write_text(json.dumps(index, separators=(",", ":")) + "\n")
    used = {x["f"] for v in index.values() for x in v.values()}
    for old in OUT.glob("*.webp"):
        if old.stem not in used:
            old.unlink()
    size = sum(x.stat().st_size for x in OUT.glob("*.webp"))
    print(f"{len(used)} pictures, {size / 1e6:.1f} MB, for {len(index)} steps")
    for m in missing:
        print("MISSING", m)
    return 1 if missing else 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main(set(sys.argv[1:]))))
