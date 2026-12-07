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
// It errs on the safe side: everything under a secret's name goes, so {"token":"Hello"} and
// {"auth":{"type":"oauth"}} lose their values.
// Known limit: a bare secret with no name and no known shape (an AWS secret key
// alone, a password in prose, -p<value>, a .pgpass line) cannot be found by a
// pattern list.
// ponytail: a fixed pattern list; extend it (and SCRUB_VERSION) as new secret shapes are seen.
export const SCRUB_VERSION = "7";

// The name's prefix is bounded and, where a name may start anywhere, begins only where a name can (AT),
// so a long run of name characters is never rescanned from each position (the scrub stays linear).
const NAME = String.raw`[A-Za-z0-9_.-]{0,48}?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth|authorization)s?`;
const SECRET_NAME = new RegExp(`^${NAME}$`, "i");
// A count, not a secret: a number under a name ending in "tokens" (max_tokens=4096, "input_tokens": 532).
const isCount = (name: string, value: string) => /tokens$/i.test(name) && /^\d+$/.test(value);
const Q = String.raw`\\*["']`;
const AT = String.raw`(?<![A-Za-z0-9_.-])`; // a quote, escaped any number of levels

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
  [/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/@"']*:)[^\s@"'/]+@/gi, "$1[password]@"],
];
// --password value, --api-key 'quoted value'; never a count
const FLAG = new RegExp(`(--${NAME})(\\s+)(?!-)("[^"\\n]*"|'[^'\\n]*'|[^\\s"'\\\\]+)`, "gi");
// A quoted value runs to the next quote of its kind (at most 4 KiB, no backtracking, so the scrub stays
// linear), or to the line's end if there is none (a cut-off line); its quotes and escapes are kept.
// NAME=value, NAME: "value with spaces", {\"password\": \"...\"}, export TOKEN=\"...\", PASSWORD=ab,cd; never a count
const ASSIGNED = new RegExp(`${AT}(${NAME})((?:${Q})?\\s*[:=]\\s*)(?:(\\\\*)(?:"([^"\\n]{0,4096})|'([^'\\n]{0,4096}))|((?!\\[[a-z ]+\\])[^\\s"'\\\\}]+))`, "gi");

export function scrub(text: string): string {
  const t = PATTERNS.reduce((acc, [re, to]) => acc.replace(re, to), text);
  return t
    .replace(FLAG, (all, name: string, sep: string, value: string) => (isCount(name, value) ? all : `${name}${sep}[secret]`))
    .replace(ASSIGNED, (all, name: string, sep: string, esc: string | undefined, dq: string | undefined, sq: string | undefined, bare: string | undefined) => {
      if (bare !== undefined) return isCount(name, bare) ? all : `${name}${sep}[secret]`;
      const v = (dq ?? sq)!;
      return v ? `${name}${sep}${esc ?? ""}${dq !== undefined ? '"' : "'"}[secret]${/\\*$/.exec(v)![0]}` : all;
    });
}

// A JSON line as a tree of tokens with their places in the text, keys in written order, a key given twice
// kept twice: changes are made inside the original text, so every untouched byte (a big number, 1.0) stays.
type Tok = { s: number; e: number };
type Node =
  | (Tok & { t: "str"; v: string }) | (Tok & { t: "num" | "lit" })
  | { t: "arr"; items: Node[] } | { t: "obj"; pairs: [Tok & { v: string }, Node][]; dup: boolean };
const TOKEN = /\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}[\]:,])/y;

function tree(body: string): Node {
  let at = 0;
  const next = () => { TOKEN.lastIndex = at; const m = TOKEN.exec(body)!; at = TOKEN.lastIndex; return { s: at - m[1]!.length, e: at, x: m[1]! }; };
  const value = (): Node => {
    const k = next();
    if (k.x === "{") {
      const pairs: [Tok & { v: string }, Node][] = [], seen = new Set<string>();
      let dup = false;
      for (let c = next(); c.x !== "}"; c = next()) {
        if (c.x === ",") continue;
        const key = { s: c.s, e: c.e, v: JSON.parse(c.x) as string };
        dup ||= seen.has(key.v); seen.add(key.v);
        next(); // the colon
        pairs.push([key, value()]);
      }
      return { t: "obj", pairs, dup };
    }
    if (k.x === "[") {
      const items: Node[] = [];
      for (;;) {
        TOKEN.lastIndex = at; const peek = TOKEN.exec(body)![1];
        if (peek === "]") { next(); return { t: "arr", items }; }
        if (peek === ",") { next(); continue; }
        items.push(value());
      }
    }
    if (k.x.startsWith('"')) return { t: "str", s: k.s, e: k.e, v: JSON.parse(k.x) as string };
    return { t: /^[-\d]/.test(k.x) ? "num" : "lit", s: k.s, e: k.e };
  };
  return value();
}

const anyDup = (n: Node): boolean =>
  n.t === "obj" ? n.dup || n.pairs.some(([, x]) => anyDup(x)) : n.t === "arr" ? n.items.some(anyDup) : false;
const secretUnder = (under: string | undefined, raw: string) => !!under && SECRET_NAME.test(under) && !isCount(under, raw);
const SECRET = '"[secret]"';

function edits(n: Node, body: string, under: string | undefined, out: [number, number, string][]): void {
  if (n.t === "str") {
    if (n.v && secretUnder(under, n.v)) return void out.push([n.s, n.e, SECRET]);
    const t = n.v.trim();
    if (t.startsWith("{") || t.startsWith("[")) {
      try { JSON.parse(t); const inner = scrubJson(t); if (inner !== t) return void out.push([n.s, n.e, JSON.stringify(inner)]); } catch {}
    }
    const v = scrub(n.v);
    if (v !== n.v) out.push([n.s, n.e, JSON.stringify(v)]);
  } else if (n.t === "num") {
    if (secretUnder(under, body.slice(n.s, n.e))) out.push([n.s, n.e, SECRET]); // a PIN or numeric password
  } else if (n.t === "arr") {
    for (const x of n.items) edits(x, body, under, out);
  } else if (n.t === "obj") {
    // an env list, {name: "DB_PASSWORD", value: "..."}: the value goes, wherever the name is written
    const named = n.pairs.some(([k, x]) => /^(?:name|key)$/i.test(k.v) && x.t === "str" && SECRET_NAME.test(x.v));
    const inSecret = under !== undefined && SECRET_NAME.test(under); // everything under a secret's name is secret
    for (const [k, x] of n.pairs) {
      if (named && /^(?:value|val)$/i.test(k.v) && (x.t === "str" || x.t === "num")) out.push([x.s, x.e, SECRET]);
      else edits(x, body, inSecret ? under : k.v, out);
    }
  }
}

// A key given twice (a copy reading the line may keep either): no tree rules, every string scrubbed as text,
// and every value written after a secret's name, as a key or a value, goes.
function dupEdits(n: Node, out: [number, number, string][], state = { after: false }): void {
  if (n.t === "str") {
    if (state.after && n.v) return void out.push([n.s, n.e, SECRET]);
    if (SECRET_NAME.test(n.v)) state.after = true;
    const v = scrub(n.v);
    if (v !== n.v) out.push([n.s, n.e, JSON.stringify(v)]);
  } else if (n.t === "num") {
    if (state.after) out.push([n.s, n.e, SECRET]);
  } else if (n.t === "arr") for (const x of n.items) dupEdits(x, out, state);
  else if (n.t === "obj") for (const [k, x] of n.pairs) { if (SECRET_NAME.test(k.v)) state.after = true; dupEdits(x, out, state); }
}

function scrubJson(body: string): string {
  const root = tree(body), out: [number, number, string][] = [];
  edits(root, body, undefined, out);
  if (anyDup(root)) {
    // a key given twice: both rule sets, and where both change one value, the one that takes it whole
    const more: [number, number, string][] = [];
    dupEdits(root, more);
    const at = new Map(out.map((x) => [x[0], x]));
    for (const x of more) if (!at.has(x[0]) || x[2] === SECRET) at.set(x[0], x);
    out.splice(0, out.length, ...[...at.values()].sort((a, b) => a[0] - b[0]));
  }
  let r = "", at = 0;
  for (const [s, e, to] of out) { r += body.slice(at, s) + to; at = e; }
  return r + body.slice(at);
}

/** One transcript line: scrubbed value by value if it is JSON, as text if not. Unchanged bytes stay as they were. */
export function scrubLine(line: string): string {
  const nl = line.endsWith("\n") ? "\n" : "";
  const body = nl ? line.slice(0, -1) : line;
  try { JSON.parse(body); } catch { return scrub(body) + nl; }
  return scrubJson(body) + nl;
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
