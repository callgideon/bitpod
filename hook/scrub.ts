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
export const SCRUB_VERSION = "13";

// The name's prefix is bounded and, where a name may start anywhere, begins only where a name can (AT),
// so a long run of name characters is never rescanned from each position (the scrub stays linear).
const NAME = String.raw`[A-Za-z0-9_.-]{0,48}?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth|authorization)s?`;
const SECRET_NAME = new RegExp(`^${NAME}$`, "i");
// A count, not a secret: a number under a name ending in "tokens" (max_tokens=4096, "input_tokens": 532), also with the
// comma that ends it in JSON text ("input_tokens": 532, the router's answers: secret_in_result on gateway_usage, board 25358).
const isCount = (name: string, value: string) => /tokens$/i.test(name) && /^\d+,?$/.test(value);
const Q = String.raw`\\*["']`;
const AT = String.raw`(?<![A-Za-z0-9_.-])`; // a quote, escaped any number of levels

const PATTERNS: [RegExp, string][] = [
  // private keys, PEM or PGP, also when cut off before the END line
  [/-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, "[private key]"],
  // a bitloops key, bl_<env>_<id>_<secret>: the secret is base64url, so it may hold - and _ and goes whole
  // a person's key (bl_) and a capture token (blc_), in their exact printed form, go wherever they sit,
  // glued after a letter or _ too (token_bl_live_...); any other bl_ shape only at a word's start
  [/blc?_(?:live|test)_[A-Za-z0-9]{16}_[A-Za-z0-9_-]{43}/g, "[bitloops key]"],
  [/\bblc_[A-Za-z0-9]+_[A-Za-z0-9]+_[A-Za-z0-9_-]+/g, "[bitloops key]"],
  [/\bbl_[A-Za-z0-9]+_[A-Za-z0-9]+_[A-Za-z0-9_-]+/g, "[bitloops key]"],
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
// NAME=value, NAME: "value with spaces", {\"password\": \"...\"}, export TOKEN=\"...\", PASSWORD=ab,cd; never a count.
// The pattern finds only the name and the opening quote; the value is found by one forward scan (scrubAssigned).
// an opening { or [ of a structure (then a quote, a bracket or a space) is a nested value, never a secret itself: its strings
// are scrubbed in their turn (capture_add's "token":{"id":..}, 14 Dec); PASSWORD=[Xq7 still goes
const ASSIGNED = new RegExp(`${AT}(${NAME})((?:${Q})?\\s*[:=]\\s*)(?:(\\\\*)(["'])|((?!\\[[a-z ]+\\])(?![{[](?:["{\\[\\]}]|\\\\"|\\s|$))[^\\s"'\\\\}]+))`, "gi");

// A quoted value ends at the first quote of its kind with exactly as many backslashes before it as its
// opening quote had (an escaped quote inside it has more), or at the line's end (a cut-off line). Any
// length. The scan resumes after each value, so every character is read about once: linear time.
function scrubAssigned(t: string): string {
  let out = "", at = 0;
  ASSIGNED.lastIndex = 0;
  for (let m: RegExpExecArray | null; (m = ASSIGNED.exec(t)); ) {
    const [all, name, sep, esc, q, bare] = m as unknown as [string, string, string, string | undefined, string | undefined, string | undefined];
    if (bare !== undefined) {
      if (!isCount(name, bare)) { out += t.slice(at, m.index) + `${name}${sep}[secret]`; at = m.index + all.length; }
      continue;
    }
    const n = esc!.length, from = m.index + all.length;
    let i = from, stop = -1;
    for (; i < t.length && t[i] !== "\n"; i++) {
      if (t[i] !== q) continue;
      let r = 0;
      while (r < i - from && t[i - 1 - r] === "\\") r++;
      if (r === n) { stop = i - n; break; }
    }
    if (stop < 0) stop = i;
    if (stop > from) { out += t.slice(at, m.index) + `${name}${sep}${esc}${q}[secret]`; at = stop; }
    ASSIGNED.lastIndex = Math.max(ASSIGNED.lastIndex, stop);
  }
  return out + t.slice(at);
}

// Inside a structure under a secret's name (loops-sys 34415): a leaf that looks like a secret goes, a run of 20 or more
// key characters with high entropy, unless it starts with one of our id prefixes. A leaf under a secret's name inside it
// goes by ASSIGNED, and the known shapes by PATTERNS, as everywhere. Hex has 16 symbols (at most 4 bits a character),
// so a hex run's bar is 3.0: 1 in 20 random 40-hex values fell under 3.5, none of 100,000 under 3.0 (loops-review 35155).
const NESTED = new RegExp(`${AT}${NAME}(?:${Q})?\\s*[:=]\\s*(?=[{[](?:["{\\[\\]}]|\\\\"|\\s|$))`, "gi");
const RUN = /[A-Za-z0-9+/=_.-]{20,}/g;
const OUR_ID = /^(?:tok|cap|usr|org|ws|job|rec)_/;
function highEntropy(x: string): boolean {
  if (!/[A-Za-z]/.test(x) || !/[0-9]/.test(x)) return false;
  const n = new Map<string, number>();
  for (const c of x) n.set(c, (n.get(c) ?? 0) + 1);
  let h = 0;
  for (const k of n.values()) h -= (k / x.length) * Math.log2(k / x.length);
  return h >= (/^[0-9a-f]+$/i.test(x) ? 3.0 : 3.5);
}
function scrubNested(t: string): string {
  let out = "", at = 0;
  NESTED.lastIndex = 0;
  for (let m: RegExpExecArray | null; (m = NESTED.exec(t)); ) {
    const from = m.index + m[0].length;
    // ponytail: the structure's end by bracket count to its line's end, quotes not tracked; a bracket inside a string
    // ends it early or late, and the rest is still scrubbed as text by every other rule
    let depth = 0, i = from;
    for (; i < t.length && t[i] !== "\n"; i++) {
      if (t[i] === "{" || t[i] === "[") depth++;
      else if ((t[i] === "}" || t[i] === "]") && --depth === 0) { i++; break; }
    }
    const span = t.slice(from, i).replace(RUN, (x) => (!OUR_ID.test(x) && highEntropy(x) ? "[secret]" : x));
    out += t.slice(at, from) + span;
    at = i;
    NESTED.lastIndex = Math.max(NESTED.lastIndex, i);
  }
  return out + t.slice(at);
}

export function scrub(text: string): string {
  const t = PATTERNS.reduce((acc, [re, to]) => acc.replace(re, to), text);
  return scrubAssigned(scrubNested(t.replace(FLAG, (all, name: string, sep: string, value: string) => (isCount(name, value) ? all : `${name}${sep}[secret]`))));
}

// A JSON line as a tree of tokens with their places in the text, keys in written order, a key given twice
// kept twice: changes are made inside the original text, so every untouched byte (a big number, 1.0) stays.
type Tok = { s: number; e: number };
const MAX_DEPTH = 256;
class TooDeep extends Error {}
// A line nested deeper than this goes whole, as a placeholder: nothing of it is judged, so nothing leaks.
const TOO_DEEP = JSON.stringify({ bitloops_scrub: "line dropped: nested too deep" });
type Node =
  | (Tok & { t: "str"; v: string }) | (Tok & { t: "num" | "lit" })
  | { t: "arr"; items: Node[] } | { t: "obj"; pairs: [Tok & { v: string }, Node][]; dup: boolean };
const TOKEN = /\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}[\]:,])/y;

function tree(body: string): Node {
  let at = 0;
  const next = () => { TOKEN.lastIndex = at; const m = TOKEN.exec(body)!; at = TOKEN.lastIndex; return { s: at - m[1]!.length, e: at, x: m[1]! }; };
  const value = (depth = 0): Node => {
    if (depth > MAX_DEPTH) throw new TooDeep();
    const k = next();
    if (k.x === "{") {
      const pairs: [Tok & { v: string }, Node][] = [], seen = new Set<string>();
      let dup = false;
      for (let c = next(); c.x !== "}"; c = next()) {
        if (c.x === ",") continue;
        const key = { s: c.s, e: c.e, v: JSON.parse(c.x) as string };
        dup ||= seen.has(key.v); seen.add(key.v);
        next(); // the colon
        pairs.push([key, value(depth + 1)]);
      }
      return { t: "obj", pairs, dup };
    }
    if (k.x === "[") {
      const items: Node[] = [];
      for (;;) {
        TOKEN.lastIndex = at; const peek = TOKEN.exec(body)![1];
        if (peek === "]") { next(); return { t: "arr", items }; }
        if (peek === ",") { next(); continue; }
        items.push(value(depth + 1));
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
  let root: Node;
  try { root = tree(body); } catch (e) { if (e instanceof TooDeep) return TOO_DEEP; throw e; }
  const out: [number, number, string][] = [];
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
