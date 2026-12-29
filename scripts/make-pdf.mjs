// Comics Maker — stage 4: bind the assembled pages into PDFs.
//
// Two files from the same pages:
//   <title>.pdf        screen PDF: each page sized to the art, no black bars, light enough to share.
//   <title>_PRINT.pdf  print PDF: a standard comic trim size + 3 mm bleed on every side,
//                      crop marks in the margin, TrimBox/BleedBox set for the printer.
//
// Usage: node make-pdf.mjs [projectDir] [--screen-only] [--print-only]
//
// Config (all optional):
//   print: { size: "us-comic" | "manga-b6" | "digest" | "a5" | "a4", bleedMm: 3, fit: "auto" | "cover" | "contain", bg: "#000000" }
//   pdfName: "My_Comic.pdf"
// Tip: generate the art at aspect "2:3" for US comic print; then nothing is cropped.

import PDFDocument from "pdfkit";
import sharp from "sharp";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const projectDir = path.resolve(argv.filter((a) => !a.startsWith("--"))[0] || process.cwd());
const configPath = path.join(projectDir, "comic.config.mjs");
const config = fs.existsSync(configPath) ? (await import(pathToFileURL(configPath).href)).default : {};

const BASE = config.base ? path.resolve(config.base) : projectDir;
const ASSEMBLED = path.join(BASE, "Assembled");
const slug = (s) => String(s || "comic").replace(/[^a-z0-9\u0590-\u05FF]+/gi, "_").replace(/^_+|_+$/g, "") || "comic";
const SCREEN_OUT = path.join(BASE, config.pdfName || `${slug(config.title)}.pdf`);
const PRINT_OUT = SCREEN_OUT.replace(/\.pdf$/i, "_PRINT.pdf");

const MM = 72 / 25.4;
// Trim sizes in mm (width x height).
const SIZES = {
  "us-comic": [168.3, 260.4], // 6.625 x 10.25 in, standard US comic book
  "manga-b6": [128, 182],     // Japanese tankobon (B6)
  "digest": [139.7, 215.9],   // 5.5 x 8.5 in, digest / graphic novel
  "a5": [148, 210],
  "a4": [210, 297],
};
const P = config.print || {};
let [trimWmm, trimHmm] = SIZES[P.size || "us-comic"] || SIZES["us-comic"];
if (!P.size && config.pageSize?.widthIn) { trimWmm = config.pageSize.widthIn * 25.4; trimHmm = config.pageSize.heightIn * 25.4; }
const bleedMm = P.bleedMm ?? 3;
const slugMm = 10; // margin outside the bleed that holds the crop marks

const pages = fs.existsSync(ASSEMBLED) ? fs.readdirSync(ASSEMBLED).filter((f) => f.endsWith(".png")).sort() : [];
if (!pages.length) { console.error(`No assembled pages found in ${ASSEMBLED}. Run assemble.mjs first.`); process.exit(1); }

const done = (doc, file) => new Promise((resolve) => { const st = fs.createWriteStream(file); st.on("finish", resolve); doc.pipe(st); doc.end(); });

// ---------- screen PDF ----------
async function screenPdf() {
  const doc = new PDFDocument({ margin: 0, autoFirstPage: false, info: { Title: config.title || "Comic" } });
  for (const name of pages) {
    const buf = await sharp(path.join(ASSEMBLED, name)).resize({ width: 1600, withoutEnlargement: true }).jpeg({ quality: 84 }).toBuffer();
    const m = await sharp(buf).metadata();
    const wPt = 540, hPt = (wPt * m.height) / m.width; // 7.5 in wide, height follows the art
    doc.addPage({ size: [wPt, hPt], margin: 0 });
    doc.image(buf, 0, 0, { width: wPt, height: hPt });
  }
  await done(doc, SCREEN_OUT);
  console.log(`Screen PDF: ${SCREEN_OUT} (${(fs.statSync(SCREEN_OUT).size / 1024 / 1024).toFixed(1)} MB, ${pages.length} pages)`);
}

// ---------- print PDF ----------
function cropMarks(doc, x0, y0, x1, y1) {
  // x0..x1 / y0..y1 = trim box (PDF coords, top-left origin in pdfkit). Marks sit outside the bleed.
  const gap = (bleedMm + 1) * MM, len = (slugMm - 2) * MM;
  doc.save().lineWidth(0.25).strokeColor("#000000");
  for (const x of [x0, x1]) {
    doc.moveTo(x, y0 - gap).lineTo(x, y0 - gap - len).stroke();
    doc.moveTo(x, y1 + gap).lineTo(x, y1 + gap + len).stroke();
  }
  for (const y of [y0, y1]) {
    doc.moveTo(x0 - gap, y).lineTo(x0 - gap - len, y).stroke();
    doc.moveTo(x1 + gap, y).lineTo(x1 + gap + len, y).stroke();
  }
  doc.restore();
}

async function printPdf() {
  const trimW = trimWmm * MM, trimH = trimHmm * MM, bleed = bleedMm * MM, slugPt = slugMm * MM;
  const pageW = trimW + 2 * (bleed + slugPt), pageH = trimH + 2 * (bleed + slugPt);
  const bx = slugPt, by = slugPt, bw = trimW + 2 * bleed, bh = trimH + 2 * bleed; // bleed box
  const tx = bx + bleed, ty = by + bleed;                                          // trim box origin
  const doc = new PDFDocument({ margin: 0, autoFirstPage: false, info: { Title: `${config.title || "Comic"} (print)` } });
  let warned = false;
  for (const name of pages) {
    const src = path.join(ASSEMBLED, name);
    const m = await sharp(src).metadata();
    const artAR = m.width / m.height, boxAR = bw / bh;
    const mismatch = Math.abs(artAR - boxAR) / boxAR;
    const fit = P.fit && P.fit !== "auto" ? P.fit : mismatch <= 0.05 ? "cover" : "contain";
    if (mismatch > 0.05 && !warned) {
      warned = true;
      console.log(`  note: the art is ${m.width}x${m.height}; the print page wants ${boxAR.toFixed(3)} (w/h). ` +
        `Using "${fit}" (${fit === "contain" ? "art fits inside, the rest is filled with the background colour" : "edges are cut"}). ` +
        `Generate at aspect "2:3" for a full-bleed print.`);
    }
    // ~300 dpi across the bleed box is plenty for print
    const targetW = Math.round((bw / 72) * 300);
    const buf = await sharp(src).resize({ width: Math.min(targetW, m.width * 2) }).jpeg({ quality: 93 }).toBuffer();
    doc.addPage({ size: [pageW, pageH], margin: 0 });
    // tell the printer where the trim and bleed are (PDF boxes use bottom-left origin)
    doc.page.dictionary.data.TrimBox = [tx, pageH - ty - trimH, tx + trimW, pageH - ty];
    doc.page.dictionary.data.BleedBox = [bx, pageH - by - bh, bx + bw, pageH - by];
    doc.rect(0, 0, pageW, pageH).fill("#FFFFFF");
    doc.rect(bx, by, bw, bh).fill(P.bg || "#000000");
    doc.save().rect(bx, by, bw, bh).clip();
    if (fit === "cover") {
      const s = Math.max(bw / m.width, bh / m.height), dw = m.width * s, dh = m.height * s;
      doc.image(buf, bx + (bw - dw) / 2, by + (bh - dh) / 2, { width: dw, height: dh });
    } else {
      // contain inside the trim (keeps lettering away from the cut), background runs into the bleed
      const s = Math.min(trimW / m.width, trimH / m.height), dw = m.width * s, dh = m.height * s;
      doc.image(buf, tx + (trimW - dw) / 2, ty + (trimH - dh) / 2, { width: dw, height: dh });
    }
    doc.restore();
    cropMarks(doc, tx, ty, tx + trimW, ty + trimH);
  }
  await done(doc, PRINT_OUT);
  console.log(`Print PDF:  ${PRINT_OUT} (${(fs.statSync(PRINT_OUT).size / 1024 / 1024).toFixed(1)} MB) — trim ${trimWmm.toFixed(1)} x ${trimHmm.toFixed(1)} mm, ${bleedMm} mm bleed, crop marks`);
}

console.log(`Binding ${pages.length} page(s)...`);
if (!argv.includes("--print-only")) await screenPdf();
if (!argv.includes("--screen-only")) await printPdf();
