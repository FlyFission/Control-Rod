import { expect, test } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Turn } from "./client.js";
import { spokenParts, useVoice } from "./Voice.js";

test("spoken text keeps units and signs and leaves links and fenced code on screen", () => {
  const text = "**Pressure** was -3.5 psi [1]. Read [the guide](https://example.com).\n\x60\x60\x60sh\nprivate command\n\x60\x60\x60";
  const out = spokenParts(text).join(" ");
  expect(out).toContain("-3.5 psi");
  expect(out).toContain("the guide");
  expect(out).not.toMatch(/example|private command|\[1\]/);
});
test("long spoken answers remain in order", () => {
  const text = Array.from({ length: 200 }, (_, i) => "point-" + i).join(" ");
  const parts = spokenParts(text);
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.join(" ")).toEqual(text);
});

test("withdrawing read-aloud while the server creates a thread prevents later playback", () => {
  const readback = { consumed: false };
  const active = { thread: "", turn: { state: "pending" } as Turn, readback };
  const { result } = renderHook(() => useVoice("new", active, true, () => {}, () => {}));
  expect(readback.consumed).toBe(false);
  result.current.disable();
  expect(readback.consumed).toBe(true);
});

test("Strict Mode replay retains consent but leaving the thread consumes it", async () => {
  const readback = { consumed: false };
  const active = { thread: "new", turn: { state: "running" } as Turn, readback };
  const { unmount } = renderHook(() => useVoice("new", active, true, () => {}, () => {}), { reactStrictMode: true });
  await Promise.resolve();
  expect(readback.consumed).toBe(false);
  unmount();
  await Promise.resolve();
  expect(readback.consumed).toBe(true);
});
