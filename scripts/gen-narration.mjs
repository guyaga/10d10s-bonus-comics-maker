// OPTIONAL — generate per-page narration audio for the interactive reader.
// Reads `narration` (one entry per page, in page order) + `site.voice` from the config
// and writes Audio/page_0N.mp3. The reader's "Read" button only appears if these files
// exist, so narration is purely opt-in.
//
// Usage: node gen-narration.mjs [projectDir]
// Env:   ELEVENLABS_API_KEY (the old name ELEVEN_API_KEY still works)
// Uses the official ElevenLabs CLI (`elevenlabs say`) when it is installed, else the HTTP API.
// Model: Eleven v4 (eleven_v4, the only one that speaks Hebrew), v4 Turbo as the fallback.
//
// In comic.config.mjs:
//   narration: [
//     "[confident] Better content. Built with Claude Code.",   // page 1 (v4 audio tags ok)
//     { text: "[tired] It took hours. Then days." },            // or {text} form; "" to skip a page
//     ...
//   ],
//   site: { voice: "JBFqnCBsd6RMkjVDRZzb" }   // ElevenLabs voice id (optional)

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

const projectDir = path.resolve(process.argv.slice(2).filter((a) => !a.startsWith("--"))[0] || process.cwd());
const config = (await import(pathToFileURL(path.join(projectDir, "comic.config.mjs")).href)).default;
const BASE = config.base ? path.resolve(config.base) : projectDir;

const KEY = process.env.ELEVENLABS_API_KEY || process.env.ELEVEN_API_KEY;
if (!KEY) {
  console.error("No ElevenLabs key found. Narration is optional; to turn it on:\n" +
    "  1. Get a key: https://elevenlabs.io/app/settings/api-keys\n" +
    "  2. Set ELEVENLABS_API_KEY (PowerShell: $env:ELEVENLABS_API_KEY=\"...\")\n" +
    "  3. Optional, recommended: npm install -g @elevenlabs/cli");
  process.exit(1);
}
const MODEL = config.site?.ttsModel || "eleven_v4";
// The CLI as [command, ...prefixArgs]. On Windows the npm shim (elevenlabs.cmd) can't take Hebrew
// args safely, so we run its cli.js with this Node, or a native elevenlabs.exe if that's what's installed.
const CLI = (() => {
  if (process.platform !== "win32") return spawnSync("elevenlabs", ["--version"], { stdio: "ignore" }).status === 0 ? ["elevenlabs"] : null;
  const hits = (spawnSync("where", ["elevenlabs"], { encoding: "utf8" }).stdout || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const exe = hits.find((l) => /\.exe$/i.test(l));
  if (exe) return [exe];
  const cmd = hits.find((l) => /\.cmd$/i.test(l));
  const js = cmd && path.join(path.dirname(cmd), "node_modules", "@elevenlabs", "cli", "bin", "cli.js");
  return js && fs.existsSync(js) ? [process.execPath, js] : null;
})();
const hasCli = Boolean(CLI);
const narration = config.narration;
if (!Array.isArray(narration) || !narration.length) {
  console.error("No `narration` array in comic.config.mjs — narration is optional, nothing to do.");
  process.exit(0);
}
const VOICE = config.site?.voice || "JBFqnCBsd6RMkjVDRZzb"; // George — warm storyteller
const OUT = path.join(BASE, "Audio");
fs.mkdirSync(OUT, { recursive: true });
const stripTags = (s) => String(s).replace(/\[[^\]]+\]/g, "").replace(/\s+/g, " ").trim();

async function tts(text, model, settings) {
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE}`, {
    method: "POST",
    headers: { "xi-api-key": KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ text, model_id: model, voice_settings: settings }),
  });
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 160)}`);
  return Buffer.from(await r.arrayBuffer());
}

function viaCli(text, file) {
  const r = spawnSync(CLI[0], [...CLI.slice(1), "say", text, "--voice", VOICE, "--model", MODEL, "--output", file],
    { env: { ...process.env, ELEVENLABS_API_KEY: KEY }, stdio: ["ignore", "ignore", "pipe"] });
  return r.status === 0 && fs.existsSync(file) && fs.statSync(file).size > 1000;
}

for (let i = 0; i < narration.length; i++) {
  const raw = typeof narration[i] === "string" ? narration[i] : narration[i]?.text || "";
  const n = String(i + 1).padStart(2, "0");
  if (!raw.trim()) { console.log(`page ${n}: (skipped)`); continue; }
  process.stdout.write(`page ${n}... `);
  const file = path.join(OUT, `page_${n}.mp3`);
  if (hasCli && viaCli(raw, file)) { console.log(`ok (cli, ${MODEL})`); continue; }
  let buf;
  try {
    // on v4 only stability and similarity_boost apply
    buf = await tts(raw, MODEL, { stability: 0.4, similarity_boost: 0.8 });
    console.log(`ok (${MODEL})`);
  } catch (e) {
    console.log(`v4 failed (${e.message}); turbo fallback`);
    buf = await tts(stripTags(raw), "eleven_v4_turbo", { stability: 0.45, similarity_boost: 0.8 });
  }
  fs.writeFileSync(file, buf);
}
console.log("done →", OUT, "\nRe-run build-site.mjs to embed the narration + Read button.");
