import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { secretsPath, stackEnv, stackStartEnv, takeStackSecrets } from "../lib/stack-env.mjs";

const shell = {
  HOME: "/Users/me",
  PATH: "/usr/bin:/bin",
  LANG: "en_US.UTF-8",
  LC_ALL: "en_US.UTF-8",
  HTTPS_PROXY: "http://proxy:3128",
  SSH_AUTH_SOCK: "/tmp/agent.sock",
  CONTROLROD_HOME: "/Users/me/.controlrod",
  CONTROLROD_SIGNING_KEY_STORE: "/Users/me/.controlrod/keys",
  CONTROLROD_DATABASE_URL: "postgres://app:hunter2hunter2@127.0.0.1:5432/app",
  GH_TOKEN: "ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  GITHUB_TOKEN: "ghp_ffffffffffffffffffffffffffffffffffff",
  GH_CONFIG_DIR: "/Users/me/.config/gh-work",
  ANTHROPIC_API_KEY: "sk-ant-api03-bbbbbbbbbbbbbbbbbbbb",
  CLAUDE_CODE_OAUTH_TOKEN: "oauth-cccccccccccccccccccc",
  AWS_SECRET_ACCESS_KEY: "dddddddddddddddddddddddd",
  NPM_CONFIG__AUTHTOKEN: "eeeeeeeeeeeeeeeeeeee",
  BACKUP_PASSPHRASE: "correct horse battery staple",
  SOME_TOOL_SETTING: "x",
};

test("on macOS the stack starts with only what it uses, and no secret", () => {
  const { env, secrets } = stackEnv(shell, "darwin");
  assert.deepEqual(Object.keys(env).sort(), [
    "CONTROLROD_HOME", "CONTROLROD_SIGNING_KEY_STORE", "GH_CONFIG_DIR", "HOME", "HTTPS_PROXY", "LANG", "LC_ALL", "PATH", "SSH_AUTH_SOCK",
  ]);
  for (const v of Object.values(env)) assert.ok(!/hunter2|ghp_|ffff|sk-ant|oauth-|dddd|eeee/.test(v));
  // What the control plane needs is handed over beside it; the rest only so run logs hide it.
  assert.equal(secrets.CONTROLROD_DATABASE_URL, shell.CONTROLROD_DATABASE_URL);
  assert.equal(secrets.GH_TOKEN, shell.GH_TOKEN);
  assert.equal(secrets.GITHUB_TOKEN, shell.GITHUB_TOKEN);
  assert.deepEqual([...secrets.mask].sort(), [shell.ANTHROPIC_API_KEY, shell.AWS_SECRET_ACCESS_KEY, shell.BACKUP_PASSPHRASE, shell.CLAUDE_CODE_OAUTH_TOKEN, shell.NPM_CONFIG__AUTHTOKEN].sort());
});

test("off macOS the environment is unchanged and nothing is handed over", () => {
  for (const p of ["linux", "win32"]) {
    const { env, secrets } = stackEnv(shell, p);
    assert.deepEqual(env, shell);
    assert.deepEqual(secrets, {});
  }
});

test("the secrets file is private, marks an external database, and is gone once taken", () => {
  const base = mkdtempSync(join(tmpdir(), "stack-env-"));
  // A first start: the home does not exist yet.
  const home = join(base, "home");
  try {
    const env = stackStartEnv(home, shell, "darwin");
    assert.equal(env.CONTROLROD_EXTERNAL_DATABASE, "1");
    assert.equal(env.CONTROLROD_DATABASE_URL, undefined);
    assert.equal(statSync(secretsPath(home)).mode & 0o777, 0o600);
    assert.equal(JSON.parse(readFileSync(secretsPath(home), "utf8")).GH_TOKEN, shell.GH_TOKEN);
    // The launcher that launch starts, with the clean environment, leaves it and keeps the launch id.
    const hop = stackStartEnv(home, env, "darwin");
    assert.equal(hop.CONTROLROD_STACK_LAUNCH, env.CONTROLROD_STACK_LAUNCH);
    const taken = takeStackSecrets(home);
    assert.equal(taken.GH_TOKEN, shell.GH_TOKEN);
    assert.equal(taken.CONTROLROD_STACK_LAUNCH, env.CONTROLROD_STACK_LAUNCH);
    assert.equal(existsSync(secretsPath(home)), false);
    assert.deepEqual(takeStackSecrets(home), {});
    // A launch that stopped before the control plane took its file, then a new launch with no secrets:
    // the new launch removes the old file.
    stackStartEnv(home, shell, "darwin");
    const fresh = stackStartEnv(home, { HOME: "/Users/me", PATH: "/usr/bin" }, "darwin");
    assert.equal(existsSync(secretsPath(home)), false);
    assert.ok(fresh.CONTROLROD_STACK_LAUNCH);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
