// `controlrod folders`: the Repo folders file, edited from a terminal with the same entry rules as the app.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addFolder, FolderError, listFolders, removeFolder } from "../lib/folders.mjs";

const tmp = (n) => realpathSync(mkdtempSync(join(tmpdir(), `cr-${n}-`)));
function setup() {
  const crHome = tmp("crhome");
  const userHome = tmp("home");
  const drive = tmp("drive");
  return { crHome, userHome, drive, opts: { userHome } };
}
const file = (crHome) => JSON.parse(readFileSync(join(crHome, "repo-folders.json"), "utf8"));

test("adds a linked folder by its real path", () => {
  const { crHome, userHome, drive, opts } = setup();
  mkdirSync(join(drive, "repos"));
  mkdirSync(join(userHome, "dev"));
  symlinkSync(join(drive, "repos"), join(userHome, "dev", "repos"));
  const typed = join(userHome, "dev", "repos");
  const r = addFolder(crHome, typed, opts);
  assert.equal(r.real, join(drive, "repos"));
  assert.deepEqual(file(crHome), { version: 1, folders: [{ typed, real: join(drive, "repos") }] });
  addFolder(crHome, typed, opts);
  assert.equal(file(crHome).folders.length, 1, "the same folder is kept once");
  assert.deepEqual(listFolders(crHome), [{ typed, real: join(drive, "repos"), available: true }]);
});

test("refuses system, home and hidden folders", () => {
  const { crHome, userHome, drive, opts } = setup();
  mkdirSync(join(userHome, ".config"));
  mkdirSync(join(drive, ".hidden"));
  for (const p of ["/", "/etc", "/usr/local", "/Library", "/library", userHome, "/private/etc", join(userHome, ".config"), join(drive, ".hidden"), join(drive, "missing"), join(drive, "..")]) {
    assert.throws(() => addFolder(crHome, p, opts), FolderError, p);
  }
  assert.throws(() => addFolder(crHome, "~other/x", opts), /home folder/);
  assert.throws(() => addFolder(crHome, "", opts), /Type the path/);
  assert.deepEqual(listFolders(crHome), [], "nothing was written");
});

test("removes by typed or real path", () => {
  const { crHome, userHome, drive, opts } = setup();
  mkdirSync(join(drive, "repos"));
  mkdirSync(join(drive, "other"));
  mkdirSync(join(userHome, "dev"));
  symlinkSync(join(drive, "repos"), join(userHome, "dev", "repos"));
  const typed = join(userHome, "dev", "repos");
  addFolder(crHome, typed, opts);
  addFolder(crHome, join(drive, "other"), opts);
  removeFolder(crHome, typed, opts);
  assert.deepEqual(file(crHome).folders.map((f) => f.real), [join(drive, "other")]);
  addFolder(crHome, typed, opts);
  removeFolder(crHome, join(drive, "repos"), opts);
  assert.deepEqual(file(crHome).folders.map((f) => f.real), [join(drive, "other")]);
  assert.throws(() => removeFolder(crHome, join(drive, "nope"), opts), /is not one of your Repo folders/);
});

test("writes the file 0600", () => {
  const { crHome, drive, opts } = setup();
  addFolder(crHome, drive, opts);
  assert.equal(statSync(join(crHome, "repo-folders.json")).mode & 0o777, 0o600);
  assert.equal(statSync(crHome).mode & 0o077, 0, "the folder keeps others out");
});

test("a file that cannot be trusted is never overwritten by add or remove", () => {
  const { crHome, drive, opts } = setup();
  const path = join(crHome, "repo-folders.json");
  const mk = (text, mode = 0o600) => { writeFileSync(path, text, { mode }); chmodSync(path, mode); };
  const keep = JSON.stringify({ version: 1, folders: [{ typed: drive, real: drive }] });
  for (const [what, make] of [
    ["not JSON", () => mk("{oops")],
    ["version 2", () => mk(keep.replace('"version":1', '"version":2'))],
    ["group-writable", () => mk(keep, 0o664)],
    ["too large", () => mk(JSON.stringify({ version: 1, folders: [], pad: "x".repeat(70000) }))],
  ]) {
    make();
    const before = readFileSync(path, "utf8");
    assert.throws(() => addFolder(crHome, drive, opts), /repo-folders\.json can't be used: .*Fix or delete .*, then try again\./, what);
    assert.throws(() => removeFolder(crHome, drive, opts), FolderError, what);
    assert.throws(() => listFolders(crHome), FolderError, what);
    assert.equal(readFileSync(path, "utf8"), before, `${what}: left as it was`);
  }
  const target = join(drive, "real.json");
  writeFileSync(target, keep);
  rmSync(path);
  symlinkSync(target, path);
  assert.throws(() => addFolder(crHome, drive, opts), /plain file/);
  rmSync(path);
  assert.deepEqual(listFolders(crHome), [], "a missing file is simply empty");
});

// #445: `folders add ~/Code/my-repo` said "Added", then every card in that repo was refused, because a
// project lives one level inside a Repo folder. The terminal now refuses it as the app does.
test("refuses a folder that is itself a repository, and names the folder that holds it", () => {
  const { crHome, drive, opts } = setup();
  const repo = join(drive, "my-repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  assert.throws(() => addFolder(crHome, repo, opts), (e) => e instanceof FolderError && e.message.includes("is itself a repository") && e.message.includes(drive));
  assert.equal(listFolders(crHome).length, 0, "nothing was saved");
  addFolder(crHome, drive, opts);
  assert.equal(listFolders(crHome).length, 1, "the folder that holds it is fine");
});
