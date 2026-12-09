import { test, expect } from "@playwright/test";
import { existsSync } from "node:fs";
test("release build excludes the draft pages and their artwork", () => {
  test.skip(
    process.env.THEME_TEST_RELEASE !== "true",
    "Run with THEME_TEST_RELEASE=true",
  );
  expect(existsSync("dist/index.html")).toBe(true);
  expect(existsSync("dist/office-harness.html")).toBe(false);
  expect(existsSync("dist/office-themes/harness-bright")).toBe(false);
});
