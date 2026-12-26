#!/usr/bin/env bash
# Builds the hosted preview: the real backend runs in memory with sample data, its answers are saved,
# then the frontend is built in preview mode and the data and PDFs are copied next to it.
set -euo pipefail
cd "$(dirname "$0")/.."
python3 demo/export.py demo/build
rm -rf demo/build/site
(cd frontend && VITE_DEMO=true npx vite build --base=./ --outDir ../demo/build/site --emptyOutDir)
cp -r demo/build/data demo/build/pdf demo/build/site/
# page images, so the PDFs show inside the preview even where the browser can't display a PDF in a frame
python3 - <<'PY'
import json, subprocess, pathlib
site = pathlib.Path("demo/build/site")
pages = {}
for pdf in sorted((site / "pdf").glob("*.pdf")):
    subprocess.run(["pdftoppm", "-jpeg", "-jpegopt", "quality=82", "-r", "96", str(pdf), str(site / "pdf" / pdf.stem)], check=True)
    pages[pdf.stem] = sorted(p.name for p in (site / "pdf").glob(f"{pdf.stem}-*.jpg"))
(site / "data" / "pdf_pages.json").write_text(json.dumps(pages))
print("pdf pages:", sum(len(v) for v in pages.values()))
PY
# artifact.html: the same page as a complete document for the claude.ai preview, without the parts of an installable app
python3 - <<'PY'
import re, pathlib
site = pathlib.Path("demo/build/site")
html = (site / "index.html").read_text()
drop = ('rel="manifest"', "apple-touch-icon", "web-app-", "favicon.ico", "installable app")
html = "\n".join(l for l in html.splitlines() if not any(x in l for x in drop))
html = html.replace(", viewport-fit=cover", "").replace('rel="stylesheet" crossorigin', 'rel="stylesheet"')
about = ("Clickable preview with sample data of the Sellandiamman Power Infra app: the company website with LT and HT electrical calculators, the staff ERP for sales, projects, materials, "
         "service, money and people, customer and vendor portals, and short lessons in Tamil and English. A yellow bar at the top switches between staff roles. White pages, navy and yellow.")
html = re.sub(r"<title>.*?</title>", f'<title>Sellandiamman Power Infra</title>\n    <meta name="claude:search" content="{about}" />', html, flags=re.S)
(site / "artifact.html").write_text(html)
PY
echo "Preview ready in demo/build/site (open index.html through any static server)"
