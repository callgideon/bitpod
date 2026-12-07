// Secrets out of text before it reaches raw, where nothing is ever deleted.
// Shared by the copy job (our transcripts) and the upload hook (U12).
// ponytail: a fixed pattern list; extend it as new secret shapes are seen.
const PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[private key]"],
  [/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, "[aws key id]"],
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g, "[api key]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "[github token]"],
  [/\bxox[abpr]-[A-Za-z0-9-]{10,}\b/g, "[slack token]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[jwt]"],
  [/\b(Bearer)\s+[A-Za-z0-9._~+/-]{16,}=*/gi, "$1 [token]"],
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@"']+:)[^\s@"']+@/gi, "$1[password]@"],
  [/\b(password|passwd|secret|api[_-]?key|access[_-]?token)(["']?\s*[:=]\s*["']?)[^\s"',}]{4,}/gi, "$1$2[secret]"],
];

export function scrub(text: string): string {
  return PATTERNS.reduce((t, [re, to]) => t.replace(re, to), text);
}
