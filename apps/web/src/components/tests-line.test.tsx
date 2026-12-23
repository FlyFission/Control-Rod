import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import type { Run } from "../api/types";
import { renderPage } from "../test/render.js";
import { TestsLine } from "./TestsLine.js";

const run = (role: string, tests?: Run["tests"]) => ({ id: `r-${role}-${tests?.outcome ?? "none"}`, role, ...(tests ? { tests } : {}) }) as unknown as Run;

describe("the tests line", () => {
  it("says the tests passed, with the command and the time", async () => {
    await renderPage(<TestsLine runs={[run("author", { outcome: "passed", command: ["pnpm", "test"], exit_code: 0, duration_ms: 41_000 })]} />);
    expect(screen.getByText("Tests passed (pnpm test, 41 s)")).toBeTruthy();
  });

  it("says the tests failed and opens the end of the output", async () => {
    await renderPage(
      <TestsLine runs={[run("author", { outcome: "failed", command: ["go", "test", "./..."], exit_code: 1, duration_ms: 75_000, output_tail: "--- FAIL: TestX\n" })]} />,
    );
    expect(screen.getByText("Tests failed (go test ./... exited with status 1 after 1 min 15 s)")).toBeTruthy();
    expect(screen.getByText("End of the test output")).toBeTruthy();
    expect(screen.getByText("--- FAIL: TestX")).toBeTruthy();
  });

  it("says why the tests did not run, from the latest author run", async () => {
    await renderPage(
      <TestsLine
        runs={[
          run("author", { outcome: "passed", command: ["pnpm", "test"], duration_ms: 1 }),
          run("author", { outcome: "not-run", reason: "pnpm is not installed on this computer." }),
          run("pre-check"),
        ]}
      />,
    );
    expect(screen.getByText("Tests did not run: pnpm is not installed on this computer")).toBeTruthy();
  });

  it("says when the change also edits its tests", async () => {
    await renderPage(<TestsLine runs={[run("author", { outcome: "passed", command: ["pnpm", "test"], exit_code: 0, duration_ms: 41_000 })]} findings={[{ id: "TEST-CHANGES" }]} />);
    expect(screen.getByText("Tests passed (pnpm test, 41 s). This change also edits its tests.")).toBeTruthy();
  });

  it("shows nothing for a card with no test record", async () => {
    const { container } = await renderPage(<TestsLine runs={[run("author"), run("pre-check")]} />);
    expect(container.querySelector(".tests-line")).toBeNull();
  });
});
