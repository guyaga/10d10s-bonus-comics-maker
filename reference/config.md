# `comic.config.mjs` reference

`export default { ... }` with:

| Field | Required | Notes |
|---|---|---|
| `title` | yes | Used for the PDF and reader file names. |
| `base` | no | Project dir. Defaults to the dir passed on the command line. |
| `refPhotos` | for a real hero | Image paths (relative to `base` or absolute). Attached to every page unless `useRef: false`. |
| `backend` | no | `"gemini"` (default) or `"gpt2"`. |
| `defaultAspect` | no | Default `"3:4"`. Use `"2:3"` when the comic will be printed. |
| `imageSize` | no | Default `"2K"`. |
| `model` | no | Default `"gemini-nano-banana-3"`. |
| `visionModel` | no | Model that finds panels and faces for lettering. Default `"gemini-helium"`. |
| `layout` | no | `"offline"` = never call Gemini for panels/faces (gutter heuristic only). |
| `cleanArt` | no | `false` turns off the automatic "no drawn boxes, calm upper areas" rule for every page. |
| `characterSheet` | recommended | `{ file, prompt, aspect, useRef, asRef }` → `Character_Sheets/`. Made first and approved before any page. `asRef: false` stops attaching it to pages. |
| `lettering` | no | Theme: `font`, `display`, `rtlFont`, `boxFill`, `textColor`, `border`, `borderW`, `accent`, `shadow`, `radius`. |
| `print` | no | `{ size: "us-comic" \| "manga-b6" \| "digest" \| "a5" \| "a4", bleedMm: 3, fit: "auto" \| "cover" \| "contain", bg }`. |
| `pageSize` | no | Old way to set the print trim: `{ widthIn, heightIn }`. `print.size` wins. |
| `pdfName` | no | Screen PDF file name. The print PDF adds `_PRINT`. |
| `site` | no | Readers: `{ ctaUrl, ctaText, when, voice, ttsModel, rtl }`. |
| `narration` | no | One line per page for the Read button (`""` skips a page). |
| `pages` | yes | Array in reading order. |

## Page

`{ id, folder, file, aspect, useRef, useSheet, backend, cleanArt, prompt, num, overlays }`
- `id` — short id (`"page04"`), used by `--only`.
- `folder` — subfolder under `Pages/` (defaults to `id`). `file` — output PNG name.
- `prompt` — compose `stylePrefix` + panel description + `charDesc`.
- `useRef: false` — no reference photo and no sheet (pages with no hero).
- `useSheet: false` — keep the photo but not the character sheet.
- `num` — page number (defaults to the array position).

## Overlay

`{ type, text, at, panel, band, maxWidth, x, y, width, fontSize, wrap, tail, color }`
- `type` — `"caption"` (narrator box), `"speech"` (bubble with tail), `"sfx"`, `"title"`, `"subtitle"`.
- `at: "auto"` — automatic placement (captions and speech): inside one panel, in a corner that
  covers no face.
- `panel` — which panel (1-based, reading order) the box belongs to.
- `band: [yTop, yBottom]` — vertical zone (fractions); the panel that covers it is used.
- `maxWidth` — box width cap as a fraction of the page (default 0.5); the box hugs its text.
- `x`, `y` — manual top-left as fractions (0-1); `x: null` centres. Overrides `at`.
- `width` / `fontSize` / `wrap` — manual size overrides.
- `tail` — `"left"` / `"right"` for speech (auto: toward the nearest face).
- `color` — fill for sfx/title/subtitle (sfx default: picked against the art underneath).

Hebrew or Arabic text in any overlay is detected and set right to left automatically.
