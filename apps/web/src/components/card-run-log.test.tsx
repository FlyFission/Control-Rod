import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { server } from "../test/server.js";
import { CardRunLog } from "./CardRunLog.js";

it("distinguishes a failed read, a mismatched card and a genuinely empty record", async () => {
  const user = userEvent.setup();
  let calls = 0;
  server.use(http.get("*/workflows/packages/A/log", () => {
    calls++;
    if (calls === 1) return new HttpResponse(null, { status: 503 });
    return HttpResponse.json({ packageId: calls === 2 ? "B" : "A", runs: [] });
  }));
  render(<CardRunLog packageId="A" />);
  for (let n = 0; n < 2; n++) {
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/No workflow records/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry loading log" }));
  }
  expect(await screen.findByText(/No workflow records/)).toBeTruthy();
});

it("never reports matching skills for blocked, empty or unknown versions", async () => {
  const skill = { lane: "test", skill: "plan", commit: "unknown", digest: "unknown", agent: null, forked: false };
  const runs = [[skill], [skill], [], [skill]].map((skills, i) => ({
    eventId: String(i), at: "t" + i, role: "author", skill_versions: skills,
    ...(i === 3 ? { problem: "Missing pack" } : {}),
  }));
  server.use(http.get("*/workflows/packages/A/log", () => HttpResponse.json({ packageId: "A", runs })));
  render(<CardRunLog packageId="A" />);
  expect(await screen.findByText(/Missing pack/)).toBeTruthy();
  expect(screen.getByText(/Comparison is partial/)).toBeTruthy();
  expect(screen.getAllByText(/Comparison unavailable/)).toHaveLength(2);
  expect(screen.queryByText(/Same recorded/)).toBeNull();
});
