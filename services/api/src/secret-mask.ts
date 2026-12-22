/**
 * Finds secrets in text an agent produced, so run logs never store them and accepted work that
 * holds one never leaves the machine (change record secret-guard).
 *
 * Three kinds of evidence, strongest first:
 * 1. Exact values: the secret-named variables of this process's own environment (GH_TOKEN, an API
 *    key...). Matching the value itself has no false positives.
 * 2. Token formats vendors publish (a fixed prefix plus a fixed alphabet and length) and private-key
 *    blocks. Written here from the vendors' public descriptions; no code was copied.
 * 3. A secret-named setting given a value (`API_KEY=...`, `"password": "..."`), and credentials in a
 *    URL or an Authorization header. Used for logs only: logs are safe to over-mask, pushes are not
 *    worth refusing over a guess.
 *
 * Masking keeps a recognizable prefix (`ghp_`, `sk-ant-`) so a reader still knows which kind of
 * secret was there. It never shortens a log line to nothing and never touches digests or ids.
 */
import { handedSecretValues } from "./stack-secrets.js";

/** What replaces a secret. Plain words, so a reader knows nothing broke. */
export const HIDDEN = "[secret hidden]";

/**
 * Where a token may start: not inside a word, or right after a JSON escape such as `\n` (in
 * JSON text the `n` of `\n` is a letter, so a plain word boundary would miss the token).
 */
const START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrtbf]))`;
const ts = (body: string) => new RegExp(START + body, "g");

/** Token formats with a published prefix. `keep` is how much of the match stays visible. */
const TOKEN_FORMATS: { name: string; re: RegExp; keep: number }[] = [
  { name: "GitHub token", re: ts(String.raw`(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255}\b`), keep: 4 },
  { name: "GitHub token", re: ts(String.raw`github_pat_[A-Za-z0-9_]{60,255}\b`), keep: 11 },
  { name: "Anthropic key", re: ts(String.raw`sk-ant-[A-Za-z0-9_-]{20,}`), keep: 7 },
  { name: "OpenAI key", re: ts(String.raw`sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}`), keep: 3 },
  { name: "xAI key", re: ts(String.raw`xai-[A-Za-z0-9]{40,}\b`), keep: 4 },
  { name: "AWS access key", re: ts(String.raw`(?:AKIA|ASIA)[0-9A-Z]{16}\b`), keep: 4 },
  { name: "Google API key", re: ts(String.raw`AIza[0-9A-Za-z_-]{35}\b`), keep: 4 },
  { name: "Slack token", re: ts(String.raw`xox[abeoprs]-[A-Za-z0-9-]{10,}`), keep: 5 },
  { name: "Stripe key", re: ts(String.raw`(?:sk|rk)_live_[A-Za-z0-9]{20,}\b`), keep: 8 },
  { name: "GitLab token", re: ts(String.raw`glpat-[A-Za-z0-9_-]{20,}\b`), keep: 6 },
  { name: "npm token", re: ts(String.raw`npm_[A-Za-z0-9]{36}\b`), keep: 4 },
  { name: "Hugging Face token", re: ts(String.raw`hf_[A-Za-z0-9]{34,}\b`), keep: 3 },
  { name: "JSON web token", re: ts(String.raw`eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}`), keep: 3 },
];

/**
 * A private key block. Logs often carry text as JSON, where line breaks are the two characters
 * `\n`, so the block is matched across real and escaped breaks alike. A block with no end on this
 * line is hidden to the end of the text it is in.
 */
const PRIVATE_KEY = /-----BEGIN ((?:[A-Z0-9]+ )*)PRIVATE KEY( BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g;

/** A setting whose name says it holds a secret, given a value: NAME=value, NAME: value, "name": "value". */
const SECRET_SETTING = new RegExp(
  // The name starts where no name character comes before it (or after a JSON escape), so a long
  // run of name characters is tried once, not from every position in it, and the name is bounded.
  String.raw`(?:(?<![A-Za-z0-9_.-])|(?<=\\[nrtbf]))(["']?[A-Za-z0-9_.-]{0,64}?(?:TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|AUTH_?KEY|CLIENT_?SECRET|CREDENTIALS?)\\?["']?\s{0,8}(?:=|:)\s{0,8}\\?["']?)([^\s"'\\,;}{)(\[\]]{8,})(?=[\s"'\\,;}{)\]]|$)`,
  "gi",
);

/** Credentials inside a URL: scheme://user:password@host. */
const URL_CREDENTIALS = /(?<![A-Za-z0-9+.-])([a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@"']{1,256}:)([^\s@/"']{3,256})(@)/gi;

/** An Authorization header's credential. */
const AUTH_HEADER = /\b((?:authorization|proxy-authorization)["']?\s*[:=]\s*["']?(?:bearer|basic|token)\s+)([A-Za-z0-9._~+/=-]{8,})/gi;

/**
 * A setting's value that reads as code, not a secret: a member path (`process.env.TOKEN`) or a
 * plain short name (`accessToken`). A secret has a digit or a symbol in it, or is long.
 */
function looksLikeCode(v: string): boolean {
  if (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(v)) return true;
  if (/^[a-z]+(?:[A-Z][a-z]+)+$/.test(v)) return true;
  return /^[A-Za-z_]+$/.test(v) && v.length < 16;
}

/** Values that name a placeholder, not a secret. */
function placeholder(v: string): boolean {
  return /^(?:\d+|true|false|null|undefined|none|redacted|changeme|example|placeholder)$/i.test(v)
    || /^[$<%{]/.test(v)
    || /^[x*•.\-_]+$/i.test(v)
    || v.includes(HIDDEN)
    || /^(?:your|my|<)[-_]/i.test(v);
}

/** Environment names that hold secrets, by their own words. */
const SECRET_ENV_NAME = /(?:TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIALS?)$/i;

/** This process's secret-named environment values, longest first so a value inside another is still found. */
export function environmentSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  const out = new Set<string>();
  // On macOS the launcher hands secrets over beside the environment (stack-secrets.ts).
  if (env === process.env) for (const v of handedSecretValues()) if (v.length >= 12 && !placeholder(v)) out.add(v);
  for (const [k, v] of Object.entries(env)) {
    if (!v || v.length < 12 || !SECRET_ENV_NAME.test(k) || placeholder(v)) continue;
    // A variable that names where a secret lives (GOOGLE_APPLICATION_CREDENTIALS=/home/me/key.json) holds a path, not the secret.
    if (/^(?:\/|~\/|\.\.?\/|[A-Za-z]:[\\/])/.test(v)) continue;
    out.add(v);
  }
  return [...out].sort((a, b) => b.length - a.length);
}

export interface MaskOptions {
  /** Exact secret values to hide. Defaults to this process's secret-named environment, read on each call: pass it once for a batch. */
  known?: string[] | undefined;
}

/** The text with every secret it shows hidden. Text with no secret comes back unchanged (the same string). */
export function maskSecrets(text: string, options: MaskOptions = {}): string {
  if (text.length < 8) return text;
  let out = text;
  for (const value of options.known ?? environmentSecrets()) {
    if (out.includes(value)) out = out.split(value).join(HIDDEN);
  }
  out = out.replace(PRIVATE_KEY, (_m, kind: string) => `-----BEGIN ${kind}PRIVATE KEY----- ${HIDDEN}`);
  for (const f of TOKEN_FORMATS) out = out.replace(f.re, (m) => m.slice(0, f.keep) + HIDDEN);
  out = out.replace(AUTH_HEADER, (_m, head: string) => head + HIDDEN);
  out = out.replace(URL_CREDENTIALS, (_m, head: string, _v: string, at: string) => head + HIDDEN + at);
  out = out.replace(SECRET_SETTING, (m, head: string, value: string) => (placeholder(value) || looksLikeCode(value) ? m : head + HIDDEN));
  return out;
}

/** A line that can only be part of a private key's body: base64, a PEM header such as `Proc-Type: 4,ENCRYPTED`, or a body line already hidden. */
const KEY_BODY_LINE = /^\s*(?:[A-Za-z0-9+/=]*|[A-Za-z-]{2,30}: [^\s]*|\[secret hidden\])\s*$/;
const KEY_BEGIN = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_END = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;

/** Whether log lines that come after these are still inside a private key that began and has not ended. */
export function openKeyAfter(lines: readonly string[], open = false): boolean {
  for (const line of lines) {
    const begin = line.search(KEY_BEGIN);
    const end = line.search(KEY_END);
    if (begin >= 0 && begin > end) open = true;
    else if (end >= 0) open = false;
    else if (open && !KEY_BODY_LINE.test(line)) open = false;
  }
  return open;
}

/**
 * Log lines masked one after another, so a private key printed over many lines (`cat key.pem`) is
 * hidden whole: after a BEGIN line with no END on it, key body lines are hidden until the END line
 * or the first line that cannot be part of a key. `open` says a key began in lines stored earlier.
 */
export function maskLines(lines: readonly string[], options: MaskOptions & { open?: boolean } = {}): string[] {
  const known = options.known ?? environmentSecrets();
  let open = options.open ?? false;
  return lines.map((line) => {
    if (open) {
      if (KEY_END.test(line) && !KEY_BEGIN.test(line)) {
        open = false;
        return line.replace(/^[\s\S]*?(-----END )/, `${HIDDEN} $1`);
      }
      if (KEY_BODY_LINE.test(line)) return line.trim() === "" ? line : HIDDEN;
      open = false;
    }
    open = openKeyAfter([line]);
    return maskSecrets(line, { known });
  });
}

/** Every string inside a JSON value masked, none made longer; keys, numbers and structure stay as they are. */
export function maskSecretsDeep<T>(value: T, options: MaskOptions = {}): T {
  if (!options.known) options = { ...options, known: environmentSecrets() };
  if (typeof value === "string") {
    // Never longer than before, so a field that fit its schema's length limit still fits.
    const m = maskSecrets(value, options);
    return (m.length > value.length ? m.slice(0, value.length) : m) as T;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((v) => {
      const m = maskSecretsDeep(v, options);
      if (m !== v) changed = true;
      return m;
    });
    return (changed ? next : value) as T;
  }
  if (value && typeof value === "object") {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      // Digests and ids are evidence: they are never rewritten.
      const m = /digest|sha256|^id$|_id$/i.test(k) ? v : maskSecretsDeep(v, options);
      if (m !== v) changed = true;
      next[k] = m;
    }
    return (changed ? next : value) as T;
  }
  return value;
}

/** A secret found in content, by kind only. The secret itself is never repeated. */
export interface SecretFinding {
  kind: string;
}

/**
 * High-confidence secrets in content that is about to leave the machine: exact environment values,
 * vendor token formats and private keys. A secret-named setting alone is not a finding here.
 */
export function findSecrets(text: string, options: MaskOptions = {}): SecretFinding[] {
  const found: SecretFinding[] = [];
  for (const value of options.known ?? environmentSecrets()) {
    if (text.includes(value)) found.push({ kind: "a secret from this computer's environment" });
  }
  if (new RegExp(PRIVATE_KEY.source).test(text)) found.push({ kind: "a private key" });
  for (const f of TOKEN_FORMATS) {
    if (new RegExp(f.re.source).test(text)) found.push({ kind: `a ${f.name}` });
  }
  return found;
}

/**
 * File names that hold secrets by convention, whatever is in them. Example and template files
 * (`.env.example`, `.env.sample`, `.env.template`) are meant to be shared and pass.
 */
export function secretFileName(path: string): boolean {
  const parts = path.split("/");
  const name = (parts[parts.length - 1] ?? "").toLowerCase();
  const parent = (parts[parts.length - 2] ?? "").toLowerCase();
  if (name === ".env" || name.startsWith(".env.") || name.endsWith(".env")) {
    return !/(?:^|[.-])(?:example|sample|template|dist|defaults?|schema)(?:$|\.)/.test(name);
  }
  if (/^id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$/.test(name)) return true;
  if (/\.(?:p12|pfx|jks|keystore|kdbx|ppk)$/.test(name)) return true;
  if (/\.key$/.test(name) && !name.endsWith(".pub.key")) return true;
  if ([".netrc", "_netrc", ".git-credentials", ".pypirc", ".htpasswd"].includes(name)) return true;
  if (parent === ".aws" && name === "credentials") return true;
  if (parent === ".docker" && name === "config.json") return true;
  return false;
}
