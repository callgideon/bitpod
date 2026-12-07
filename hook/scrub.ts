// Secrets out of text before it reaches raw, where nothing is ever deleted.
// Shared by the copy job (our transcripts) and the upload hook (U12); bitloops
// packages/ingress/src/scrub.ts is a copy, kept equal, and so is scrub.test.ts.
// A transcript is JSON lines: each line is decoded and each string value
// scrubbed (a string that is itself JSON is walked too), so escaped quotes and
// newlines never hide a secret; a value under a secret's name, or beside a
// name/key field holding one, goes whole. A line the scrub does not change is
// kept byte for byte; "does not change" is judged on every string in the line
// as written, so a key given twice cannot hide a secret in the copy JSON.parse
// drops. Lines that are not JSON are scrubbed as text, each run of them whole
// (a private key over several lines goes), and never turn off the JSON lines'
// decode.
// Known limit: a bare secret with no name and no known shape (an AWS secret key
// alone, a password in prose, -p<value>, a .pgpass line) cannot be found by a
// pattern list.
// ponytail: a fixed pattern list; extend it (and SCRUB_VERSION) as new secret shapes are seen.
export const SCRUB_VERSION = "5";

const NAME = String.raw`[A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth|authorization)s?`;
const SECRET_NAME = new RegExp(`^${NAME}$`, "i");
// A count, not a secret: a number under a name ending in "tokens" (max_tokens=4096, "input_tokens": 532).
const isCount = (name: string, value: string) => /tokens$/i.test(name) && /^\d+$/.test(value);
const Q = String.raw`\\*["']`; // a quote, escaped any number of levels

const PATTERNS: [RegExp, string][] = [
  // private keys, PEM or PGP, also when cut off before the END line
  [/-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, "[private key]"],
  [/\bbl_[A-Za-z0-9]+_[A-Za-z0-9]+_[A-Za-z0-9]+\b/g, "[bitloops key]"],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, "[aws key id]"],
  [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, "[api key]"],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, "[api key]"],
  [/\bAIza[A-Za-z0-9_-]{30,}/g, "[google key]"],
  [/\bhf_[A-Za-z0-9]{20,}\b/g, "[hf token]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[github token]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "[github token]"],
  [/\bglpat-[A-Za-z0-9_-]{20,}/g, "[gitlab token]"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "[slack token]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[jwt]"],
  [/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/-]{12,}=*/gi, "$1 [token]"],
  // a password in a connection string, with or without a user (redis://:pw@host)
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@"']*:)[^\s@"'/]+@/gi, "$1[password]@"],
];
// --password value, --api-key 'quoted value'; never a count
const FLAG = new RegExp(`(--${NAME})(\\s+)(?!-)("[^"\\n]*"|'[^'\\n]*'|[^\\s"'\\\\]+)`, "gi");
// NAME=value, NAME: "value with spaces", {\"password\": \"...\"}, export TOKEN=\"...\", PASSWORD=ab,cd; never a count
const ASSIGNED = new RegExp(`\\b(${NAME})((?:${Q})?\\s*[:=]\\s*)((\\\\*)(["'])[^\\n]*?\\4\\5|(?!\\[)[^\\s"'\\\\}]+)`, "gi");

export function scrub(text: string): string {
  const t = PATTERNS.reduce((acc, [re, to]) => acc.replace(re, to), text);
  return t
    .replace(FLAG, (all, name: string, sep: string, value: string) => (isCount(name, value) ? all : `${name}${sep}[secret]`))
    .replace(ASSIGNED, (all, name: string, sep: string, value: string) => (isCount(name, value) ? all : `${name}${sep}[secret]`));
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function walk(v: unknown, under?: string): unknown {
  if (typeof v === "string") {
    if (under && SECRET_NAME.test(under) && v.length >= 4 && !isCount(under, v)) return "[secret]";
    const t = v.trim();
    if (t.startsWith("{") || t.startsWith("[")) {
      try {
        const inner = JSON.parse(t);
        const out = walk(inner);
        if (!same(out, inner)) return JSON.stringify(out);
      } catch {}
    }
    return scrub(v);
  }
  if (typeof v === "number" && under && SECRET_NAME.test(under) && !isCount(under, String(v))) return "[secret]"; // a PIN or numeric password
  if (Array.isArray(v)) return v.map((x) => walk(x, under));
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const named = [o.name, o.key, o.Name, o.Key].some((n) => typeof n === "string" && SECRET_NAME.test(n)); // an env list: {name, value}
    const inSecret = under !== undefined && SECRET_NAME.test(under); // everything under a secret's name is secret
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, named && /^(?:value|val)$/i.test(k) && (typeof x === "string" || typeof x === "number") ? "[secret]" : walk(x, inSecret ? under : k)]));
  }
  return v;
}

// Every string literal of a JSON line as written, duplicates included: would
// any be scrubbed, by its own content or by the name of the key before it?
const LITERAL = /"(?:[^"\\]|\\.)*"/g;
function anyLiteralSecret(body: string): boolean {
  let lastKey: string | undefined;
  for (const m of body.matchAll(LITERAL)) {
    let v: string;
    try { v = JSON.parse(m[0]); } catch { return true; }
    const after = body.slice(m.index! + m[0].length).trimStart();
    if (after.startsWith(":")) {
      lastKey = v;
      // a secret's name before an object or list: whatever is under it goes
      if (SECRET_NAME.test(v) && /^:\s*[[{]/.test(after)) return true;
      continue;
    }
    if (walk(v, lastKey) !== v) return true;
    lastKey = undefined;
  }
  return false;
}

/** One transcript line: scrubbed value by value if it is JSON, as text if not. Unchanged lines come back as they were. */
export function scrubLine(line: string): string {
  const nl = line.endsWith("\n") ? "\n" : "";
  const body = nl ? line.slice(0, -1) : line;
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { return scrub(body) + nl; }
  const out = walk(parsed);
  return same(out, parsed) && !anyLiteralSecret(body) ? line : JSON.stringify(out) + nl;
}

const isJson = (l: string) => { try { JSON.parse(l); return true; } catch { return false; } };

/** A whole transcript: JSON lines one by one; each run of other lines as text, whole. */
export function scrubText(text: string): string {
  let out = "", run = "";
  for (const l of text.split(/(?<=\n)/)) {
    if (l.trim() && isJson(l)) { out += scrub(run) + scrubLine(l); run = ""; }
    else run += l;
  }
  return out + scrub(run);
}
