#!/usr/bin/env python3
"""Records the voice of the lessons (frontend/public/learn/voice/<en|ta>/<lesson>.mp3 and frontend/src/erp/learn/voice.json).

    python3 scripts/learn/voice.py [en|ta] [lesson ...] [--all]

Only lessons whose words changed are recorded again; --all does every one. voice.json keeps, for each lesson, the second at which
every step starts, so the picture moves with the voice. README.md in this folder says where the two voices come from.

The Tamil voice reads Tamil letters only, so the English button names in a Tamil text are written the way they sound (SOUND
below). The words on the screen are not touched. A new button name in content.js needs a line there; the script says which."""
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2] / "frontend"
OUT = ROOT / "public" / "learn" / "voice"
INDEX = ROOT / "src" / "erp" / "learn" / "voice.json"
KOKORO = Path(os.environ.get("KOKORO_DIR", "."))  # kokoro-v1.0.onnx and voices-v1.0.bin
INDIC = Path(os.environ.get("INDIC_TTS_DIR", "ta"))  # the "ta" folder of AI4Bharat's Indic-TTS: fastpitch/ and hifigan/
RATE = 24000
LEAD, GAP, STEP, TAIL = 0.15, 0.28, 0.75, 0.5  # seconds of quiet: before the first word, between sentences, between steps, at the end

# letters that are read one by one, and signs
EN = [(r"\+", "plus"), ("&", " and "), ("[“”]", ""), (r"\b(TNPDCL|CEIG|GST|TDS|AMC|PF|ESI|RA|HT|EMD|PDF|CEO)\b", lambda m: " ".join(m[1]))]

SOUND = {
    "To do now": "டு டூ நவ்", "Home": "ஹோம்", "Menu-வை": "மெனுவை", "Menu": "மெனு", "Sales": "சேல்ஸ்", "Projects": "ப்ராஜெக்ட்ஸ்", "Materials": "மெட்டீரியல்ஸ்", "Money overview": "மணி ஓவர்வியூ", "Money": "மணி",
    "Enter money received": "என்டர் மணி ரிசீவ்ட்", "Find": "ஃபைண்ட்", "Help": "ஹெல்ப்", "Check in": "செக் இன்", "Check out": "செக் அவுட்", "Allow": "அலவ்", "profile-ஐ": "ப்ரொஃபைலை", "Ask for leave": "ஆஸ்க் ஃபார் லீவ்",
    "Payslips": "பே ஸ்லிப்ஸ்", "Send for approval": "செண்ட் ஃபார் அப்ரூவல்", "Approvals": "அப்ரூவல்ஸ்", "Approve": "அப்ரூவ்", "Reject": "ரிஜெக்ட்", "New lead": "நியூ லீட்", "New work permit": "நியூ வொர்க் பெர்மிட்",
    "New service request": "நியூ சர்வீஸ் ரிக்வெஸ்ட்", "New payroll": "நியூ பேரோல்", "New login": "நியூ லாகின்", "New": "நியூ", "Save": "சேவ்", "Log the first call": "லாக் தி ஃபர்ஸ்ட் கால்", "Move to": "மூவ் டு",
    "draft-ஆ": "ட்ராஃப்டா", "draft": "ட்ராஃப்ட்", "Make the proposal": "மேக் தி ப்ரொபோசல்", "Make the invoice": "மேக் தி இன்வாய்ஸ்", "More details": "மோர் டீடெயில்ஸ்", "More": "மோர்", "Open as PDF": "ஓபன் ஆஸ் பி டி எஃப்",
    "PDF-ஆ": "பி டி எஃப்பா", "PDF-ஐ": "பி டி எஃப்பை", "PDF": "பி டி எஃப்", "Mark as sent": "மார்க் ஆஸ் செண்ட்", "Mark sent to vendor": "மார்க் செண்ட் டு வெண்டர்", "Mark verified": "மார்க் வெரிஃபைட்", "Mark paid": "மார்க் பெய்ட்",
    "Client accepted": "க்ளையண்ட் அக்செப்டட்", "Schedule": "ஷெட்யூல்", "Site": "சைட்", "Bills": "பில்ஸ்", "Quality & safety": "குவாலிட்டி அண்ட் சேஃப்டி", "Papers": "பேப்பர்ஸ்", "Daily report": "டெய்லி ரிப்போர்ட்",
    "Record certification": "ரெக்கார்ட் சர்டிஃபிகேஷன்", "permit-ஐ": "பெர்மிட்டை", "permit": "பெர்மிட்", "Start work": "ஸ்டார்ட் வொர்க்", "Issue certificate": "இஷ்யூ சர்டிஃபிகேட்", "Issue invoice": "இஷ்யூ இன்வாய்ஸ்",
    "Order this material": "ஆர்டர் திஸ் மெட்டீரியல்", "Ask vendors for prices": "ஆஸ்க் வெண்டர்ஸ் ஃபார் ப்ரைசஸ்", "Put into stock": "புட் இன்டு ஸ்டாக்", "Stock": "ஸ்டாக்", "Goods received": "குட்ஸ் ரிசீவ்ட்", "Send material": "செண்ட் மெட்டீரியல்",
    "Confirm": "கன்ஃபர்ம்", "Resolve": "ரிசால்வ்", "Activate": "ஆக்டிவேட்", "Maintenance visits": "மெயின்டனன்ஸ் விசிட்ஸ்", "Start visit": "ஸ்டார்ட் விசிட்", "Complete visit": "கம்ப்ளீட் விசிட்", "Type": "டைப்",
    "To collect": "டு கலெக்ட்", "Pay this bill": "பே திஸ் பில்", "Expense": "எக்ஸ்பென்ஸ்", "Work it out": "வொர்க் இட் அவுட்", "Edit": "எடிட்", "CEO view": "சி இ ஓ வியூ", "Needs you": "நீட்ஸ் யூ", "Reports": "ரிப்போர்ட்ஸ்",
    "Excel": "எக்செல்", "Expiry calendar": "எக்ஸ்பைரி காலெண்டர்", "Logins & roles": "லாகின்ஸ் அண்ட் ரோல்ஸ்", "Company settings": "கம்பெனி செட்டிங்ஸ்", "Payroll": "பேரோல்", "professional tax": "ப்ரொஃபெஷனல் டாக்ஸ்",
    "Published on": "பப்ளிஷ்ட் ஆன்", "Publish": "பப்ளிஷ்", "On": "ஆன்", "Website editor": "வெப்சைட் எடிட்டர்", "See it first": "சீ இட் ஃபர்ஸ்ட்",
    "GST": "ஜி எஸ் டி", "TDS": "டி டி எஸ்", "AMC-ன்னா": "ஏ எம் சின்னா", "AMC-ஐ": "ஏ எம் சியை", "AMC": "ஏ எம் சி", "PF": "பி எஃப்", "ESI": "இ எஸ் ஐ", "HT": "ஹெச் டி", "EMD": "இ எம் டி", "TNPDCL": "டி என் பி டி சி எல்", "CEIG": "சி இ ஐ ஜி", "RA": "ஆர் ஏ",
}


def lessons():
    js = "import('./src/erp/learn/content.js').then((m) => console.log(JSON.stringify(m.LESSONS.map((l) => ({ id: l.id, en: l.steps.map((s) => s.en), ta: l.steps.map((s) => s.ta) })))))"
    return json.loads(subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT, check=True, capture_output=True, text=True).stdout)


def spoken(text, lang):
    if lang == "en":
        for pat, to in EN:
            text = re.sub(pat, to, text)
        return re.sub(r"\s+", " ", text).strip()
    text = text.replace("“", "").replace("”", "").replace("+", " ப்ளஸ் ")
    for name in sorted(SOUND, key=len, reverse=True):
        text = re.sub(rf"(?<![A-Za-z]){re.escape(name)}(?![A-Za-z])", SOUND[name], text)
    left = re.findall(r"[A-Za-z][A-Za-z ]*", text)
    if left:
        raise SystemExit(f"No Tamil spelling for {left} in: {text}\nAdd it to SOUND in {Path(__file__).name}.")
    return re.sub(r"\s+", " ", text.replace("-", "")).strip()


def sentences(text):
    return [s.strip() for s in re.split(r"(?<=[.?!])\s+", text) if s.strip()]


def trim(a, rate, level=0.006, keep=0.03):
    loud = np.flatnonzero(np.abs(a) > level)
    if not len(loud):
        return a[:0]
    k = int(keep * rate)
    return a[max(0, loud[0] - k):loud[-1] + k]


class English:
    def __init__(self):
        from kokoro_onnx import Kokoro
        self.k = Kokoro(str(KOKORO / "kokoro-v1.0.onnx"), str(KOKORO / "voices-v1.0.bin"))

    def __call__(self, text):
        a, rate = self.k.create(text, voice="af_heart", speed=0.9, lang="en-us")
        return np.asarray(a, dtype=np.float32), rate


class Tamil:
    def __init__(self):
        import torch
        from TTS.utils.synthesizer import Synthesizer
        torch.set_num_threads(os.cpu_count() or 2)
        tmp = Path(tempfile.mkdtemp())
        for part in ("fastpitch", "hifigan"):  # the files name a folder of the machine they were trained on
            cfg = re.sub(r'("speakers_file":\s*)"[^"]*"', lambda m: m[1] + json.dumps(str(INDIC / "fastpitch" / "speakers.pth")), (INDIC / part / "config.json").read_text())
            (tmp / f"{part}.json").write_text(cfg)
        self.s = Synthesizer(tts_checkpoint=str(INDIC / "fastpitch/best_model.pth"), tts_config_path=str(tmp / "fastpitch.json"), tts_speakers_file=str(INDIC / "fastpitch/speakers.pth"),
                             vocoder_checkpoint=str(INDIC / "hifigan/best_model.pth"), vocoder_config=str(tmp / "hifigan.json"), use_cuda=False)

    def __call__(self, text):
        return np.asarray(self.s.tts(text, speaker_name="female"), dtype=np.float32), self.s.output_sample_rate


def record(say, steps, lang, dest):
    """One sound file; returns the second at which each step starts."""
    parts, at, t, rate = [], [], 0.0, None

    def add(a):
        nonlocal t
        parts.append(a)
        t += len(a) / rate
    for n, text in enumerate(steps):
        for k, sentence in enumerate(sentences(spoken(text, lang))):
            a, rate = say(sentence)
            add(np.zeros(int((LEAD if n == k == 0 else GAP if k else STEP) * rate), np.float32))
            if k == 0:
                at.append(round(t, 2))
            add(trim(a, rate))
    add(np.zeros(int(TAIL * rate), np.float32))
    raw = np.concatenate(parts)
    raw = (np.clip(raw / max(1e-6, np.abs(raw).max()) * 0.95, -1, 1) * 32767).astype("<i2").tobytes()
    dest.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "s16le", "-ar", str(rate), "-ac", "1", "-i", "-", "-af", "highpass=f=70,loudnorm=I=-16:TP=-1.5:LRA=9", "-ar", str(RATE), "-codec:a", "libmp3lame", "-b:a", "48k", str(dest)],
                   input=raw, check=True)
    return at, round(t, 2)


def main(args):
    every = "--all" in args
    langs = [a for a in args if a in ("en", "ta")] or ["en", "ta"]
    only = {a for a in args if a not in ("en", "ta", "--all")}
    index = json.loads(INDEX.read_text()) if INDEX.exists() else {}
    todo = lessons()
    ids = {x["id"] for x in todo}
    for lang in langs:
        have = index.setdefault(lang, {})
        for gone in [k for k in have if k not in ids]:
            have.pop(gone)
            (OUT / lang / f"{gone}.mp3").unlink(missing_ok=True)
        say, total = None, 0
        for x in todo:
            words = hashlib.sha256("\n".join(spoken(s, lang) for s in x[lang]).encode()).hexdigest()[:8]
            dest = OUT / lang / f"{x['id']}.mp3"
            if (only and x["id"] not in only) or (not every and not only and have.get(x["id"], {}).get("h") == words and dest.exists()):
                continue
            say = say or (English() if lang == "en" else Tamil())
            at, length = record(say, x[lang], lang, dest)
            have[x["id"]] = {"t": at, "s": length, "h": words}
            total += length
            print(lang, x["id"], f"{length:.0f} s", flush=True)
            INDEX.write_text(json.dumps({k: dict(sorted(v.items())) for k, v in sorted(index.items())}, separators=(",", ":")) + "\n")
        print(lang, f"{total / 60:.1f} minutes recorded,", f"{sum(p.stat().st_size for p in (OUT / lang).glob('*.mp3')) / 1e6:.1f} MB in all")


if __name__ == "__main__":
    main(sys.argv[1:])
