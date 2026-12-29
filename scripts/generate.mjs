// Comics Maker — stage 2: generate the art.
// Two backends, selectable per-config (`backend: "gemini" | "gpt2"`) or per-page:
//   - "gemini" (default): Nano Banana 3 (gemini-nano-banana-3) via @google/genai. Fast.
//   - "gpt2": OpenAI GPT Image 2.5. Sharper line work and
//             crisper in-art text; ~10x slower and pricier. Uses `edit --image <ref>`
//             so the hero's face carries from the reference photo.
// Both feed the reference photo(s) so the hero stays consistent (unless useRef:false).
//
// Usage:
//   node generate.mjs [projectDir]                 -> character sheet first, then stops for approval
//   node generate.mjs [projectDir] --approve-sheet -> marks the sheet approved, then draws the pages
//   node generate.mjs [projectDir] --only=id1,id2  -> redo some pages (or --only=character-sheet)
//   [--retries=1]
//
// Env: GEMINI_API_KEY (gemini backend); OPENAI_API_KEY + the gpt2-image skill, or a
// logged-in `codex` CLI (gpt2 backend).

import { GoogleGenAI } from "@google/genai";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const positional = argv.filter((a) => !a.startsWith("--"));
const getFlag = (name, def) => {
  const f = argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!f) return def;
  const eq = f.indexOf("=");
  return eq === -1 ? true : f.slice(eq + 1);
};

const projectDir = path.resolve(positional[0] || process.cwd());
const onlyRaw = getFlag("only", null);
const onlyIds = onlyRaw ? String(onlyRaw).split(",").map((s) => s.trim()).filter(Boolean) : null;
const retries = Number(getFlag("retries", 1));

const configPath = path.join(projectDir, "comic.config.mjs");
if (!fs.existsSync(configPath)) {
  console.error(`ERROR: no comic.config.mjs found in ${projectDir}`);
  process.exit(1);
}
const config = (await import(pathToFileURL(configPath).href)).default;

const BASE = config.base ? path.resolve(config.base) : projectDir;
const BACKEND = config.backend || "gemini";
const DEFAULT_ASPECT = config.defaultAspect || "3:4";
const approveSheet = Boolean(getFlag("approve-sheet", false));

// Every page prompt gets this rule so the art is ready for lettering. Never ask the model to
// "leave space for captions": it then draws empty boxes. Ask for calm upper areas instead.
const CLEAN_ART_RULE =
  "LETTERING-READY ART: keep the upper part of every panel calm and uncluttered (sky, wall, shadow or a soft background) " +
  "with no faces or important detail there. Do NOT draw any text boxes, caption boxes, frames inside the panels, " +
  "rectangles, blank labels, empty banners, empty signs or empty speech bubbles. Do not write any words or letters " +
  "unless the art direction above asks for specific text.";
const withCleanArt = (prompt, page) =>
  page.cleanArt === false || config.cleanArt === false || /do not draw any (text )?boxes/i.test(prompt) ? prompt : `${prompt}\n\n${CLEAN_ART_RULE}`;

// ---- character sheet gate: the sheet is made first and approved before any page ----
const CS = config.characterSheet || null;
const sheetPath = CS ? path.join(BASE, "Character_Sheets", CS.file || "character_sheet.png") : null;
const approvedMarker = CS ? path.join(BASE, "Character_Sheets", ".approved") : null;

// ---- reference photos (paths for gpt2, inline data for gemini) ----
function mimeFor(p) {
  const ext = path.extname(p).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  return "image/jpeg";
}
const refPaths = (config.refPhotos || []).map((rel) => {
  const p = path.isAbsolute(rel) ? rel : path.join(BASE, rel);
  if (!fs.existsSync(p)) {
    console.error(`ERROR: reference photo not found: ${p}`);
    process.exit(1);
  }
  return p;
});

// ---- gemini backend ----
const GEMINI_MODEL = config.model || "gemini-nano-banana-3";
const GEMINI_IMAGE_SIZE = config.imageSize || "2K";
let _ai = null, _refParts = null;
function geminiClient() {
  if (!_ai) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) { console.error("ERROR: set GEMINI_API_KEY for the gemini backend."); process.exit(1); }
    _ai = new GoogleGenAI({ apiKey });
    _refParts = refPaths.map((p) => ({ inlineData: { mimeType: mimeFor(p), data: fs.readFileSync(p).toString("base64") } }));
  }
  return _ai;
}

async function generateGemini(job) {
  const ai = geminiClient();
  const contents = [{ text: job.prompt }];
  if (job.useRef !== false) contents.push(..._refParts);
  for (const p of job.extraRefs || []) contents.push({ inlineData: { mimeType: mimeFor(p), data: fs.readFileSync(p).toString("base64") } });
  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents,
    config: {
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig: { aspectRatio: job.aspect || DEFAULT_ASPECT, imageSize: GEMINI_IMAGE_SIZE },
    },
  });
  for (const part of response.candidates?.[0]?.content?.parts || []) {
    if (part.text) console.log(`   note: ${part.text.slice(0, 160)}`);
    else if (part.inlineData) {
      fs.mkdirSync(path.dirname(job.outputPath), { recursive: true });
      const buffer = Buffer.from(part.inlineData.data, "base64");
      fs.writeFileSync(job.outputPath, buffer);
      console.log(`   SAVED: ${job.outputPath} (${(buffer.length / 1024).toFixed(0)} KB)`);
      return true;
    }
  }
  return false;
}

// ---- gpt2 backend ----
// Two modes:
//   "api"   (default): GPT Image 2.5 through the gpt2-image skill. Needs OPENAI_API_KEY, some cents a page.
//   "codex" (free): the Codex CLI's own image tool on a ChatGPT login. It does not say which image model it used.
const GPT2 = config.gpt2 || {};
const GPT2_MODE = GPT2.mode || "api";
const CODEX_MODEL = GPT2.model || "gpt-6.3-astra"; // must be allowed on the account's login
// The `codex` shell wrapper isn't directly spawnable on Windows; it just runs
// `node .../@openai/codex/bin/codex.js`. Resolve that JS so we can spawn it with
// the current Node (clean arg array, no shell quoting of the long prompt).
const CODEX_JS = GPT2.codexJs || process.env.CODEX_JS ||
  [
    path.join(os.homedir(), "AppData", "Roaming", "npm", "node_modules", "@openai", "codex", "bin", "codex.js"),
    "/usr/local/lib/node_modules/@openai/codex/bin/codex.js",
    path.join(os.homedir(), ".npm-global", "lib", "node_modules", "@openai", "codex", "bin", "codex.js"),
  ].find((p) => fs.existsSync(p)) || null;
const CODEX_BIN = GPT2.codexBin || process.env.CODEX_BIN || "codex";
// GPT Image (api mode) sizes: multiples of 16, ratio <= 3:1, 655,360..8,294,400 px.
const ASPECT_TO_GPT2_SIZE = {
  "3:4": "1536x2048", "4:3": "2048x1536",
  "9:16": "1152x2048", "16:9": "2048x1152",
  "2:3": "1024x1536", "3:2": "1536x1024", "1:1": "1024x1024",
};
const ASPECT_HINT = {
  "3:4": "a tall vertical portrait page (about 3:4 aspect ratio)",
  "4:3": "a landscape page (about 4:3)",
  "9:16": "a tall vertical page (9:16)",
  "16:9": "a wide landscape image (16:9)",
  "2:3": "a tall vertical portrait page (2:3)",
  "1:1": "a square image (1:1)",
};

// FREE path: built-in image_gen via `codex exec`.
function generateViaCodex(job) {
  const refs = [...(job.useRef !== false ? refPaths.slice(0, 1) : []), ...(job.extraRefs || [])];
  const useRef = refs.length > 0;
  const out = job.outputPath.replace(/\\/g, "/");
  const hint = ASPECT_HINT[job.aspect || DEFAULT_ASPECT] || "a tall vertical portrait page";
  const mode = useRef
    ? "You have an image attached (the recurring hero character). Use your built-in image_gen tool in EDIT mode, using the attached image as the character's identity reference"
    : "Use your built-in image_gen tool to generate";
  const instruction =
    `${mode} to create the following comic book art as ${hint}. ` +
    `It must be a fully drawn graphic-novel illustration, NOT a photo and NOT a photo-collage. ` +
    (useRef
      ? "Use the attachment ONLY for the character's likeness (face shape, beard, hairstyle, ear gauges). " +
        "FULLY REDRAW the person as a comic illustration with bold inked outlines and flat cel-shaded coloring — " +
        "do NOT paste, composite, or trace the photographic face. The face must be hand-drawn in the exact same " +
        "inked, cel-shaded comic style as the rest of the panel, so it blends in seamlessly (no realistic photo skin texture). "
      : "") +
    `\n\nART DIRECTION:\n${job.prompt}\n\n` +
    `Only render text that the art direction explicitly asks for (a title logo, SFX, signage). ` +
    `Never draw empty caption boxes, narration boxes, frames, blank labels or empty speech bubbles. ` +
    `After generating, copy the final PNG to exactly ${out} (create folders as needed). ` +
    `Reply with only that absolute path.`;

  fs.mkdirSync(path.dirname(job.outputPath), { recursive: true });
  const before = fs.existsSync(job.outputPath) ? fs.statSync(job.outputPath).mtimeMs : 0;
  const codexArgs = ["exec", "-m", CODEX_MODEL, "--dangerously-bypass-approvals-and-sandbox",
    "--skip-git-repo-check", "-C", BASE];
  for (const r of refs) codexArgs.push("-i", r);
  codexArgs.push("-"); // prompt comes from stdin (the `-i` flag is variadic and would
                       // otherwise swallow a trailing prompt argument as another image)

  // Prefer spawning codex.js with this Node (no shell quoting); fall back to the wrapper.
  const cmd = CODEX_JS ? process.execPath : CODEX_BIN;
  const args = CODEX_JS ? [CODEX_JS, ...codexArgs] : codexArgs;
  const opts = { input: instruction, stdio: ["pipe", "inherit", "inherit"], maxBuffer: 64 * 1024 * 1024 };
  if (!CODEX_JS) opts.shell = true;
  const res = spawnSync(cmd, args, opts);
  if (res.error) { console.error(`   ERROR: ${res.error.message}`); return false; }
  if (!fs.existsSync(job.outputPath)) return false;
  return fs.statSync(job.outputPath).mtimeMs > before || before === 0;
}

// API path (default): GPT Image 2.5 Sunburst through the sibling gpt2-image skill. Uses every reference photo.
const GPT2_RUNNER = GPT2.runner || path.join(os.homedir(), ".claude", "skills", "gpt2-image", "generate.mjs");
function generateViaApi(job) {
  if (!fs.existsSync(GPT2_RUNNER)) {
    console.error(`   ERROR: the gpt2-image skill is missing (${GPT2_RUNNER}). Install it, or set gpt2.mode to "codex".`); return false;
  }
  if (!process.env.OPENAI_API_KEY) { console.error('   ERROR: set OPENAI_API_KEY, or set gpt2.mode to "codex" for the free route.'); return false; }
  const size = GPT2.size || ASPECT_TO_GPT2_SIZE[job.aspect || DEFAULT_ASPECT] || "1536x2048";
  fs.mkdirSync(path.dirname(job.outputPath), { recursive: true });
  const before = fs.existsSync(job.outputPath) ? fs.statSync(job.outputPath).mtimeMs : 0;
  const args = [GPT2_RUNNER, "--prompt", job.prompt, "--size", size, "--quality", GPT2.quality || "high", "--output", job.outputPath];
  if (GPT2.imageModel) args.push("--model", GPT2.imageModel);
  if (job.useRef !== false) for (const p of refPaths) args.push("--ref", p);
  for (const p of job.extraRefs || []) args.push("--ref", p);
  const res = spawnSync(process.execPath, args, { stdio: "inherit" });
  return res.status === 0 && fs.existsSync(job.outputPath) && fs.statSync(job.outputPath).mtimeMs > before;
}

function generateGpt2(job) {
  if (GPT2_MODE !== "api" && refPaths.length > 1) console.log(`   note: gpt2 uses the first of ${refPaths.length} ref photos`);
  return GPT2_MODE === "api" ? generateViaApi(job) : generateViaCodex(job);
}

async function runJob(job) {
  const backend = job.backend || BACKEND;
  if (backend === "gpt2") return generateGpt2(job);
  return generateGemini(job);
}

// ---- build job list (character sheet first, then pages in order) ----
const sheetId = CS ? CS.id || "character-sheet" : null;
if (approveSheet) {
  if (!CS) { console.error("This comic has no characterSheet in its config, nothing to approve."); process.exit(1); }
  if (!fs.existsSync(sheetPath)) { console.error(`No character sheet yet at ${sheetPath}. Run generate.mjs first.`); process.exit(1); }
  fs.writeFileSync(approvedMarker, new Date().toISOString());
  console.log(`Character sheet approved: ${sheetPath}`);
}
const sheetJob = CS ? {
  id: sheetId,
  prompt: CS.prompt,
  outputPath: sheetPath,
  aspect: CS.aspect || "16:9",
  useRef: CS.useRef,
  backend: CS.backend,
} : null;
const approved = CS ? fs.existsSync(approvedMarker) && fs.existsSync(sheetPath) : true;
// once approved, the sheet itself rides along as a reference on every page (turn off with characterSheet.asRef:false)
const sheetRef = CS && approved && CS.asRef !== false ? [sheetPath] : [];
const pageJobs = (config.pages || []).map((page) => ({
  id: page.id,
  prompt: withCleanArt(page.prompt, page),
  outputPath: path.join(BASE, "Pages", page.folder || page.id, page.file),
  aspect: page.aspect,
  useRef: page.useRef,
  backend: page.backend,
  extraRefs: page.useSheet === false || page.useRef === false ? [] : sheetRef,
}));

let selected;
const wantSheet = sheetJob && (onlyIds ? onlyIds.includes(sheetId) : !fs.existsSync(sheetPath));
const wantPages = onlyIds ? pageJobs.filter((j) => onlyIds.includes(j.id)) : pageJobs;
if (wantSheet) {
  // a new sheet always needs a fresh approval, and no page is drawn in the same run
  if (fs.existsSync(approvedMarker)) fs.unlinkSync(approvedMarker);
  selected = [sheetJob];
} else if (CS && !approved) {
  console.log("\n========================================");
  console.log("  WAITING FOR APPROVAL: character sheet");
  console.log(`  Sheet: ${sheetPath}`);
  console.log("  Show it to the user. If they like it:");
  console.log(`    node generate.mjs "${projectDir}" --approve-sheet`);
  console.log("  If not, change characterSheet.prompt and redo it:");
  console.log(`    node generate.mjs "${projectDir}" --only=${sheetId}`);
  console.log("========================================");
  process.exit(0);
} else {
  selected = wantPages;
}
if (selected.length === 0) {
  console.error("Nothing to generate (check --only ids against your config).");
  process.exit(1);
}

console.log("========================================");
console.log(`  COMICS MAKER — generating: ${config.title || "(untitled)"}`);
console.log(`  ${selected.length} image(s) | backend: ${BACKEND}`);
console.log("========================================");

const failed = [];
for (const job of selected) {
  console.log(`\n>> ${job.id} [${job.backend || BACKEND}] -> ${path.basename(job.outputPath)}`);
  let ok = false;
  for (let attempt = 0; attempt <= retries && !ok; attempt++) {
    if (attempt > 0) console.log(`   retry ${attempt}/${retries}...`);
    try {
      ok = await runJob(job);
      if (!ok) console.log("   WARNING: no image produced.");
    } catch (err) {
      console.error(`   ERROR: ${err.message}`);
    }
  }
  if (!ok) failed.push(job.id);
}

console.log("\n========================================");
if (failed.length) {
  console.log(`  DONE with ${failed.length} failure(s): ${failed.join(", ")}`);
  console.log(`  Re-run: node generate.mjs "${projectDir}" --only=${failed.join(",")}`);
} else {
  console.log("  GENERATION COMPLETE!");
}
console.log("========================================");
if (wantSheet && !failed.length) {
  console.log("\nNEXT: show the character sheet to the user and get a yes before any page is drawn:");
  console.log(`  ${sheetPath}`);
  console.log(`  approve:  node generate.mjs "${projectDir}" --approve-sheet`);
  console.log(`  redo:     node generate.mjs "${projectDir}" --only=${sheetId}`);
}
