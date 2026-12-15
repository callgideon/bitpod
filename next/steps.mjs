// The step texts with the new tool names (S4-L-T15): profile/steps as they are, each `tools:` list and each backticked
// tool name renamed by next/tools.json. Run at release for the bitloops-next profile; the default profile's steps stay.
//   node next/steps.mjs <profile/steps> <a new folder>
// @ts-check
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** @type {Record<string, string | null>} */
export const TOOLS = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tools.json"), "utf8")).tools;

/** One step text renamed. A tool with no entry throws: a new name is never guessed. @param {string} text */
export function renameStep(text) {
  const name = (/** @type {string} */ t) => {
    if (!Object.hasOwn(TOOLS, t)) throw new Error(`no new name for tool ${t}: add it to next/tools.json`);
    return TOOLS[t];
  };
  const out = text.replace(/^tools:\s*\[([^\]]*)\]/m, (_, list) =>
    `tools: [${String(list).split(",").map((s) => s.trim()).filter(Boolean).map(name).filter((n) => n !== null).join(", ")}]`);
  return out.replace(/`([a-z]+_[a-z_]+|status)`/g, (m, t) => (Object.hasOwn(TOOLS, t) ? (TOOLS[t] === null ? `${t} (on the page, by the person)` : `\`${TOOLS[t]}\``) : m));
}

/** @param {string} from @param {string} to @returns {number} the files written */
export function renameSteps(from, to) {
  let n = 0;
  const walk = (/** @type {string} */ d) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) { walk(p); continue; }
      const out = join(to, relative(from, p));
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, p.endsWith(".md") ? renameStep(readFileSync(p, "utf8")) : readFileSync(p), { flag: "wx" });
      n++;
    }
  };
  walk(from);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  console.log(JSON.stringify({ written: renameSteps(process.argv[2] ?? "", process.argv[3] ?? "") }));
