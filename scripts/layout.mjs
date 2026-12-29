// Comics Maker — page layout finder (faces + panels), used by assemble.mjs.
//
// For each raw page it finds:
//   - panels: the drawn panels, in reading order
//   - faces:  every face (and head) on the page
// so captions and bubbles land inside the right panel and never cover a face.
//
// Two ways, picked automatically:
//   1. Gemini vision (needs GEMINI_API_KEY): one cheap call per page, cached in
//      Pages/.layout-cache.json (keyed by the image's content hash), so re-lettering is free.
//   2. Offline heuristic (no key, or the call failed): panels from the blank gutters
//      between them; faces unknown (assemble.mjs then keeps boxes off the page centre).
//
// All boxes are fractions of the page: { x0, y0, x1, y1 } in 0..1.

import sharp from "sharp";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const PROMPT = `You are looking at one page of a comic book.
Return JSON only, with this shape:
{"panels":[{"box_2d":[ymin,xmin,ymax,xmax]}], "faces":[{"box_2d":[ymin,xmin,ymax,xmax]}]}
- "panels": every drawn panel (the framed picture areas), in reading order. A full-page splash is one panel.
- "faces": every face or head of a person, animal or creature, including ones seen from the side or behind.
Coordinates are integers from 0 to 1000 relative to the image (0,0 = top-left).`;

const toBox = (b) => {
  if (!Array.isArray(b) || b.length !== 4) return null;
  const [y0, x0, y1, x1] = b.map((v) => Math.max(0, Math.min(1000, Number(v))) / 1000);
  if (!(x1 > x0 && y1 > y0)) return null;
  return { x0, y0, x1, y1 };
};

// the first complete {...} in the reply (models sometimes add a second object or a note)
function firstJson(txt) {
  const start = txt.indexOf("{");
  if (start < 0) throw new Error("no JSON in the reply");
  let depth = 0, inStr = false, escp = false;
  for (let i = start; i < txt.length; i++) {
    const c = txt[i];
    if (inStr) { if (escp) escp = false; else if (c === "\\") escp = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(txt.slice(start, i + 1));
  }
  throw new Error("unfinished JSON in the reply");
}

async function geminiLayout(imagePath, model) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const { GoogleGenAI } = await import("@google/genai");
  const ai = new GoogleGenAI({ apiKey: key });
  // a smaller copy is plenty for boxes and keeps the call cheap
  const jpg = await sharp(imagePath).resize({ width: 1024, withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  const res = await ai.models.generateContent({
    model,
    contents: [{ text: PROMPT }, { inlineData: { mimeType: "image/jpeg", data: jpg.toString("base64") } }],
    config: { responseMimeType: "application/json", temperature: 0 },
  });
  const txt = res.text || res.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  const j = firstJson(txt);
  return {
    source: "gemini",
    panels: (j.panels || []).map((p) => toBox(p.box_2d)).filter(Boolean),
    faces: (j.faces || []).map((p) => toBox(p.box_2d)).filter(Boolean),
  };
}

// Offline: rows (then columns inside each band) that are one flat colour are gutters.
export async function heuristicPanels(imagePath) {
  const GW = 160, GH = 240;
  const { data } = await sharp(imagePath).greyscale().resize(GW, GH, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  const flatRun = (len, statAt) => {
    const flat = [];
    for (let i = 0; i < len; i++) { const { std } = statAt(i); flat.push(std < 7); }
    // contiguous non-flat runs = content
    const runs = []; let s = -1;
    for (let i = 0; i <= len; i++) {
      const f = i === len ? true : flat[i];
      if (!f && s < 0) s = i;
      if (f && s >= 0) { if (i - s >= len * 0.06) runs.push([s, i]); s = -1; }
    }
    return runs;
  };
  const rowStat = (y, xa = 0, xb = GW) => { let a = 0, b = 0; const n = xb - xa; for (let x = xa; x < xb; x++) { const v = data[y * GW + x]; a += v; b += v * v; } const m = a / n; return { std: Math.sqrt(Math.max(0, b / n - m * m)) }; };
  const bands = flatRun(GH, (y) => rowStat(y));
  const panels = [];
  for (const [ya, yb] of bands.length ? bands : [[0, GH]]) {
    const colStat = (x) => { let a = 0, b = 0; const n = yb - ya; for (let y = ya; y < yb; y++) { const v = data[y * GW + x]; a += v; b += v * v; } const m = a / n; return { std: Math.sqrt(Math.max(0, b / n - m * m)) }; };
    const cols = flatRun(GW, colStat);
    for (const [xa, xb] of cols.length ? cols : [[0, GW]]) panels.push({ x0: xa / GW, y0: ya / GH, x1: xb / GW, y1: yb / GH });
  }
  return panels;
}

// Returns { panels, faces, source } for one page image, cached by content hash.
export async function getLayout(imagePath, { cacheFile, model = "gemini-helium", offline = false } = {}) {
  const hash = crypto.createHash("sha1").update(fs.readFileSync(imagePath)).digest("hex").slice(0, 16);
  let cache = {};
  if (cacheFile && fs.existsSync(cacheFile)) { try { cache = JSON.parse(fs.readFileSync(cacheFile, "utf8")); } catch {} }
  if (cache[hash]) return cache[hash];

  let layout = null;
  if (!offline) {
    try { layout = await geminiLayout(imagePath, model); }
    catch (e) { console.log(`   layout: Gemini call failed (${String(e.message).slice(0, 120)}), using the offline heuristic`); }
  }
  if (!layout || !layout.panels.length) {
    layout = { source: layout ? "gemini+gutters" : "gutters", panels: await heuristicPanels(imagePath), faces: layout?.faces || [] };
  }
  if (layout.source.startsWith("gemini") && cacheFile) {
    cache[hash] = layout;
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 1));
  }
  return layout;
}
