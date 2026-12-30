import { expect, test } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { setUpMachine, signIn } from "./fixtures.js";
import { installPasskey, SoftPasskey } from "./passkey.js";
import { daemonBinary, startStack } from "./stack.js";

// A real upgrade, exclusively on an ephemeral hosted macOS runner. The default live suites
// must never discover, install or update a developer's own CLI.
const manager = process.env.LIVE_CODEX_MANAGER;
test.skip(!manager, "Only the dedicated macOS job provisions disposable CLIs");

test("clicking Codex Update upgrades the selected macOS installation", async ({ browser, page }) => {
  test.setTimeout(840_000);
  expect(process.platform).toBe("darwin");
  expect(process.env.RUNNER_ENVIRONMENT).toBe("github-hosted");
  expect(["npm", "homebrew"]).toContain(manager);
  const prefix = realpathSync(process.env.CODEX_TEST_PREFIX!);
  const npm = manager === "npm";
  if (npm) expect(prefix).toBe(join(realpathSync(process.env.RUNNER_TEMP!), "codex-npm"));
  else expect(prefix).toBe("/opt/homebrew");

  const stack = await startStack({ name: "codex-update", daemon: false });
  const env: NodeJS.ProcessEnv = {
    HOME: dirname(stack.home), LANG: "en_US.UTF-8",
    PATH: [join(prefix, "bin"), dirname(process.execPath), "/opt/homebrew/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
    CONTROLROD_HOME: stack.home,
    CONTROLROD_API: stack.url.replace("localhost", "127.0.0.1"),
    HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_ANALYTICS: "1",
    ...(npm ? { NPM_CONFIG_PREFIX: prefix } : { HOMEBREW_NO_INSTALL_FROM_API: "1" }),
  };
  const run = (bin: string, ...args: string[]) => execFileSync(bin, args, { env, encoding: "utf8", timeout: 60_000 }).trim();
  const verify = (version: string) => {
    const selected = run("/bin/sh", "-c", "command -v codex");
    expect(selected).toBe(join(prefix, "bin/codex"));
    const target = realpathSync(selected);
    const answer = run("codex", "--version");
    console.log({ manager, selected, target, answer });
    expect(answer).toBe("codex-cli " + version);
    if (npm) {
      const root = realpathSync(run("npm", "root", "--global"));
      expect(root).toBe(join(prefix, "lib/node_modules"));
      expect(target).toBe(join(root, "@openai/codex/bin/codex.js"));
      const inventory = JSON.parse(run("npm", "ls", "--global", "--json", "--depth=0", "@openai/codex"));
      expect(inventory.dependencies["@openai/codex"].version).toBe(version);
    } else {
      expect(target).toContain(join(prefix, "Caskroom/codex", version) + "/");
      expect(run("brew", "list", "--cask", "--versions", "codex")).toBe("codex " + version);
    }
  };

  const daemon = spawn(daemonBinary(), ["daemon"], { env, stdio: ["ignore", "ignore", "pipe"] });
  let log = "";
  daemon.stderr.on("data", (data) => { log += data; });
  try {
    const owner = new SoftPasskey(stack.attestation);
    const setup = await browser.newContext();
    await installPasskey(setup, owner);
    await setUpMachine(await setup.newPage(), stack);
    await setup.close();
    await installPasskey(page.context(), owner);
    // Only the unrelated restart banner is forced. Every agent route hits the live API.
    await page.route("**/update-notice", (route) => route.fulfill({ json: {
      running_commit: "a".repeat(40), checkout_commit: "b".repeat(40), latest_commit: "b".repeat(40), behind: 17,
    } }));
    await signIn(page, stack);
    await page.goto(stack.url + "/inbox");
    const report = async () => {
      const r = await page.request.get(stack.url + "/runtimes");
      expect(r.ok()).toBe(true);
      return r.json();
    };
    const card = page.getByRole("listitem").filter({ has: page.getByText("Codex CLI", { exact: true }) });
    await expect(page.getByRole("region", { name: "Control Rod update" })).toBeVisible();
    await expect(card).toContainText("0.179.0", { timeout: 60_000 });
    const before = await report();
    const offer = before.agent_updates.find((u: { agent: string }) => u.agent === "codex");
    expect(offer.can_update).toBe(true);
    expect(Boolean(offer.npm_global)).toBe(npm);
    expect(offer.latest).toBe("0.180.0");
    const plan = run(daemonBinary(), "agents", "check");
    console.log(plan);
    expect(plan).toContain(npm ? "npm install --global @openai/codex@0.180.0" : prefix + "/bin/brew upgrade --cask codex");
    verify("0.179.0");

    const posts: unknown[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/runtimes/agent-updates")) posts.push(r.postDataJSON());
    });
    const response = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/runtimes/agent-updates"));
    await card.getByRole("button", { name: "Update", exact: true }).click();
    const res = await response;
    expect(res.ok(), await res.text()).toBe(true);
    const { id } = await res.json();
    expect(id).toBeTruthy();
    await expect.poll(async () => {
      const req = (await report()).agent_update_request;
      return req?.id === id && req.state === "done";
    }, { timeout: 690_000, intervals: [1000, 2000] }).toBe(true);
    const result = (await report()).agent_update_request;
    console.log(result);
    expect(result.id).toBe(id);
    expect(result.results).toEqual([expect.objectContaining({ agent: "codex", outcome: "updated", installed: offer.latest })]);
    verify(offer.latest);
    await expect.poll(async () => (await report()).agent_updates?.some((u: { agent: string }) => u.agent === "codex"), { timeout: 30_000 }).toBe(false);
    await expect(page.getByRole("list", { name: "Update results" })).toContainText("Codex CLI updated to " + offer.latest);
    await expect(card).toHaveCount(0);
    expect(posts).toEqual([{ agents: ["codex"] }]);
  } catch (error) {
    console.error(log.split("\n").filter((line) => /update|codex|claim failed/i.test(line)).slice(-20).join("\n"));
    throw error;
  } finally {
    if (daemon.exitCode === null && daemon.signalCode === null) {
      const stopped = once(daemon, "exit");
      daemon.kill("SIGTERM");
      await stopped;
    }
    await stack.stop();
  }
});
