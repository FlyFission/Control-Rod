import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { defaultWorkspaceRoot } from "./repo-paths.js";
import { stackSecret } from "./stack-secrets.js";

const execFileAsync = promisify(execFile);

const SAFE_GIT_ENV_VARS = new Set([
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_SYSTEM",
  "GIT_CONFIG_NOSYSTEM",
  "GIT_SSH_VARIANT",
  "GIT_TERMINAL_PROMPT",
  "GIT_SSL_CAINFO",
  "GIT_SSL_CAPATH",
  "GIT_ALLOW_PROTOCOL",
  "GIT_HTTP_USER_AGENT",
  "GIT_CEILING_DIRECTORIES",
  "GIT_TEST_ASSUME_DIFFERENT_OWNER",
]);

const HOST_GIT_CONFIG_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["core.hooksPath", "/dev/null"],
  ["core.fsmonitor", "false"],
  ["core.sshCommand", "ssh -o BatchMode=yes"],
  ["core.askPass", ""],
  ["credential.helper", ""],
  ["core.pager", "cat"],
  ["protocol.ext.allow", "never"],
  ["protocol.file.allow", "user"],
  ["submodule.recurse", "false"],
  ["fetch.recurseSubmodules", "false"],
  ["merge.verifySignatures", "false"],
  ["commit.gpgsign", "false"],
  ["tag.gpgsign", "false"],
  ["remote.origin.uploadpack", "git-upload-pack"],
  ["remote.origin.receivepack", "git-receive-pack"],
  ["remote.origin.proxy", ""],
];

/**
 * Hardcoded git `-c` overrides passed to host `git` invocations so untrusted repository configs
 * cannot enable hooks, fsmonitor daemons, external protocols, submodules, or commit signing.
 */
export const HOST_GIT_ARGS: readonly string[] = HOST_GIT_CONFIG_PAIRS.flatMap(([k, v]) => ["-c", `${k}=${v}`]);

const GH_NETWORK_ALLOWLIST_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["protocol.allow", "never"],
  ["protocol.http.allow", "always"],
  ["protocol.https.allow", "always"],
  ["protocol.ssh.allow", "always"],
  ["protocol.git.allow", "always"],
];

/**
 * Builds a sanitized environment for host `git` / `gh` calls by stripping unsafe `GIT_*`
 * overrides (e.g. `GIT_DIR`, `GIT_INDEX_FILE`), disabling interactive prompts, and setting
 * `GIT_CEILING_DIRECTORIES` so git never walks up into `$HOME` or `workspaceRoot`.
 */
export function hostGitEnv(
  ceilingDirOrExtra?: string | Record<string, string>,
  extraEnv?: Record<string, string>,
): NodeJS.ProcessEnv {
  const ceilingDir = typeof ceilingDirOrExtra === "string" ? ceilingDirOrExtra : undefined;
  const mergedExtra =
    typeof ceilingDirOrExtra === "object" && ceilingDirOrExtra !== null ? ceilingDirOrExtra : extraEnv;
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith("GIT_") && !SAFE_GIT_ENV_VARS.has(key)) continue;
    env[key] = value;
  }
  // On macOS the launcher hands gh's tokens over beside the environment (stack-secrets.ts); host git and
  // gh still get it, as they did when it was inherited.
  for (const name of ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"]) {
    const token = stackSecret(name);
    if (token && !env[name]) env[name] = token;
  }
  delete env.SSH_ASKPASS;
  env.SSH_ASKPASS_REQUIRE = "never";
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_CEILING_DIRECTORIES = ceilingDir ?? defaultWorkspaceRoot();
  if (mergedExtra) {
    for (const [k, v] of Object.entries(mergedExtra)) {
      env[k] = v;
    }
  }
  return env;
}

export function pairsToGitConfigEnv(pairs: ReadonlyArray<readonly [string, string]>): Record<string, string> {
  const env: Record<string, string> = {
    GIT_CONFIG_COUNT: String(pairs.length),
  };
  pairs.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = key;
    env[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return env;
}

/**
 * Injects transient `GIT_CONFIG_COUNT`/`KEY_i`/`VALUE_i` environment pairs so subprocesses like
 * `gh repo clone` inherit hardened git config without mutating the cloned repository's `.git/config`.
 */
function gitConfigEnv(
  pairs: ReadonlyArray<readonly [string, string]>,
  baseEnv: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  return { ...baseEnv, ...pairsToGitConfigEnv(pairs) };
}

/** The most text one git or gh call may print. Past it the call stops and gives a plain refusal. */
const GIT_OUTPUT_LIMIT = 16 * 1024 * 1024;

interface GitOptions {
  cwd?: string | undefined;
  timeout?: number | undefined;
  workspaceRoot?: string | undefined;
  extraEnv?: Record<string, string> | undefined;
}

export async function git(args: string[], options: GitOptions = {}): Promise<string> {
  const { cwd, timeout = 25_000, workspaceRoot, extraEnv } = options;
  const ceilingDir = workspaceRoot ?? defaultWorkspaceRoot();
  const { stdout } = await execFileAsync("git", [...HOST_GIT_ARGS, ...args], {
    ...(cwd ? { cwd } : {}),
    timeout,
    maxBuffer: GIT_OUTPUT_LIMIT,
    env: hostGitEnv(ceilingDir, extraEnv),
  });
  return stdout.trim();
}

export async function gitWithBytes(args: string[], options: GitOptions & { input?: Buffer } = {}): Promise<Buffer> {
  const { cwd, timeout = 25_000, workspaceRoot, extraEnv, input } = options;
  const ceilingDir = workspaceRoot ?? defaultWorkspaceRoot();
  return new Promise<Buffer>((resolvePromise, rejectPromise) => {
    const child = execFile(
      "git",
      [...HOST_GIT_ARGS, ...args],
      {
        ...(cwd ? { cwd } : {}),
        timeout,
        encoding: "buffer",
        maxBuffer: 32 * 1024 * 1024,
        env: hostGitEnv(ceilingDir, extraEnv),
      },
      (err, stdout) => {
        if (err) rejectPromise(err);
        else resolvePromise(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout));
      },
    );
    if (input !== undefined) {
      child.stdin?.end(input);
    } else {
      child.stdin?.end();
    }
  });
}

interface GhOptions {
  timeout?: number | undefined;
  extraConfigPairs?: ReadonlyArray<readonly [string, string]> | undefined;
  ceilingDir?: string | undefined;
  /** Pins gh to this host, whatever GH_HOST says. */
  host?: string | undefined;
}

export async function gh(args: string[], options: GhOptions = {}): Promise<string> {
  const { timeout = 10_000, extraConfigPairs = [], ceilingDir, host } = options;
  const env = gitConfigEnv(
    [...HOST_GIT_CONFIG_PAIRS, ...GH_NETWORK_ALLOWLIST_PAIRS, ...extraConfigPairs],
    hostGitEnv(ceilingDir),
  );
  if (host) {
    env.GH_HOST = host;
    delete env.GH_REPO;
    delete env.GH_ENTERPRISE_TOKEN;
    delete env.GITHUB_ENTERPRISE_TOKEN;
  }
  const { stdout } = await execFileAsync("gh", args, { timeout, maxBuffer: GIT_OUTPUT_LIMIT, env });
  return stdout.trim();
}

export async function getOriginRemoteUrl(cwd: string, workspaceRoot: string): Promise<string> {
  return git(["remote", "get-url", "origin"], { cwd, workspaceRoot }).catch(() => "");
}
