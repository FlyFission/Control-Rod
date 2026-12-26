// The environment Control Rod's own long-running programs start with on macOS: the launcher run in
// the background, the control plane, its database and the run daemon.
//
// macOS lets any program read the start-up environment of every other program the same person
// runs, and a sandbox cannot stop it. So on macOS these programs start with only the variables
// they use, never with whatever tokens the shell that started them held. The few secrets Control
// Rod itself needs (an external database's address, a GitHub token) are handed to the control
// plane in a private file in its home folder instead, which it reads once and removes, along with
// the values of the secrets left out, so run logs keep hiding them.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

/** Names the launch whose secrets file the control plane takes (stack-secrets-<launch>.json). */
export const STACK_LAUNCH = "CONTROLROD_STACK_LAUNCH";

/** Every token gh reads, highest precedence first (`gh help environment`); host gh calls get them back. */
export const GITHUB_TOKENS = ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"];

/** Secrets the control plane reads, handed over in the secrets file rather than the environment. */
export const STACK_SECRETS = ["CONTROLROD_DATABASE_URL", "CONTROLROD_DB_READER_URL", "CONTROLROD_DB_WRITER_URL", ...GITHUB_TOKENS];

// What the programs, the agent CLIs the daemon starts and each card's setup step read.
const KEEP = new Set([
  "HOME", "USER", "LOGNAME", "SHELL", "PATH", "LANG", "LANGUAGE", "TZ", "TERM", "TMPDIR", "NO_COLOR", "COLORTERM",
  "FORCE_COLOR", "CLICOLOR_FORCE", "CI",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
  "CODEX_HOME", "CLAUDE_CONFIG_DIR", "GROK_HOME", "GH_CONFIG_DIR", "GH_HOST", "GIT_CONFIG_GLOBAL", "GNUPGHOME", "SSH_AUTH_SOCK",
  "GOPATH", "GOMODCACHE", "GOCACHE", "GOROOT", "GOPROXY", "GOPRIVATE", "GONOPROXY", "GONOSUMDB", "GONOSUMCHECK",
  "GOSUMDB", "GOINSECURE", "GOFLAGS", "GOTOOLCHAIN", "GOENV", "NVM_DIR",
  "ELECTRON_RUN_AS_NODE",
]);
const KEEP_PREFIXES = ["CONTROLROD_", "LC_", "XDG_", "CARGO_", "RUSTUP_", "UV_", "PNPM_", "NPM_CONFIG_", "BUN_", "MISE_", "ASDF_", "COREPACK_", "VOLTA_"];
// A name kept by its prefix that reads as a secret is still left out (the daemon's setup step uses
// the same words).
const SECRET_WORDS = ["TOKEN", "SECRET", "PASSWORD", "PASSWD", "PASSPHRASE", "AUTH", "CREDENTIAL", "_KEY", "APIKEY", "SESSION", "COOKIE"];
// Names whose values run logs hide: the words above, and every name the control plane's own masking
// reads as a secret (services/api/src/secret-mask.ts, SECRET_ENV_NAME).
const MASK_NAME = /(?:TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIALS?)$/i;
const maskedName = (name) => MASK_NAME.test(name) || SECRET_WORDS.some((w) => name.toUpperCase().includes(w));

function kept(name) {
  if (STACK_SECRETS.includes(name)) return false;
  // Control Rod's own settings are paths, ports and switches (CONTROLROD_SIGNING_KEY_STORE is a path).
  if (name.startsWith("CONTROLROD_")) return true;
  // Named ones are known to hold no secret (SSH_AUTH_SOCK is a socket's path).
  if (KEEP.has(name)) return true;
  const up = name.toUpperCase();
  if (!KEEP_PREFIXES.some((p) => up.startsWith(p))) return false;
  return !SECRET_WORDS.some((w) => up.includes(w));
}

/**
 * The environment to start the stack with, and the secrets to hand over beside it. Off macOS the
 * environment is returned whole: there every card runs in its own process namespace and cannot
 * read other programs' environments.
 */
export function stackEnv(env = process.env, platform = process.platform) {
  if (platform !== "darwin") return { env: { ...env }, secrets: {} };
  const secrets = {};
  for (const k of STACK_SECRETS) if (env[k]) secrets[k] = env[k];
  const out = {};
  // The values of left-out secret-named variables go along too, only so run logs still hide them.
  const mask = [];
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (kept(k)) out[k] = v;
    else if (!STACK_SECRETS.includes(k) && maskedName(k) && v.length >= 12) mask.push(v);
  }
  if (mask.length) secrets.mask = mask;
  return { env: out, secrets };
}

/** Each launch's own secrets file, so two launches at once never overwrite each other's. */
export const secretsPath = (home, launch) => join(home, `stack-secrets-${launch}.json`);
const LAUNCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// A launch that stopped before its control plane took its file leaves it; later launches remove it.
const STALE_MS = 10 * 60 * 1000;

/** Removes secrets files that launches left behind (older than ten minutes), and the old shared name. */
export function removeStaleStackSecrets(home, now = Date.now()) {
  let names = [];
  try {
    names = readdirSync(home);
  } catch {
    return;
  }
  for (const name of names) {
    if (name === "stack-secrets.json") rmSync(join(home, name), { force: true });
    else if (/^stack-secrets-.+\.json$/.test(name)) {
      try {
        if (now - statSync(join(home, name)).mtimeMs > STALE_MS) rmSync(join(home, name), { force: true });
      } catch {
        // Gone already.
      }
    }
  }
}

/** Writes a launch's secrets file for the control plane to pick up (nothing when there are none). */
export function writeStackSecrets(home, launch, secrets) {
  if (!secrets || Object.keys(secrets).length === 0) return;
  // On a first start nothing has made the home yet.
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const path = secretsPath(home, launch);
  const tmp = `${path}.tmp.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(secrets), { mode: 0o600 });
  renameSync(tmp, path);
}

/** Reads and removes a launch's secrets file; {} when there is none. */
export function takeStackSecrets(home, launch) {
  if (!LAUNCH_ID.test(launch ?? "")) return {};
  const path = secretsPath(home, launch);
  try {
    const got = JSON.parse(readFileSync(path, "utf8"));
    return got && typeof got === "object" ? got : {};
  } catch {
    return {};
  } finally {
    rmSync(path, { force: true });
  }
}

/**
 * The environment to start the stack with on this machine; on macOS its secrets are written for the
 * control plane to pick up, and a named external database is marked (its address is not in it).
 */
export function stackStartEnv(home, env = process.env, platform = process.platform) {
  const { env: out, secrets } = stackEnv(env, platform);
  if (platform !== "darwin") return out;
  // A launcher started by a launch that already handed its secrets over (it has that launch's id and
  // a clean environment) leaves them for the control plane.
  if (Object.keys(secrets).length === 0 && env[STACK_LAUNCH]) return out;
  // A new launch: its own id, so the control plane never takes a file an earlier launch left behind.
  const launch = randomUUID();
  removeStaleStackSecrets(home);
  writeStackSecrets(home, launch, secrets);
  out[STACK_LAUNCH] = launch;
  if (secrets.CONTROLROD_DATABASE_URL) out.CONTROLROD_EXTERNAL_DATABASE = "1";
  return out;
}
