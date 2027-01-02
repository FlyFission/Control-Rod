import { expect, it } from "vitest";
import { changeNote, observation } from "./reviewState.js";
import type { NextWork } from "./nextWork.js";

it("distinguishes revisions, a different decision and changed evidence for one decision", () => {
  const last = { revision: 2, kind: "accept", digest: "sha256:old" };
  expect(changeNote(last, { ...last, revision: 3 })).toBe("Revision changed from 2 to 3");
  expect(changeNote(last, { ...last, kind: "release" })).toBe("Decision requested has changed");
  expect(changeNote(last, { ...last, digest: "sha256:new" })).toBe("Review evidence changed");
  expect(changeNote(last, last)).toBeUndefined();
  expect(changeNote(last, { ...last, digest: undefined })).toBeUndefined();
  expect(changeNote(undefined, last)).toBeUndefined();
  expect(changeNote(last, undefined)).toBeUndefined();
});

it("never uses stale data as a baseline or keeps task text", () => {
  const row = { task: { revision: 1, title: "Restricted" }, item: { kind: "accept", detail: "Context",
    subject_digest: { algorithm: "sha256", value: "test" } }, state: "needs-you" } as NextWork;
  expect(observation({ ...row, state: "stale" })).toBeUndefined();
  expect(observation(row)).toEqual({ revision: 1, kind: "accept", digest: "sha256:test" });
});

it("tells a new question on the same revision from a repeat without storing the question", () => {
  const row = (run_id: string) => ({ state: "needs-you", task: { revision: 1 },
    item: { kind: "question", question: { run_id, question: "do not retain this" } } }) as NextWork;
  const seen = observation(row("first"));
  expect(JSON.stringify(seen)).not.toContain("do not retain");
  expect(changeNote(seen, observation(row("first")))).toBeUndefined();
  expect(changeNote(seen, observation(row("second")))).toMatch(/new question/);
});
