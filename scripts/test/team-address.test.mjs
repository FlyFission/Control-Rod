// The saved team address (docs/team.md): what is accepted, and how a launch applies it.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyTeamAddress, clearTeamAddress, parseTeamAddress, readTeamAddress, saveTeamAddress, teamAddressPath } from "../lib/team-address.mjs";

const home = () => mkdtempSync(join(tmpdir(), "cr-team-"));

test("accepts an HTTPS address and keeps only its origin", () => {
  assert.deepEqual(parseTeamAddress(" https://Studio.example.ts.net/ "), { origin: "https://studio.example.ts.net" });
  assert.deepEqual(parseTeamAddress("https://studio.example.ts.net:8443"), { origin: "https://studio.example.ts.net:8443" });
});

test("refuses what passkeys or the app could not use", () => {
  for (const bad of ["studio.example.ts.net", "http://studio.example.ts.net", "https://me:pw@studio.example.ts.net", "https://studio.example.ts.net/app", "https://studio.example.ts.net/?x=1", "https://localhost:7300", "not a url"]) {
    assert.ok(parseTeamAddress(bad).error, bad);
  }
});

test("saves, reads and clears it in Control Rod's folder, ignoring a file that holds no valid address", () => {
  const h = home();
  assert.equal(readTeamAddress(h), undefined);
  saveTeamAddress(h, "https://studio.example.ts.net");
  assert.equal(readTeamAddress(h), "https://studio.example.ts.net");
  writeFileSync(teamAddressPath(h), "http://studio.example.ts.net\n");
  assert.equal(readTeamAddress(h), undefined);
  saveTeamAddress(h, "https://studio.example.ts.net");
  clearTeamAddress(h);
  assert.equal(readTeamAddress(h), undefined);
});

test("a launch uses the saved address and turns passkeys on, and settings already in the environment win", () => {
  const h = home();
  saveTeamAddress(h, "https://studio.example.ts.net");
  const env = {};
  assert.equal(applyTeamAddress(h, env), "https://studio.example.ts.net");
  assert.deepEqual(env, { CONTROLROD_ORIGIN: "https://studio.example.ts.net", CONTROLROD_PASSKEYS: "on" });

  const chosen = { CONTROLROD_ORIGIN: "https://other.example.com" };
  assert.equal(applyTeamAddress(h, chosen), undefined);
  assert.deepEqual(chosen, { CONTROLROD_ORIGIN: "https://other.example.com" });

  const passkeysOff = { CONTROLROD_PASSKEYS: "off" };
  applyTeamAddress(h, passkeysOff);
  assert.equal(passkeysOff.CONTROLROD_PASSKEYS, "off");

  const none = {};
  assert.equal(applyTeamAddress(home(), none), undefined);
  assert.deepEqual(none, {});
});
