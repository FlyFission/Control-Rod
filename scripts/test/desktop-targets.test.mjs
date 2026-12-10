import assert from "node:assert/strict";
import { test } from "node:test";
import { builderTargets } from "../lib/desktop-targets.mjs";

test("each OS builds its own installers", () => {
  assert.deepEqual(builderTargets("darwin"), ["--mac", "dmg"]);
  assert.deepEqual(builderTargets("win32"), ["--win", "nsis"]);
  assert.deepEqual(builderTargets("linux"), ["--linux", "AppImage", "deb"]);
  assert.throws(() => builderTargets("freebsd"), /No desktop installer for freebsd/);
});
