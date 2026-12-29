// Comics Maker — doctor: checks what is installed and connected, and prints the next step.
// Usage: node scripts/doctor.mjs        (no paid calls; the Gemini check only lists the model)

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const require = createRequire(path.join(root, "package.json"));
const ok = (m) => console.log(`  OK    ${m}`);
const bad = (m) => console.log(`  MISSING  ${m}`);
const opt = (m) => console.log(`  --    ${m}`);
const next = [];
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", shell: process.platform === "win32", timeout: 20000 });

console.log("\nComics Maker doctor\n");

// 1. Node + packages
const major = Number(process.versions.node.split(".")[0]);
major >= 18 ? ok(`Node ${process.versions.node}`) : (bad(`Node ${process.versions.node} (need 18 or newer)`), next.push("Install Node 20 or newer from https://nodejs.org"));
const missingPkgs = ["sharp", "pdfkit", "@google/genai"].filter((p) => { try { require.resolve(p); return false; } catch { return true; } });
missingPkgs.length ? (bad(`npm packages: ${missingPkgs.join(", ")}`), next.push(`cd "${root}" && npm install`)) : ok("npm packages (sharp, pdfkit, @google/genai)");

// 2. Fonts
const fontDir = process.platform === "win32"
  ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Microsoft", "Windows", "Fonts")
  : process.platform === "darwin" ? path.join(os.homedir(), "Library", "Fonts") : path.join(os.homedir(), ".local", "share", "fonts");
const bundled = fs.readdirSync(path.join(root, "assets", "fonts")).filter((f) => /\.(ttf|otf)$/i.test(f));
const notInstalled = bundled.filter((f) => !fs.existsSync(path.join(fontDir, f)) && !fs.existsSync(path.join("C:\\Windows\\Fonts", f)));
notInstalled.length ? (bad(`lettering fonts not installed: ${notInstalled.join(", ")}`), next.push(`node "${path.join(here, "install-fonts.mjs")}"`)) : ok("lettering fonts (incl. Heebo for Hebrew)");

// 3. Gemini (art + layout finder)
if (process.env.GEMINI_API_KEY) {
  try {
    const { GoogleGenAI } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    await ai.models.get({ model: "gemini-nano-banana-3" });
    ok("GEMINI_API_KEY works (Nano Banana 3 reachable)");
  } catch (e) {
    bad(`GEMINI_API_KEY is set but the check failed: ${String(e.message).slice(0, 140)}`);
    next.push("Check the key at https://aistudio.google.com/apikey (billing must be on for image models)");
  }
} else {
  bad("GEMINI_API_KEY (needed for the default art backend and for face-aware lettering)");
  next.push('Get a key at https://aistudio.google.com/apikey, then set GEMINI_API_KEY (PowerShell: $env:GEMINI_API_KEY="...", or add it to your profile)');
}

// 4. gpt2 backend (optional)
const codex = run("codex", ["login", "status"]);
if (codex.status === 0) ok(`Codex CLI logged in (gpt2 backend, mode "codex", free on a ChatGPT plan)`);
else opt('Codex CLI not logged in (optional). Install: npm install -g @openai/codex, then: codex login');
const gpt2Skill = path.join(os.homedir(), ".claude", "skills", "gpt2-image", "generate.mjs");
if (process.env.OPENAI_API_KEY && fs.existsSync(gpt2Skill)) ok("OPENAI_API_KEY + gpt2-image skill (gpt2 backend, mode \"api\")");
else opt("gpt2 backend in API mode (optional): needs OPENAI_API_KEY and the gpt2-image skill");

// 5. ElevenLabs narration (optional)
const el = run("elevenlabs", ["--version"]);
el.status === 0 ? ok("ElevenLabs CLI installed") : opt("ElevenLabs CLI (optional, for narration): npm install -g @elevenlabs/cli");
process.env.ELEVENLABS_API_KEY || process.env.ELEVEN_API_KEY
  ? ok("ElevenLabs key set (narration with Eleven v4)")
  : opt("ELEVENLABS_API_KEY (optional, for the Read-aloud button): https://elevenlabs.io/app/settings/api-keys");

console.log(next.length ? `\nNext steps:\n${next.map((s, i) => `  ${i + 1}. ${s}`).join("\n")}\n` : "\nAll set. Ask Claude: \"make me a 4-page comic about ...\"\n");
process.exit(next.length ? 1 : 0);
