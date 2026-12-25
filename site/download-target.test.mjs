import test from "node:test";
import assert from "node:assert/strict";
import { downloadTarget } from "./download-target.mjs";

const paths = { page: "/Control-Rod/download/", windowsGuide: "/Control-Rod/docs/install-windows/" };

test("both Mac architectures choose the Mac download group instead of guessing a DMG", () => {
  for (const ua of ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "Mozilla/5.0 (Macintosh; arm64 Mac OS X 14_5)"]) {
    assert.deepEqual(downloadTarget(ua, paths), { href: "/Control-Rod/download/#mac", label: "Download for Mac" });
  }
});

test("Linux visitors can choose the right architecture and distribution rather than receiving a guessed DEB", () => {
  for (const ua of ["Mozilla/5.0 (X11; Linux x86_64)", "Mozilla/5.0 (X11; Linux aarch64)"]) {
    assert.deepEqual(downloadTarget(ua, paths), { href: "/Control-Rod/download/#ubuntu", label: "Downloads for Linux" });
  }
});

test("Windows users go to WSL instructions, not a misleading native installer", () => {
  assert.deepEqual(downloadTarget("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", paths), { href: "/Control-Rod/docs/install-windows/", label: "Get it on Windows" });
});

test("mobile and unknown devices keep the normal all-downloads destination", () => {
  for (const ua of [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
    "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)",
    "Mozilla/5.0 (Linux; Android 15)",
    "Mozilla/5.0 (X11; CrOS x86_64 15917.0.0)",
    "",
  ]) {
    assert.equal(downloadTarget(ua, paths), null);
  }
});
