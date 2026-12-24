// scripts/install.sh, the one-line installer: which release it picks and how it refuses. Runs the real
// script with a local releases list (file:// URLs) and a stand-in dpkg, so nothing is installed and
// no network is used. The full install of a built .deb and .dmg is proven in desktop-installers.yml.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { ownerOf } from "../lib/link.mjs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../install.sh");
const linux = process.platform === "linux";

/** A releases list, newest first, with each release's files written under dir/download/<tag>/. */
function fixture(releases) {
  const dir = mkdtempSync(join(tmpdir(), "cr-install-"));
  const list = releases.map(({ tag, files, sums = true }) => {
    const at = join(dir, "download", tag);
    mkdirSync(at, { recursive: true });
    const lines = [];
    for (const name of files) {
      writeFileSync(join(at, name), `installer ${tag} ${name}\n`);
      lines.push(`${createHash("sha256").update(`installer ${tag} ${name}\n`).digest("hex")}  ${name}`);
    }
    if (sums) writeFileSync(join(at, "SHA256SUMS"), `${lines.join("\n")}\n`);
    const names = sums && files.length ? [...files, "SHA256SUMS"] : files;
    return { tag_name: tag, assets: names.map((name) => ({ name, browser_download_url: `file://${at}/${name}` })) };
  });
  writeFileSync(join(dir, "releases.json"), JSON.stringify(list, null, 2));
  // A stand-in dpkg: an amd64 machine with nothing installed. apt-get is never reached in these tests.
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "dpkg"), "#!/bin/sh\necho amd64\n");
  writeFileSync(join(bin, "dpkg-query"), "#!/bin/sh\nexit 1\n");
  writeFileSync(join(bin, "apt-get"), "#!/bin/sh\necho 'apt-get must not run in this test' >&2\nexit 9\n");
  for (const f of ["dpkg", "dpkg-query", "apt-get"]) chmodSync(join(bin, f), 0o755);
  return { dir, bin };
}

function install(fx, env = {}) {
  return spawnSync(process.env.INSTALL_TEST_SH ?? "sh", [SCRIPT], {
    encoding: "utf8",
    env: { PATH: `${fx.bin}:/usr/bin:/bin`, HOME: fx.dir, CONTROLROD_RELEASES_API: `file://${fx.dir}/releases.json`, ...env },
  });
}

test("picks the newest release that has this machine's installer, skipping one still being built", { skip: !linux }, () => {
  const fx = fixture([
    { tag: "v0.4.0", files: [] },
    { tag: "v0.3.0", files: ["Control-Rod-0.3.0-amd64.deb", "Control-Rod-0.3.0-arm64.deb"] },
    { tag: "v0.2.0", files: ["Control-Rod-0.2.0-arm64.dmg"] },
  ]);
  const r = install(fx, { CONTROLROD_CHECK: "1" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Installed: none\. Newest: 0\.3\.0\./);
});

test("skips pre-releases unless one is asked for by name", { skip: !linux }, () => {
  const fx = fixture([
    { tag: "v0.4.0-rc.1", files: ["Control-Rod-0.4.0-rc.1-amd64.deb"] },
    { tag: "v0.3.0", files: ["Control-Rod-0.3.0-amd64.deb"] },
  ]);
  assert.match(install(fx, { CONTROLROD_CHECK: "1" }).stdout, /Newest: 0\.3\.0\./);
  assert.match(install(fx, { CONTROLROD_CHECK: "1", CONTROLROD_VERSION: "v0.4.0-rc.1" }).stdout, /Newest: 0\.4\.0-rc\.1\./);
});

test("says plainly when no release has an installer for this machine", { skip: !linux }, () => {
  const fx = fixture([{ tag: "v0.2.0", files: ["Control-Rod-0.2.0-arm64.dmg"] }]);
  const r = install(fx);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Control Rod was not installed: no release has an installer ending in -amd64\.deb yet\./);
});

test("refuses a download that does not match the release's SHA256SUMS", { skip: !linux }, () => {
  const fx = fixture([{ tag: "v0.3.0", files: ["Control-Rod-0.3.0-amd64.deb"] }]);
  writeFileSync(join(fx.dir, "download", "v0.3.0", "Control-Rod-0.3.0-amd64.deb"), "tampered\n");
  const r = install(fx);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /does not match its checksum/);
  assert.doesNotMatch(r.stderr, /apt-get must not run/);
});

test("passes over a release whose SHA256SUMS is not up yet", { skip: !linux }, () => {
  const fx = fixture([
    { tag: "v0.4.0", files: ["Control-Rod-0.4.0-amd64.deb"], sums: false },
    { tag: "v0.3.0", files: ["Control-Rod-0.3.0-amd64.deb"] },
  ]);
  assert.match(install(fx, { CONTROLROD_CHECK: "1" }).stdout, /Newest: 0\.3\.0\./);
  const only = fixture([{ tag: "v0.4.0", files: ["Control-Rod-0.4.0-amd64.deb"], sums: false }]);
  const r = install(only);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no release has an installer ending in -amd64\.deb yet/);
});

test("the website serves the same installer the repository holds", () => {
  const prep = spawnSync("grep", ["-c", "scripts/install.sh", resolve(dirname(SCRIPT), "../site/prepare-assets.mjs")], { encoding: "utf8" });
  assert.equal(prep.stdout.trim() !== "0", true, "site/prepare-assets.mjs must copy scripts/install.sh to the site");
});

/** A Mac, simulated: stand-ins for uname, hdiutil, ditto and friends, and a .dmg holding a fake app. */
function macFixture() {
  const fx = fixture([{ tag: "v0.3.0", files: ["Control-Rod-0.3.0-arm64.dmg"] }]);
  const app = join(fx.dir, "dmg-contents", "Control Rod.app", "Contents");
  mkdirSync(join(app, "MacOS"), { recursive: true });
  // The fake app answers like the real launcher does under ELECTRON_RUN_AS_NODE.
  writeFileSync(join(app, "MacOS", "Control Rod"), '#!/bin/sh\necho "launcher $ELECTRON_RUN_AS_NODE $CONTROLROD_PACKAGED $*"\n');
  chmodSync(join(app, "MacOS", "Control Rod"), 0o755);
  const stubs = {
    uname: '#!/bin/sh\n[ "$1" = -m ] && echo arm64 || echo Darwin\n',
    sysctl: "#!/bin/sh\necho 0\n",
    // hdiutil attach ... -mountpoint DIR FILE: put the .dmg's contents at DIR.
    hdiutil: `#!/bin/sh\nif [ "$1" = attach ]; then while [ "$1" != -mountpoint ]; do shift; done; cp -R ${JSON.stringify(join(fx.dir, "dmg-contents"))}/. "$2"; fi\n`,
    ditto: '#!/bin/sh\ncp -R "$1" "$2"\n',
    xattr: "#!/bin/sh\n",
    osascript: "#!/bin/sh\n",
    defaults: "#!/bin/sh\nexit 1\n",
  };
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(join(fx.bin, name), body);
    chmodSync(join(fx.bin, name), 0o755);
  }
  mkdirSync(join(fx.dir, "Applications"));
  return fx;
}

test("Mac: installs the app and a controlrod command that runs the app's own launcher", { skip: !linux }, () => {
  const fx = macFixture();
  const env = { CONTROLROD_APP_DIR: join(fx.dir, "Applications"), SHELL: "/bin/zsh" };
  const r = install(fx, env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Control Rod 0\.3\.0 is installed\./);
  assert.match(r.stdout, /Open a new terminal window first/);
  const cmd = join(fx.dir, ".local", "bin", "controlrod");
  const out = spawnSync(cmd, ["--version"], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^launcher 1 1 .*app-runtime\/scripts\/cr\.mjs --version$/m);
  // ~/.local/bin was not on PATH, so one line adds it for new zsh terminals, once.
  install(fx, env);
  const zshrc = readFileSync(join(fx.dir, ".zshrc"), "utf8");
  assert.equal(zshrc.split('export PATH="$HOME/.local/bin:$PATH"').length - 1, 1);
  assert.equal(existsSync(join(fx.dir, "Applications", ".Control Rod.app.installing")), false);
  assert.equal(existsSync(join(fx.dir, "Applications", "Control Rod.app", "Contents", "MacOS", "Control Rod")), true);
  // `pnpm cr link` may later replace the installer's command.
  assert.equal(ownerOf(cmd), "ours");
});

test("Mac: never replaces a controlrod command someone else wrote", { skip: !linux }, () => {
  const fx = macFixture();
  mkdirSync(join(fx.dir, ".local", "bin"), { recursive: true });
  writeFileSync(join(fx.dir, ".local", "bin", "controlrod"), "#!/bin/sh\necho mine\n");
  const r = install(fx, { CONTROLROD_APP_DIR: join(fx.dir, "Applications") });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /already exists and was not written by Control Rod/);
  assert.equal(readFileSync(join(fx.dir, ".local", "bin", "controlrod"), "utf8"), "#!/bin/sh\necho mine\n");
});
