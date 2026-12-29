// Comics Maker — stage 3: letter the pages.
// Composites each page's overlays (caption / speech / sfx / title / subtitle) plus a
// page-number badge onto the raw art, using sharp + hand-built SVG. Pages with no
// overlays still get copied (with a page number) so the PDF has every page.
//
// Built in:
//   - Hebrew / Arabic text is set right to left (right-aligned with text-anchor="end";
//     no direction="rtl", which pushes text out of the box in librsvg), the caption
//     accent bar moves to the right, and a Hebrew font is used when the theme font has none.
//   - Auto placement finds the panels and faces on each page (Gemini, cached; offline
//     gutter heuristic without a key), keeps every caption inside its own panel and picks
//     the panel corner that covers no face. Speech tails point toward the nearest face.
//   - SFX get a light outer outline and a fill colour that contrasts with the art under them.
//
// Usage: node assemble.mjs [projectDir] [--offline]   (--offline = skip the Gemini layout call)

import sharp from "sharp";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { getLayout } from "./layout.mjs";

const argv = process.argv.slice(2);
const projectDir = path.resolve(argv.filter((a) => !a.startsWith("--"))[0] || process.cwd());
const OFFLINE = argv.includes("--offline");
const configPath = path.join(projectDir, "comic.config.mjs");
if (!fs.existsSync(configPath)) {
  console.error(`ERROR: no comic.config.mjs found in ${projectDir}`);
  process.exit(1);
}
const config = (await import(pathToFileURL(configPath).href)).default;
const BASE = config.base ? path.resolve(config.base) : projectDir;
const OUT = path.join(BASE, "Assembled");
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
const LAYOUT_CACHE = path.join(BASE, "Pages", ".layout-cache.json");
const VISION_MODEL = config.visionModel || "gemini-helium";

// Lettering theme. Defaults = classic comic (white box, Comic Neue, Bangers, shadow).
// Override via config.lettering for an on-brand look, e.g.:
//   lettering: { font:"Space Grotesk", boxFill:"#F5F3EE", border:"#111111",
//                textColor:"#111111", accent:"#E63B2E", shadow:false, radius:4, rtlFont:"Heebo" }
const THEME = {
  body: config.lettering?.font || config.fonts?.body || "Comic Neue",
  display: config.lettering?.display || config.fonts?.display || "Bangers",
  rtlFont: config.lettering?.rtlFont || "Heebo",
  boxFill: config.lettering?.boxFill || "#ffffff",
  textColor: config.lettering?.textColor || "#111111",
  border: config.lettering?.border || "#000000",
  borderW: config.lettering?.borderW ?? 3.5,
  accent: config.lettering?.accent || null, // optional accent bar on captions
  shadow: config.lettering?.shadow ?? true,
  radius: config.lettering?.radius ?? 3,
};

// ---------- right-to-left + fonts ----------
const isRtl = (t) => /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(String(t));
// Fonts known to carry Hebrew glyphs. Anything else (Bangers, Comic Neue, Space Grotesk...)
// falls back to THEME.rtlFont (Heebo is bundled) when the text is Hebrew or Arabic.
const HEBREW_FONTS = /heebo|rubik|assistant|secular one|varela round|alef|frank ruhl|suez one|karantina|noto (sans|serif|rashi) hebrew|ibm plex sans hebrew|arimo|tinos|cousine|arial|david|miriam|narkisim|open sans|amatic|bellefair|fredoka|m plus|playpen sans hebrew|bona nova|noto sans arabic|cairo|tajawal|almarai|amiri/i;
const fontFor = (font, text) => (isRtl(text) && !HEBREW_FONTS.test(font) ? THEME.rtlFont : font);

// ---------- SVG helpers ----------
function esc(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapText(text, maxChars) {
  const words = String(text).split(" ");
  const lines = [];
  let line = "";
  for (const word of words) {
    if (line.length + word.length + 1 > maxChars) {
      lines.push(line.trim());
      line = word + " ";
    } else {
      line += word + " ";
    }
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

// caption side padding (accounts for the optional accent bar, which sits on the
// reading-start side: left for LTR, right for RTL)
const captionBarW = (fontSize) => (THEME.accent ? Math.round(fontSize * 0.3) : 0);
const captionPadL = (fontSize) => 24 + (THEME.accent ? captionBarW(fontSize) + 12 : 0);

// one line of box text, left-aligned (LTR) or right-aligned at the right padding (RTL)
function textLine(l, i, { rtl, boxW, padStart, padY, fontSize, lineHeight, font }) {
  const x = rtl ? boxW - padStart : padStart;
  const anchor = rtl ? ` text-anchor="end"` : "";
  return `<text x="${x}" y="${padY + fontSize + i * lineHeight}"${anchor} font-family="${font}" font-weight="700" font-size="${fontSize}" fill="${THEME.textColor}">${esc(l)}</text>`;
}

// Narrator caption box. Themeable: fill, border, optional accent bar, drop
// shadow on/off, corner radius. Default = classic white comic box.
function captionSvg(text, width, fontSize = 32, maxCharsPerLine = 34) {
  const rtl = isRtl(text);
  const font = fontFor(THEME.body, text);
  const lines = wrapText(text, maxCharsPerLine);
  const lineHeight = fontSize * 1.26;
  const padY = 20, padStart = captionPadL(fontSize);
  const boxW = width;
  const boxH = lines.length * lineHeight + padY * 2;
  const shadow = THEME.shadow ? Math.round(fontSize * 0.18) : 0;
  const r = THEME.radius;
  const textLines = lines.map((l, i) => textLine(l, i, { rtl, boxW, padStart, padY, fontSize, lineHeight, font })).join("\n    ");
  const shadowRect = THEME.shadow ? `<rect x="${shadow}" y="${shadow}" width="${boxW}" height="${boxH}" rx="${r}" fill="rgba(0,0,0,0.5)"/>` : "";
  const barX = rtl ? boxW - 1.75 - captionBarW(fontSize) : 1.75;
  const bar = THEME.accent ? `<rect x="${barX}" y="1.75" width="${captionBarW(fontSize)}" height="${boxH - 3.5}" fill="${THEME.accent}"/>` : "";
  const keyline = !THEME.accent ? `<rect x="7" y="7" width="${boxW - 14}" height="${boxH - 14}" rx="2" fill="none" stroke="${THEME.border}" stroke-width="1.2" opacity="0.5"/>` : "";
  return {
    svg: Buffer.from(`<svg width="${boxW + shadow}" height="${boxH + shadow}" xmlns="http://www.w3.org/2000/svg">
  ${shadowRect}
  <rect x="1.75" y="1.75" width="${boxW - 3.5}" height="${boxH - 3.5}" rx="${r}" fill="${THEME.boxFill}" stroke="${THEME.border}" stroke-width="${THEME.borderW}"/>
  ${bar}
  ${keyline}
  ${textLines}
</svg>`),
    height: boxH + shadow,
    width: boxW + shadow,
  };
}

// Speech bubble: one rounded-rect-with-tail path so the tail merges seamlessly
// into the outline. Comic-font black text, right-aligned for RTL.
function speechSvg(text, width, fontSize = 32, maxCharsPerLine = 30, tailSide = "left") {
  const rtl = isRtl(text);
  const font = fontFor(THEME.body, text);
  const lines = wrapText(text, maxCharsPerLine);
  const lineHeight = fontSize * 1.26;
  const padX = 28, padY = 22;
  const W = width;
  const bubbleH = lines.length * lineHeight + padY * 2;
  const r = 24;   // corner radius
  const td = 30;  // tail depth
  const tw = 32;  // tail base width
  const baseX = tailSide === "left" ? W * 0.26 : W * 0.62;
  const tipX = tailSide === "left" ? baseX - 24 : baseX + tw + 24;
  const totalH = bubbleH + td;
  const d = [
    `M ${r} 1.75`, `H ${(W - r).toFixed(1)}`,
    `A ${r} ${r} 0 0 1 ${(W - 1.75).toFixed(1)} ${r}`, `V ${(bubbleH - r).toFixed(1)}`,
    `A ${r} ${r} 0 0 1 ${(W - r).toFixed(1)} ${(bubbleH - 1.75).toFixed(1)}`,
    `H ${(baseX + tw).toFixed(1)}`, `L ${tipX.toFixed(1)} ${(bubbleH + td).toFixed(1)}`, `L ${baseX.toFixed(1)} ${(bubbleH - 1.75).toFixed(1)}`,
    `H ${r}`, `A ${r} ${r} 0 0 1 1.75 ${(bubbleH - r).toFixed(1)}`, `V ${r}`,
    `A ${r} ${r} 0 0 1 ${r} 1.75`, `Z`,
  ].join(" ");
  const textLines = lines.map((l, i) => textLine(l, i, { rtl, boxW: W, padStart: padX, padY, fontSize, lineHeight, font })).join("\n    ");
  return {
    svg: Buffer.from(`<svg width="${W + 4}" height="${totalH + 4}" xmlns="http://www.w3.org/2000/svg">
  <path d="${d}" fill="${THEME.boxFill}" stroke="${THEME.border}" stroke-width="${THEME.borderW}" stroke-linejoin="round"/>
  ${textLines}
</svg>`),
    height: totalH + 4,
    width: W + 4,
  };
}

// Big display text (SFX / title) with a light outer outline and a dark inner outline,
// so it reads on any art. Three stacked <text> layers (librsvg has no paint-order).
function outlinedText(text, width, fontSize, fill, { dark = "#111111", light = "#FFF8E7", weight = "700", spacing = 2, lightW = fontSize * 0.2, darkW = fontSize * 0.09 } = {}) {
  const font = fontFor(FONT_DISPLAY, text);
  const family = font === FONT_DISPLAY ? `${font}, Impact, sans-serif` : font;
  const height = Math.round(fontSize * 1.6);
  const y = Math.round(fontSize * 1.18);
  const ls = isRtl(text) ? 0 : spacing; // letter-spacing breaks joined scripts
  const base = `x="${width / 2}" y="${y}" font-family="${family}" font-weight="${isRtl(text) ? "900" : weight}" font-size="${fontSize}" text-anchor="middle" letter-spacing="${ls}" stroke-linejoin="round"`;
  return {
    svg: Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  ${lightW > 0 ? `<text ${base} fill="${light}" stroke="${light}" stroke-width="${(+lightW).toFixed(1)}">${esc(text)}</text>` : ""}
  <text ${base} fill="${dark}" stroke="${dark}" stroke-width="${(+darkW).toFixed(1)}">${esc(text)}</text>
  <text ${base} fill="${fill}">${esc(text)}</text>
</svg>`),
    height,
    width,
  };
}

const sfxSvg = (text, width, fontSize = 52, fill = "#ff2a3a") => outlinedText(text, width, fontSize, fill);
const titleSvg = (text, width, fontSize = 60, color = "#bf5fff") => outlinedText(text, width, fontSize, color, { lightW: 0, darkW: 3, spacing: 3 });

function subtitleSvg(text, width, fontSize = 30, color = "white") {
  const height = fontSize * 1.6;
  const font = fontFor(FONT_BODY, text);
  return {
    svg: Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <text x="${width / 2}" y="${fontSize * 1.15}" font-family="${font}" font-weight="700" font-size="${fontSize}" fill="${color}" text-anchor="middle">${esc(text)}</text>
</svg>`),
    height,
    width,
  };
}

function pageNumSvg(num) {
  const w = 44, h = 36;
  return {
    svg: Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
  <rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="4" fill="rgba(0,0,0,0.6)" stroke="rgba(255,255,255,0.35)" stroke-width="1"/>
  <text x="${w / 2}" y="${h / 2 + 6}" font-family="Arial, sans-serif" font-size="17" fill="rgba(255,255,255,0.8)" text-anchor="middle">${num}</text>
</svg>`),
    height: h,
    width: w,
  };
}
const FONT_BODY = THEME.body, FONT_DISPLAY = THEME.display;

// ---------- auto sizing ----------
// Average glyph advance as a fraction of font size. Deliberately generous so boxes
// never clip the text (a touch of extra padding is fine; clipping is not).
const emFactor = (font) => (font === FONT_DISPLAY || /bangers/i.test(font) ? 0.52 : 0.62);

// font size proportional to image width, clamped
function autoFont(type, w) {
  const frac = { caption: 0.028, speech: 0.030, sfx: 0.060, title: 0.072, subtitle: 0.026 }[type] || 0.028;
  const cap = { title: 110, sfx: 90 }[type] || 62;
  return Math.max(20, Math.min(Math.round(w * frac), cap));
}

// wrap to a target width and return a box width that hugs the text (no half-empty boxes)
function fitBox(text, type, fontSize, w, maxFrac) {
  const font = type === "sfx" || type === "title" ? THEME.display : THEME.body;
  const em = emFactor(font);
  const padL = type === "caption" ? captionPadL(fontSize) : 30;
  const padR = 30;
  const safety = Math.round(fontSize * 0.4); // extra room so glyphs never clip
  const maxTextPx = (maxFrac || 0.55) * w - padL - padR;
  const wrapChars = Math.max(6, Math.floor(maxTextPx / (fontSize * em)));
  const lines = wrapText(text, wrapChars);
  const longest = Math.max(...lines.map((l) => l.length));
  const textPx = Math.ceil(longest * fontSize * em);
  const boxW = Math.min(Math.round(w * 0.95), textPx + padL + padR + safety);
  return { boxW, wrapChars };
}

// ---------- content-aware placement ----------
async function pixelGrid(src, GW, GH) {
  const { data } = await sharp(src).removeAlpha().resize(GW, GH, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  return { data, GW, GH };
}
function regionStats(G, w, h, left, top, bw, bh) {
  const gx0 = Math.max(0, Math.floor((left / w) * G.GW)), gy0 = Math.max(0, Math.floor((top / h) * G.GH));
  const gx1 = Math.min(G.GW - 1, Math.ceil(((left + bw) / w) * G.GW)), gy1 = Math.min(G.GH - 1, Math.ceil(((top + bh) / h) * G.GH));
  let sum = 0, sum2 = 0, n = 0, R = 0, Gr = 0, B = 0;
  for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
    const i = (gy * G.GW + gx) * 3, r = G.data[i], g = G.data[i + 1], b = G.data[i + 2];
    const v = 0.299 * r + 0.587 * g + 0.114 * b;
    sum += v; sum2 += v * v; n++; R += r; Gr += g; B += b;
  }
  if (!n) return { mean: 255, std: 255, rgb: [255, 255, 255] };
  const mean = sum / n;
  return { mean, std: Math.sqrt(Math.max(0, sum2 / n - mean * mean)), rgb: [R / n, Gr / n, B / n] };
}
const overlaps = (a, b, pad) => !(a.left + a.bw + pad <= b.left || b.left + b.bw + pad <= a.left || a.top + a.bh + pad <= b.top || b.top + b.bh + pad <= a.top);
const interArea = (a, b) => Math.max(0, Math.min(a.left + a.bw, b.left + b.bw) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.top + a.bh, b.top + b.bh) - Math.max(a.top, b.top));

// score one spot: busy art and faces cost, overlaps with other lettering are forbidden
function scoreAt(ctx, left, top, bw, bh) {
  const { G, w, h, faces, placed, knownFaces } = ctx;
  const { mean, std } = regionStats(G, w, h, left, top, bw, bh);
  let score = std * 1.0 + mean * 0.25;
  const box = { left, top, bw, bh };
  for (const p of placed) if (overlaps(box, p, Math.round(h * 0.012))) score += 1e6;
  for (const f of faces) score += 1e5 * (interArea(box, f) / (bw * bh));
  // never straddle a gutter: the box must sit inside one panel
  if (ctx.panels.length && !ctx.panels.some((p) => left >= p.x0 * w - 4 && top >= p.y0 * h - 4 && left + bw <= p.x1 * w + 4 && top + bh <= p.y1 * h + 4)) score += 1e4;
  if (!knownFaces) { const cy = (top + bh / 2) / h; if (cy > 0.34 && cy < 0.66) score += 45; } // no face data: keep off the centre
  return score;
}

// Try the panel's corners first (classic caption spots), then scan the whole panel.
function autoPlace(ctx, rect, bw, bh, { preferStart = "left" } = {}) {
  const { w, h } = ctx;
  const mx = Math.round(w * 0.025), my = Math.round(h * 0.015);
  const L = Math.round(rect.x0 * w) + mx, T = Math.round(rect.y0 * h) + my;
  const Rr = Math.round(rect.x1 * w) - mx - bw, Bb = Math.round(rect.y1 * h) - my - bh;
  const xMax = Math.max(L, Rr), yMax = Math.max(T, Bb);
  const cx = Math.round((L + xMax) / 2);
  const corners = [
    { left: preferStart === "left" ? L : xMax, top: T, bonus: -12 },   // reading-start top corner
    { left: preferStart === "left" ? xMax : L, top: T, bonus: -6 },
    { left: cx, top: T, bonus: -4 },
    { left: preferStart === "left" ? L : xMax, top: yMax, bonus: 0 },
    { left: preferStart === "left" ? xMax : L, top: yMax, bonus: 0 },
    { left: cx, top: yMax, bonus: 2 },
  ];
  let best = null, bestScore = Infinity;
  for (const c of corners) {
    const s = scoreAt(ctx, c.left, c.top, bw, bh) + c.bonus;
    if (s < bestScore) { bestScore = s; best = { left: c.left, top: c.top }; }
  }
  if (bestScore < 1e4) return best; // a corner with no face and no overlap
  const stepX = Math.max(8, Math.round(w * 0.02)), stepY = Math.max(8, Math.round(h * 0.015));
  for (let top = T; top <= yMax; top += stepY) for (let left = L; left <= xMax; left += stepX) {
    const s = scoreAt(ctx, left, top, bw, bh);
    if (s < bestScore) { bestScore = s; best = { left, top }; }
  }
  return best;
}

// Which panel an overlay belongs to: explicit `panel` (1-based, reading order), else the
// panel that best covers its `band`, else the whole page (or the band across the page).
function panelRect(ov, panels, idx) {
  if (ov.panel && panels[ov.panel - 1]) return panels[ov.panel - 1];
  if (ov.band && panels.length) {
    const [b0, b1] = ov.band;
    let best = null, bestOv = 0;
    for (const p of panels) {
      const o = Math.max(0, Math.min(b1, p.y1) - Math.max(b0, p.y0)) / Math.max(1e-6, Math.min(b1 - b0, p.y1 - p.y0));
      if (o > bestOv + 1e-6) { bestOv = o; best = p; }
    }
    if (best && bestOv > 0.3) return { x0: best.x0, x1: best.x1, y0: Math.max(best.y0, Math.min(b0, best.y1 - 0.05)), y1: Math.min(best.y1, Math.max(b1, best.y0 + 0.05)) };
  }
  if (ov.band) return { x0: 0, x1: 1, y0: ov.band[0], y1: ov.band[1] };
  if (panels.length > 1 && idx != null && panels[idx]) return panels[idx];
  return { x0: 0, x1: 1, y0: 0, y1: 1 };
}

// SFX fill that contrasts with the art under it (red on red art -> yellow; etc.)
function sfxFill(rgb, requested) {
  if (requested) return requested;
  const [r, g, b] = rgb;
  const reddish = r > 110 && r > g * 1.45 && r > b * 1.45;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  if (reddish) return "#FFD23F";       // warm yellow pops on red
  if (lum > 200) return "#E8202F";      // red on pale art
  return "#ff2a3a";
}

// ---------- assemble one page ----------
async function assemblePage(page, num) {
  const src = path.join(BASE, "Pages", page.folder || page.id, page.file);
  const dst = path.join(OUT, `page_${String(num).padStart(2, "0")}.png`);
  if (!fs.existsSync(src)) {
    console.log(`  SKIP: ${src} not found`);
    return;
  }
  console.log(`  Assembling page ${num} (${page.id})...`);

  const img = sharp(src);
  const meta = await img.metadata();
  const w = meta.width, h = meta.height;
  const composites = [];
  const placed = []; // {left,top,bw,bh} of overlays already positioned this page
  const G = await pixelGrid(src, 80, 120);

  const needsLayout = (page.overlays || []).some((o) => o.at === "auto");
  const layout = needsLayout
    ? await getLayout(src, { cacheFile: LAYOUT_CACHE, model: VISION_MODEL, offline: OFFLINE || config.layout === "offline" })
    : { panels: [], faces: [], source: "none" };
  const fpad = 0.02;
  const faces = layout.faces.map((f) => ({
    left: (f.x0 - fpad) * w, top: (f.y0 - fpad) * h, bw: (f.x1 - f.x0 + 2 * fpad) * w, bh: (f.y1 - f.y0 + 2 * fpad) * h,
  }));
  if (needsLayout) console.log(`    layout (${layout.source}): ${layout.panels.length} panel(s), ${layout.faces.length} face(s)`);
  const ctx = { G, w, h, faces, placed, panels: layout.panels, knownFaces: layout.source.startsWith("gemini") };
  // overlays with no band/panel go one per panel when the counts match; otherwise anywhere (still inside one panel)
  const free = (page.overlays || []).filter((o) => o.at === "auto" && !o.band && !o.panel);
  const oneEach = free.length > 1 && free.length === layout.panels.length;

  // build an overlay's SVG at a given tail side (size auto unless overridden)
  const build = (ov, fontSize, tailSide, fill) => {
    if (ov.type === "caption") { const { boxW, wrapChars } = fitBox(ov.text, "caption", fontSize, w, ov.maxWidth); return captionSvg(ov.text, ov.width || boxW, fontSize, ov.wrap || wrapChars); }
    if (ov.type === "speech") { const { boxW, wrapChars } = fitBox(ov.text, "speech", fontSize, w, ov.maxWidth); return speechSvg(ov.text, ov.width || boxW, fontSize, ov.wrap || wrapChars, tailSide); }
    if (ov.type === "sfx") return sfxSvg(ov.text, ov.width || Math.round(w * 0.8), fontSize, fill);
    if (ov.type === "title") return titleSvg(ov.text, ov.width || Math.round(w * 0.92), fontSize, ov.color || "#bf5fff");
    if (ov.type === "subtitle") return subtitleSvg(ov.text, ov.width || Math.round(w * 0.92), fontSize, ov.color || "white");
    return null;
  };

  let autoIdx = 0;
  for (const ov of page.overlays || []) {
    const fontSize = ov.fontSize || autoFont(ov.type, w);
    let side = ov.tail || "left";
    let svgObj = build(ov, fontSize, side, ov.color);
    if (!svgObj) continue;

    let left, top;
    const auto = ov.at === "auto" && (ov.type === "caption" || ov.type === "speech");
    if (auto) {
      const isFree = !ov.band && !ov.panel;
      const rect = panelRect(ov, layout.panels, isFree && oneEach ? autoIdx : null);
      if (isFree) autoIdx++;
      const preferStart = isRtl(ov.text) ? "right" : "left";
      let pos = autoPlace(ctx, rect, svgObj.width, svgObj.height, { preferStart });
      if (ov.type === "speech" && !ov.tail) {
        // tail toward the nearest face in this panel (or inward when no faces are known)
        const bcx = pos.left + svgObj.width / 2, bcy = pos.top + svgObj.height / 2;
        const inPanel = faces.filter((f) => { const fx = (f.left + f.bw / 2) / w, fy = (f.top + f.bh / 2) / h; return fx >= rect.x0 && fx <= rect.x1 && fy >= rect.y0 && fy <= rect.y1; });
        let want;
        if (inPanel.length) {
          const near = inPanel.reduce((a, f) => (Math.hypot(f.left + f.bw / 2 - bcx, f.top + f.bh / 2 - bcy) < Math.hypot(a.left + a.bw / 2 - bcx, a.top + a.bh / 2 - bcy) ? f : a));
          want = near.left + near.bw / 2 < bcx ? "left" : "right";
        } else want = bcx / w < 0.5 ? "right" : "left";
        if (want !== side) { side = want; svgObj = build(ov, fontSize, side); pos = autoPlace(ctx, rect, svgObj.width, svgObj.height, { preferStart }); }
      }
      left = pos.left; top = pos.top;
    } else {
      left = ov.x != null ? Math.round(ov.x * w) : Math.round((w - svgObj.width) / 2);
      top = ov.y != null ? Math.round(ov.y * h) : Math.round(h * 0.05);
      if (ov.type === "sfx" && !ov.color) {
        // re-colour against the art that will sit under the letters
        const { rgb } = regionStats(G, w, h, left + svgObj.width * 0.25, top, svgObj.width * 0.5, svgObj.height);
        const fill = sfxFill(rgb);
        svgObj = build(ov, fontSize, side, fill);
      }
    }
    left = Math.round(Math.max(0, Math.min(left, w - svgObj.width)));
    top = Math.round(Math.max(0, Math.min(top, h - svgObj.height)));
    composites.push({ input: svgObj.svg, top, left });
    placed.push({ left, top, bw: svgObj.width, bh: svgObj.height });
  }

  const pn = pageNumSvg(num);
  composites.push({ input: pn.svg, top: h - pn.height - 16, left: w - pn.width - 16 });

  await img.composite(composites).png({ quality: 95 }).toFile(dst);
  console.log(`  SAVED: ${dst} (${(fs.statSync(dst).size / 1024).toFixed(0)} KB)`);
}

// ---------- run ----------
console.log("========================================");
console.log(`  COMICS MAKER — assembly: ${config.title || "(untitled)"}`);
console.log("========================================\n");

let i = 0;
for (const page of config.pages || []) {
  i++;
  await assemblePage(page, page.num || i);
}

console.log("\n========================================");
const files = fs.readdirSync(OUT).filter((f) => f.endsWith(".png")).sort();
console.log(`  ASSEMBLY COMPLETE — ${files.length} page(s) in ${OUT}`);
console.log("========================================");
