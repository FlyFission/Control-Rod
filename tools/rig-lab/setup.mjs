import { link, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { endpoint, local, selectPeer } from "./endpoint.mjs";
import { benchmark } from "./bench.mjs";
import { summarize } from "./compare.mjs";
import { listPeers } from "./inventory.mjs";
import { recommend } from "./recommend.mjs";

// Publish a fully written file without replacing even a concurrently created
// file or following a chat.json symlink. No backup containing prior settings.
export async function createSettings(home, target, model, api = endpoint(target)) {
  if (target.kind !== "local" || !(await api.models()).includes(model)) throw Error("Check this computer's model again.");
  const settings = { server: "http://127.0.0.1:" + local(target.port).port, model };
  await mkdir(home, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(home, ".rig-"));
  try {
    const tmp = join(dir, "new");
    await writeFile(tmp, JSON.stringify(settings, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    await link(tmp, join(home, "chat.json"));
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export async function setup({ hardware, catalog, ask, say, home, discover = listPeers, connect = endpoint }) {
  say("Control Rod   /   Local models");
  say([hardware.platform, hardware.arch, Math.round(hardware.memoryMiB / 1024) + " GiB RAM",
    ...hardware.accelerators.map(a => a.name)].join(" · "));
  const goal = (await ask("Prefer speed, balance or long context? [f/B/c] ")).trim().toLowerCase();
  const mode = { f:"fast", b:"balanced", "":"balanced", c:"context" }[goal];
  if (typeof mode !== "string") throw Error("Choose f, b or c.");
  const picks = recommend(hardware, mode, catalog);
  if (!picks.length) say("No confident fit in this catalog. You can still check an existing server.");
  for (const item of picks.slice(0, 2)) {
    say(item.name + " · " + item.engine + " · try " + item.context + " tokens");
    say(item.reason + "  " + item.source);
  }

  const choice = (await ask("Check a running server? [L]ocal, [T]ailscale or Enter to finish ")).trim().toLowerCase();
  if (!choice) return;
  let target;
  if (choice === "t") {
    const peers = await discover();
    const available = peers.filter(p => p.id && p.dns && p.online);
    if (!available.length) return say("No online devices with MagicDNS on this account. No device contacted.");
    for (const p of available) say("  " + p.name + " · " + p.dns);
    const name = (await ask("Type one device name to read its model list over HTTPS, or Enter to skip: ")).trim();
    if (!name) return;
    target = selectPeer(peers, name);
  } else if (choice === "l") {
    const fallback = hardware.runtimes.omlx || hardware.platform === "darwin" ? 8000 : 8080;
    const input = await ask("Local port (oMLX 8000, llama.cpp 8080, LM Studio 1234) [" + fallback + "] ");
    target = local(Number(input.trim() || fallback));
  } else throw Error("Choose l or t.");

  const api = connect(target);
  const models = await api.models();
  if (!models.length) return say("No usable model names found. Load one in your server first.");
  models.forEach((m,i) => say("  " + (i+1) + ". " + m));
  if (target.kind === "peer") {
    say("For evaluation only. Nothing was enrolled. No prompt was sent.");
    return;
  }
  const index = Number(await ask("Choose a model for local Chat, or Enter to finish: "));
  if (!index) return;
  const model = models[index-1];
  if (!model) throw Error("Choose a listed model.");
  say("Use a direct server you control. A gateway or helper could forward test prompts to another computer.");
  if ((await ask("Test reply speed with four synthetic prompts first? [y/N] ")).trim().toLowerCase() === "y") {
    say("Checking the first reply and three repeats. Press Ctrl+C to cancel.");
    const result = await benchmark({post:api.post,model,context:512,repeats:3,parallel:1,timeoutMs:30000});
    const summary = summarize(result,512,1,3);
    if (result.failed) {
      say("Test failed (" + result.samples.find(s=>!s.ok).error + "). Kept settings unchanged.");
      return;
    }
    if (!summary) say("Replies matched. No reliable token count was available.");
    else say("Repeated prompt · " + Math.round(summary.repeatTTFTms) + " ms to first text · " +
      (summary.repeatDecodeTps ? "~" + summary.repeatDecodeTps.toFixed(1) + " tokens/s" : "decode rate unavailable") +
      " · at least " + summary.minPromptTokens + " reported input tokens.");
  }
  say("Create chat.json in your Control Rod data folder using " + model + " on port " + target.port + ".");
  say("Confirm processing stays on this computer. Other Chat providers stay available. Choose On this computer in Chat.");
  if ((await ask("Type LOCAL to confirm both and save, or Enter to cancel: ")).trim() !== "LOCAL") return;
  try { await createSettings(home, target, model, api); }
  catch (error) {
    if (error.code === "EEXIST") return say("Kept your existing chat.json. To change it, review the server and model fields manually.");
    throw error;
  }
  say("Restart Control Rod and choose On this computer. Environment overrides still take precedence.");
}
