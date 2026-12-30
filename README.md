# Comics Maker

A Claude Code skill that turns a one-line idea (and, if you like, your own face) into a
**finished comic book**:

- a story plan and a **character sheet you approve first**;
- every page drawn with **Nano Banana 3** (or GPT Image 2.5), the hero consistent on every page;
- lettering: captions, speech bubbles and SFX, **Hebrew set right to left**, placed so they
  **never cover a face** and never fall into the wrong panel;
- a **print-ready PDF** (3 mm bleed, crop marks, standard comic size) and a light **screen PDF**;
- a **page-flip web reader** and a **vertical scroll reader for phones** (webtoon style);
- optional read-aloud narration with ElevenLabs.

Part of the image and design pack. Works in English and Hebrew.

## At a glance

- **What it makes:** a finished comic book from a one-line idea: drawn and lettered pages, a print-ready PDF with bleed and crop marks, a screen PDF, a page-flip web reader and a phone scroll reader.
- **Good for:** a personal comic with yourself (or a friend, with permission) as the hero; a Hebrew comic lettered right to left; a printed gift or kids' book; a branded story to send to phones.
- **Models and tools:** Nano Banana 3 for the art (default), Gemini Helium to find panels and faces for the lettering. Optional: GPT Image 2.5 through the Codex CLI or the gpt2-image skill, Eleven v4 narration through ElevenLabs.
- **What you need:** Node.js 18+, then `npm install` and `node scripts/install-fonts.mjs` in the skill folder, and `GEMINI_API_KEY`. Optional: the Codex CLI on a ChatGPT plan (`npm install -g @openai/codex`, then `codex login`) for the free GPT art route; `OPENAI_API_KEY`; the ElevenLabs CLI (`npm install -g @elevenlabs/cli`) or `ELEVENLABS_API_KEY` for narration. `node scripts/doctor.mjs` lists what is missing.
- **Cost:** about $0.60-1.00 for a 10-page comic on the default route (about $0.05-0.09 a 2K page, under a cent a page for lettering). The Codex route is included in a ChatGPT plan.
- **Time:** seconds per page for the art; a few minutes for a short comic, plus your approval of the character sheet (estimated).
- **Works with:** nano-banano-pro, gpt2-image, ai-voice-audio, storyboard-studio, brand-kit.
- **Install:** Members: copy the install prompt from the skill's page at guyaga.club. Or by hand: `git clone https://github.com/guyaga/10d10s-bonus-comics-maker ~/.claude/skills/comics-maker`

## What you need

| Need | For | Cost |
|---|---|---|
| Node.js 18+ | running the scripts | free |
| `GEMINI_API_KEY` ([get one](https://aistudio.google.com/apikey)) | the art (Nano Banana 3) and the face/panel finder | about $0.05-0.09 a 2K page; under a cent a page for lettering |
| Codex CLI on a ChatGPT plan (optional) | the free `gpt2` art route: `npm install -g @openai/codex`, then `codex login` | included in ChatGPT |
| `OPENAI_API_KEY` + the `gpt2-image` skill (optional) | GPT Image 2.5 art | paid per page |
| `ELEVENLABS_API_KEY` (optional) | narration; CLI: `npm install -g @elevenlabs/cli` | per character |

A 10-page comic on the default route costs roughly $0.60-1.00.

## Install (paste into Claude Code)

```
Install the Comics Maker skill: clone https://github.com/guyaga/10d10s-bonus-comics-maker into
~/.claude/skills/comics-maker (on Windows %USERPROFILE%\.claude\skills\comics-maker). If the folder
already exists, run git pull there instead. Then in that folder run: npm install, then
node scripts/install-fonts.mjs, then node scripts/doctor.mjs. Show me what the doctor says and
help me with any step it lists (like setting GEMINI_API_KEY).
```

Already installed? `git pull` in the skill folder, then `npm install` and
`node scripts/install-fonts.mjs` once more (new Hebrew font). Old configs keep working.

## First requests to try

- "Make me a 4-page comic about a girl who builds a rocket out of a washing machine."
- "Turn me into a comic hero, here is my photo: ... 8 pages, cyberpunk Tel Aviv."
- "Make a 2-page comic in Hebrew about my dog's secret night job, ready to print."
- "Build the scroll reader for my comic so I can send it to phones."

## How it works

```
COMIC_PLAN.md → comic.config.mjs → generate.mjs (sheet → you approve → pages) → assemble.mjs → make-pdf.mjs → build-site.mjs
```

1. **Plan** — Claude asks a few questions and writes `COMIC_PLAN.md`.
2. **Config** — one `comic.config.mjs` describes the whole comic (`reference/comic.config.mjs`
   is a full 12-page example; `reference/config.md` lists every field).
3. **Character sheet** — `generate.mjs` makes the sheet only and stops. You look at it; when you
   say yes (`--approve-sheet`) it draws the pages, using the sheet (and your photo) on every page.
4. **Letter** — `assemble.mjs` finds the panels and faces on each page, then places captions and
   bubbles in a free panel corner. Hebrew is right-aligned with a Hebrew font. SFX get an outline
   and a colour that stands out from the art.
5. **Bind** — `make-pdf.mjs` writes `Title.pdf` (screen) and `Title_PRINT.pdf` (bleed + crop marks).
6. **Read** — `build-site.mjs` writes the page-flip reader and the phone scroll reader.

Run the scripts yourself if you prefer:

```bash
node scripts/generate.mjs "My Comic"                  # character sheet, then stops
node scripts/generate.mjs "My Comic" --approve-sheet  # all pages
node scripts/assemble.mjs "My Comic"
node scripts/make-pdf.mjs "My Comic"
node scripts/build-site.mjs "My Comic"
```

Redo one page: `node scripts/generate.mjs "My Comic" --only=page04`.

## Tips

- **Printing?** Generate at `defaultAspect: "2:3"` so the art fills the page with no crop.
- **Feed a reference photo** for a real person; for an invented hero the approved sheet does the job.
- **Never ask the art model to "leave space for captions"** — it draws empty boxes. The scripts
  already ask for calm upper areas instead.
- Something off? `node scripts/doctor.mjs` says what is missing and what to do next.

MIT licensed. Fonts: Heebo, Comic Neue, Bangers, Luckiest Guy and Space Grotesk under the SIL Open Font License.

---

Made by Guy Aga for **Sparta by Guyaga**, the Hebrew-first AI club at https://guyaga.club. Members get the step-by-step video for this skill, the courses, hourly AI news and the community.
