/**
 * Secret detection over raw turn text.
 *
 * A finding NEVER carries the matched value: only the pattern kind, the
 * turn id, the byte offset and the length. `redactText` replaces every
 * match with a placeholder so snippets printed elsewhere (serve
 * simulation, reports) cannot leak a secret either.
 */

export interface SecretHit {
  kind: string;
  offset: number;
  length: number;
}

interface Pattern {
  kind: string;
  re: RegExp;
}

const PATTERNS: Pattern[] = [
  { kind: "anthropic-key", re: /sk-ant-[A-Za-z0-9_-]{10,}/g },
  { kind: "openai-key", re: /sk-[A-Za-z0-9]{20,}/g },
  { kind: "github-pat", re: /ghp_[A-Za-z0-9]{20,}/g },
  { kind: "github-oauth", re: /gho_[A-Za-z0-9]{20,}/g },
  { kind: "github-user-token", re: /ghu_[A-Za-z0-9]{20,}/g },
  { kind: "github-server-token", re: /ghs_[A-Za-z0-9]{20,}/g },
  { kind: "github-refresh-token", re: /ghr_[A-Za-z0-9]{20,}/g },
  { kind: "github-fine-grained-pat", re: /github_pat_[A-Za-z0-9_]{20,}/g },
  { kind: "aws-access-key", re: /AKIA[0-9A-Z]{16}/g },
  { kind: "slack-token", re: /xox[baprs]-[A-Za-z0-9-]{10,}/g },
  { kind: "stripe-live-key", re: /sk_live_[A-Za-z0-9]{16,}/g },
  { kind: "stripe-restricted-key", re: /rk_live_[A-Za-z0-9]{16,}/g },
  { kind: "google-api-key", re: /AIza[0-9A-Za-z_-]{35}/g },
  { kind: "huggingface-token", re: /hf_[A-Za-z0-9]{20,}/g },
  { kind: "npm-token", re: /npm_[A-Za-z0-9]{20,}/g },
  {
    kind: "private-key",
    re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
  {
    kind: "credential-url",
    re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s@/]+@[^\s/]+/gi,
  },
  {
    kind: "authorization-header",
    re: /Authorization:\s*(?:Bearer|Basic)\s+\S+/gi,
  },
];

const SECRET_WORDS =
  /(token|secret|key|password|passwd|credential|auth|bearer)/i;
const HOST_LIKE = /[a-z0-9-]+\.[a-z]{2,}/i;
const TOKEN_CHARS = /[A-Za-z0-9_\-+/=]{24,}/g;

/** Shannon entropy in bits per character. */
export function shannonEntropy(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / s.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function hasMixedCharset(s: string): boolean {
  let classes = 0;
  if (/[a-z]/.test(s)) classes += 1;
  if (/[A-Z]/.test(s)) classes += 1;
  if (/[0-9]/.test(s)) classes += 1;
  if (/[^A-Za-z0-9]/.test(s)) classes += 1;
  return classes >= 2;
}

/**
 * High-entropy strings are only flagged with a context gate: the token
 * must sit within 80 characters of a secret keyword or a host-like token.
 * A bare random-looking string in prose is not evidence of a secret.
 */
function scanHighEntropy(
  text: string,
  taken: Array<[number, number]>,
): SecretHit[] {
  const hits: SecretHit[] = [];
  for (const m of text.matchAll(TOKEN_CHARS)) {
    const token = m[0];
    const offset = m.index ?? 0;
    if (token.length < 24) continue;
    if (taken.some(([s, e]) => offset < e && offset + token.length > s))
      continue;
    if (shannonEntropy(token) < 4.5) continue;
    if (!hasMixedCharset(token)) continue;
    const window = text.slice(
      Math.max(0, offset - 80),
      offset + token.length + 80,
    );
    if (!SECRET_WORDS.test(window) && !HOST_LIKE.test(window)) continue;
    hits.push({ kind: "high-entropy", offset, length: token.length });
  }
  return hits;
}

/** Find every secret in `text`. The matched values are never returned. */
export function scanText(text: string): SecretHit[] {
  const hits: SecretHit[] = [];
  const taken: Array<[number, number]> = [];
  for (const { kind, re } of PATTERNS) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const offset = m.index ?? 0;
      const length = m[0].length;
      if (taken.some(([s, e]) => offset < e && offset + length > s)) continue;
      taken.push([offset, offset + length]);
      hits.push({ kind, offset, length });
    }
  }
  hits.push(...scanHighEntropy(text, taken));
  hits.sort((a, b) => a.offset - b.offset);
  return hits;
}

/**
 * Replace every secret in `text` with a placeholder that names the kind
 * but keeps no part of the value. Safe to print in reports and snippets.
 */
export function redactText(text: string): string {
  const hits = scanText(text);
  if (hits.length === 0) return text;
  let out = "";
  let pos = 0;
  for (const hit of hits) {
    out += text.slice(pos, hit.offset);
    out += `[REDACTED:${hit.kind}]`;
    pos = hit.offset + hit.length;
  }
  out += text.slice(pos);
  return out;
}
