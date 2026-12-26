# The lessons in the staff app

Learn (in the menu, and behind the Help button) teaches the app in Tamil and English: 28 short lessons, one job each. A lesson plays like a short film (a picture of the screen, a yellow frame on the thing it is about, a voice and the words), and **Show me on the screen** walks through the same steps on the real screens. Nothing can be saved while a lesson is on.

| What | Where |
| --- | --- |
| The words of every lesson, in both languages, and the screen and the thing each step points at | `frontend/src/erp/learn/content.js` |
| One line in Tamil on what every screen and list is for | `frontend/src/erp/learn/tamil.js` |
| Pictures, and where the yellow frame goes | `frontend/public/learn/*.webp`, `frontend/src/erp/learn/shots.json` |
| Voices, and the second at which each step starts | `frontend/public/learn/voice/<en or ta>/*.mp3`, `frontend/src/erp/learn/voice.json` |

A step points at a thing by its `data-tour` name (`data-tour="save"`, `data-tour="field-vendor_id"`…). Button names stay in English in the Tamil text, because that is what the person sees on the screen.

## After changing a lesson or a screen

Without new pictures or voices the lesson still works: a step without a picture shows its words, and a lesson without a recording is read by the phone's own voice.

**Pictures** (about 6 minutes for all). Run the app with sample data (two terminals, see the main README), then:

```bash
pip install playwright pillow
python3 scripts/learn/shots.py               # all lessons; or: shots.py quote order
```

It opens every step on a computer and a phone screen, and lists any step whose record or button it can't find. Pictures nothing uses any more are removed.

**Voices** (about 15 minutes for all, on an ordinary computer). Only lessons whose words changed are recorded again.

```bash
pip install kokoro-onnx numpy "coqui-tts[codec]" torch torchaudio     # and ffmpeg
KOKORO_DIR=~/voices INDIC_TTS_DIR=~/voices/ta python3 scripts/learn/voice.py
```

- English: [Kokoro](https://github.com/thewh1teagle/kokoro-onnx/releases) (`kokoro-v1.0.onnx`, `voices-v1.0.bin`), voice `af_heart`.
- Tamil: [AI4Bharat Indic-TTS](https://github.com/AI4Bharat/Indic-TTS/releases) (`ta.zip`), female voice. It reads Tamil letters only, so `SOUND` in `voice.py` says how each English button name sounds. The script stops and names any that is missing.
