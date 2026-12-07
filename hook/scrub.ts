// Secrets out of text before it reaches raw, where nothing is ever deleted.
// Shared by the copy job (our transcripts) and the upload hook (U12).
// A transcript line is JSON: scrubLine decodes it and scrubs each string value,
// so escaped quotes and newlines never hide a secret; a value under a secret's
// name (password, token, ...) goes whole, spaces and all.
// ponytail: a fixed pattern list; extend it (and SCRUB_VERSION) as new secret shapes are seen.
export const SCRUB_VERSION = "2";

const NAME = String.raw`[A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credentials?|auth)`;
const SECRET_NAME = new RegExp(`^${NAME}$`, "i");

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
  // NAME=value, NAME: "value with spaces", aws_secret_access_key = ...
  [new RegExp(`\\b(${NAME})(["']?\\s*[:=]\\s*)(?:"[^"\\n]*"|'[^'\\n]*'|[^\\s"',;}]{4,})`, "gi"), "$1$2[secret]"],
];

export function scrub(text: string): string {
  return PATTERNS.reduce((t, [re, to]) => t.replace(re, to), text);
}

function walk(v: unknown, under?: string): unknown {
  if (typeof v === "string") return under && SECRET_NAME.test(under) && v.length >= 4 ? "[secret]" : scrub(v);
  if (Array.isArray(v)) return v.map((x) => walk(x, under));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
  return v;
}

/** One transcript line: scrubbed value by value if it is JSON, as text if not. Keeps a trailing newline. */
export function scrubLine(line: string): string {
  const nl = line.endsWith("\n") ? "\n" : "";
  const body = nl ? line.slice(0, -1) : line;
  try { return JSON.stringify(walk(JSON.parse(body))) + nl; } catch { return scrub(body) + nl; }
}
