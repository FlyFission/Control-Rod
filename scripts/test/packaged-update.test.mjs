import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { packagedUpdateText, UBUNTU_INSTALL } from "../lib/packaged-update.mjs";

test("the installed app's update names the newest-installer route, not git", () => {
  const linux = packagedUpdateText("linux");
  assert.match(linux, /sudo apt install -y \/tmp\/control-rod\.deb/);
  assert.doesNotMatch(linux, /\bgit (pull|stash|fetch)|pnpm/);
  assert.match(packagedUpdateText("darwin"), /download/);
});

test("the Ubuntu update command is the one the install guide gives", () => {
  const guide = readFileSync(new URL("../../site/src/content/docs/docs/install-ubuntu.md", import.meta.url), "utf8");
  for (const line of UBUNTU_INSTALL) assert.ok(guide.includes(line), `install-ubuntu.md lacks: ${line}`);
});
