---
name: comics-maker
description: Make a complete multi-page comic book, graphic novel, manga chapter or comic strip from a one-line idea - story plan, character sheet approved first, art with Nano Banana 3 (or GPT Image 2.5) that keeps the hero consistent from a reference photo or the sheet, lettering with captions, speech bubbles and SFX (Hebrew and Arabic set right to left, placed so they never cover a face), a print-ready PDF with 3 mm bleed and crop marks plus a screen PDF, a page-flip web reader and a vertical scroll reader for phones, and optional read-aloud narration. Use when the user wants to make a comic, comic book, graphic novel, manga, webtoon, comic strip, "turn me into a comic hero", a comic issue or chapter, or a sequential-art story in English or Hebrew.
allowed-tools: Read, Write, Edit, Bash, Glob, AskUserQuestion
---

# Comics Maker — idea → printed comic book

Build a full comic in five stages: **plan → character sheet (approved) → art → letter → bind**.
The whole comic is one data file (`comic.config.mjs`) that small Node scripts operate on.
The hero stays recognizable because a **reference photo and the approved character sheet are
fed into every page**.

```
COMIC_PLAN.md → comic.config.mjs → generate.mjs (sheet → approve → pages) → assemble.mjs → make-pdf.mjs → build-site.mjs
```

All scripts live in this skill folder: `~/.claude/skills/comics-maker/scripts/`.

## One-time setup

```bash
cd ~/.claude/skills/comics-maker      # Windows: %USERPROFILE%\.claude\skills\comics-maker
npm install
node scripts/install-fonts.mjs        # comic fonts + Heebo for Hebrew
node scripts/doctor.mjs               # checks everything and prints the next step
```

Run `doctor.mjs` first whenever something fails. It checks Node, packages, fonts, the Gemini
key (free check, no image made), the Codex login, the OpenAI key and ElevenLabs.

Keys and logins:
- **Gemini** (default art + face finder): `GEMINI_API_KEY` from https://aistudio.google.com/apikey.
  Nano Banana 3 has no CLI login route; the API key is the way. About $0.05-0.09 a 2K page.
- **gpt2 backend** (optional, sharper line work): the Codex CLI on a ChatGPT plan is the free
  route (`npm install -g @openai/codex`, then `codex login` in the browser); or `OPENAI_API_KEY`
  plus the `gpt2-image` skill for GPT Image 2.5.
- **Narration** (optional): `ELEVENLABS_API_KEY` (the old name `ELEVEN_API_KEY` still works);
  recommended CLI: `npm install -g @elevenlabs/cli`.

## Backends

Set `backend: "gemini" | "gpt2"` in the config (or per page).

| Backend | Engine | Notes |
|---|---|---|
| `gemini` (default) | Nano Banana 3 via `@google/genai` | Fast (seconds a page). Needs `GEMINI_API_KEY`. |
| `gpt2` | GPT Image 2.5 Sunburst through the `gpt2-image` skill | Sharper line work and in-art text. Paid by the page: say the total before a full issue. Free alternative: `gpt2: { mode: "codex" }` on a ChatGPT login (about 1 min a page). |

`gpt2` options: `{ mode: "api" | "codex", quality, size, imageModel, model, codexJs }`.
`model` is the Codex agent model for codex mode, default `"gpt-6.3-astra"`.

## Workflow

### 1. Interview the user (briefly), then plan
Ask only what you can't default (use `AskUserQuestion`):
- **Concept & genre**, **the hero** (a reference photo if it's a real person, saved to
  `<project>/Assets/`; or an invented character), **length** (default 8-12 pages for an issue),
  **language** (Hebrew lettering is fully supported), **art style & palette**.
- Ask whether it will be **printed**. If yes, set `defaultAspect: "2:3"` so the art fills the
  print page with no crop.

Write **`<project>/COMIC_PLAN.md`** (concept, character sheet, style lock, page-by-page panels,
captions and dialogue). See `reference/COMIC_PLAN.md`.

### 2. Author `comic.config.mjs`
Define `stylePrefix` and `charDesc` once and reuse them in every prompt. See
`reference/comic.config.mjs` for a full worked example and `reference/config.md` for every field.

Prompt rules (the scripts enforce the last one automatically):
1. Reuse `stylePrefix` verbatim on every page; reuse `charDesc` on every hero panel.
2. Describe panels by position: "THREE panels stacked vertically", "PANEL 1 (top): ...".
3. Let the model draw only big in-world lettering (a title logo, a shop sign, an SFX that is
   part of the art). Captions and bubbles are added in stage 4.
4. **Never write "leave space for captions"** or "add an empty caption box": the model then
   draws empty boxes and frames. `generate.mjs` appends a rule to every page asking for calm,
   uncluttered upper areas and forbidding drawn boxes, frames, blank labels and empty bubbles
   (turn off per page with `cleanArt: false`).

### 3. Character sheet first, approved before any page
```bash
node ~/.claude/skills/comics-maker/scripts/generate.mjs "<project-dir>"
```
The first run makes **only** the character sheet (`Character_Sheets/`) and stops. **Show the
sheet to the user** (Read the image) and ask for a yes. Then:
- approve and draw all pages: `generate.mjs "<project-dir>" --approve-sheet`
- or change `characterSheet.prompt` and redo it: `generate.mjs "<project-dir>" --only=character-sheet`

Once approved, the sheet is attached to every page as an extra reference (turn off with
`characterSheet.asRef: false`). Redo single pages any time with `--only=page03,page07`.
Look at every page before lettering it.

### 4. Letter the pages
```bash
node ~/.claude/skills/comics-maker/scripts/assemble.mjs "<project-dir>"
```
Writes `Assembled/page_NN.png`. What it does on its own:
- **Finds panels and faces** on each page with one Gemini call per page (cached in
  `Pages/.layout-cache.json`, under a cent a page). With no key, or `--offline`, it finds panels
  from the gutters and keeps boxes off the page centre.
- **Places each caption and bubble inside its own panel**, in the panel corner that covers no
  face (reading-start top corner first). A box is never placed across a gutter.
  Point an overlay at a panel with `panel: 2` (1-based, reading order) or `band: [y0, y1]`.
  With no hint and one overlay per panel, overlays go to panels in order.
- **Speech tails** point toward the nearest face in the panel.
- **Hebrew and Arabic** are right-aligned (`text-anchor="end"` at the right padding; never
  `direction="rtl"`, which pushes text out of the box in librsvg), the caption accent bar moves
  to the right, and Heebo is used when the theme font has no Hebrew (`lettering.rtlFont` to change).
- **SFX** get a light outer outline plus a dark inner one, and the fill colour is picked against
  the art under them (yellow on red fire, red on pale art). Set `color` to force one.

Always look at the assembled pages. If a box still covers something, give it `panel`, `band`
or manual `x`/`y` and re-run (the layout cache makes re-runs free).

### 5. Bind the PDFs
```bash
node ~/.claude/skills/comics-maker/scripts/make-pdf.mjs "<project-dir>"
```
- `<Title>.pdf` — screen PDF, pages sized to the art, light enough to send.
- `<Title>_PRINT.pdf` — print PDF: standard trim (default US comic 168 × 260 mm), **3 mm bleed**,
  **crop marks**, TrimBox/BleedBox set. Other sizes: `print: { size: "manga-b6" | "digest" | "a5" | "a4" }`.
  If the art is not about 2:3, it prints the art inside the trim on the background colour and
  says so; generate at `"2:3"` for a full-bleed print.

### 6. Web readers
```bash
node ~/.claude/skills/comics-maker/scripts/build-site.mjs "<project-dir>"
```
Two self-contained HTML files (images embedded, host anywhere):
- `<slug>.html` — **page-flip book** (StPageFlip, bundled): two-page spreads, drag a corner,
  arrows, swipe, dots, progress bar, end-of-comic CTA card (`site: { ctaUrl, ctaText, when }`).
- `<slug>-scroll.html` — **vertical scroll reader** (webtoon style) for phones: full-width pages,
  sticky header that hides while reading, page counter, progress bar, end card. Right-to-left
  when the lettering is Hebrew or Arabic (`site.rtl` to force).

Check the scroll reader at phone width (390 px) before sharing.

### Optional: read-aloud narration
Only when the user asks. Add `narration: ["...", ...]` (one line per page, `""` skips a page;
Eleven v4 audio tags like `[whispers]` work) and optionally `site: { voice: "<voice id>" }`, then:
```bash
node ~/.claude/skills/comics-maker/scripts/gen-narration.mjs "<project-dir>"
```
Uses the ElevenLabs CLI when installed, else the API; model `eleven_v4` (the only one that
speaks Hebrew), v4 Turbo as fallback. Re-run `build-site.mjs`: a **Read** button appears.

## Faces that look pasted on (gpt2)
`gpt2` edit mode can keep a photographic face on drawn art. The prompt wrapper already asks
for a full redraw. Best fix: make a **comic-style reference** once (upper-body portrait, "bold
inked outlines, flat cel shading, NOT a photo"), approve it, and use it as `refPhotos`.

## Lettering theme
```js
lettering: {
  font: "Comic Neue",      // captions + dialogue (display font for SFX/titles: display)
  display: "Bangers",
  rtlFont: "Heebo",        // used for Hebrew/Arabic when the font above has no such glyphs
  boxFill: "#FFFFFF", textColor: "#111111",
  border: "#000000", borderW: 3.5,
  accent: "#E63B2E",       // optional accent bar on captions (left, or right for RTL)
  shadow: true, radius: 3,
}
```
Bundled fonts: Comic Neue, Bangers, Luckiest Guy, Space Grotesk, Heebo (Hebrew). Fonts with
Hebrew built in (Heebo, Rubik, Assistant, Secular One...) are used as they are.

## Notes
- Overlay fields (`type`, `text`, `at`, `panel`, `band`, `maxWidth`, `x`, `y`, `fontSize`,
  `tail`, `color`) and all config fields: `reference/config.md`.
- If a page returns no image (safety filter or a hiccup), re-run it with `--only`.
- Never commit `.env` or keys. The scripts read keys from the environment only.

Part of Sparta by Guyaga (https://guyaga.club). If you copy or adapt this skill, keep this credit.
