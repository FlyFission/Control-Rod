import { describe, expect, it } from "vitest";
import { ecosystemById, laneRuntimeSelection } from "./runtimes.js";
import type { OfficeItem } from "../api/types.js";
import { pkg } from "../test/fixtures.js";
import { boardColumn, preCheckState } from "./board.js";
import { decisionLabel } from "./decide.js";
import { composeCapture, splitAttachments } from "./attachments.js";
import { sortOffice } from "./office.js";
import { layoutFloor } from "./floor.js";
import { view } from "../test/fixtures.js";
import { api } from "../api/client.js";

describe("board mapping", () => {
  it("maps each status to its work step", () => {
    expect(boardColumn(pkg({ status: "draft" }), "none", null)).toBe("ready");
    expect(boardColumn(pkg({ status: "released" }), "none", null)).toBe("drafting");
    expect(boardColumn(pkg({ status: "in-work" }), "none", null)).toBe("drafting");
    expect(boardColumn(pkg({ status: "in-verification" }), "none", null)).toBe("agent-check");
    expect(boardColumn(pkg({ status: "in-verification" }), "passed", null)).toBe("needs-signature");
    expect(boardColumn(pkg({ status: "accepted" }), "none", null)).toBe("reached");
    expect(boardColumn(pkg({ status: "closed" }), "none", null)).toBeNull();
  });

  it("uses the office to tell a finished pre-check apart", () => {
    const a = pkg({ id: "A", status: "in-verification", revision: 2 });
    const b = pkg({ id: "B", status: "in-verification" });
    const office: OfficeItem[] = [
      { kind: "accept", package_id: "A", package_revision: 2, title: "t", detail: "d", since: "2026-10-22T10:00:00Z" },
      // An accept item for an older revision does not count.
      { kind: "accept", package_id: "B", package_revision: 5, title: "t", detail: "d", since: "2026-10-22T10:00:00Z" },
    ];
    expect(boardColumn(a, preCheckState(a, office), null)).toBe("needs-signature");
    expect(boardColumn(b, preCheckState(b, office), null)).toBe("agent-check");
  });
});

describe("office sorting", () => {
  it("puts holds on agents first, then disputes, accepts and releases, oldest first", () => {
    const item = (kind: OfficeItem["kind"], id: string, since: string): OfficeItem => ({
      kind,
      package_id: id,
      package_revision: 0,
      title: id,
      detail: "",
      since,
    });
    const sorted = sortOffice([
      item("release", "r1", "2026-10-22T09:00:00Z"),
      item("accept", "a2", "2026-10-22T11:00:00Z"),
      item("accept", "a1", "2026-10-22T08:00:00Z"),
      item("dispute", "d1", "2026-10-22T12:00:00Z"),
      item("permission", "p1", "2026-10-22T13:00:00Z"),
    ]);
    expect(sorted.map((o) => o.package_id)).toEqual(["p1", "d1", "a1", "a2", "r1"]);
  });
});

describe("attachments", () => {
  it("composes the fence the control plane extracts and splits it back for display", () => {
    const text = composeCapture("Draft a scope of work for the pump replacement.", [
      { name: "field-notes.txt", base64: "PD94bWwg" },
      { name: 'odd"name.pdf', base64: "JVBERi0x" },
    ]);
    expect(text).toBe(
      'Draft a scope of work for the pump replacement.\n\n```attachment name="field-notes.txt" encoding="base64"\nPD94bWwg\n```\n\n```attachment name="odd_name.pdf" encoding="base64"\nJVBERi0x\n```',
    );
    expect(splitAttachments(text)).toEqual({
      text: "Draft a scope of work for the pump replacement.",
      files: ["field-notes.txt", "odd_name.pdf"],
    });
  });

  it("reads the stored form too, where each fence became an [attachment: name] line", () => {
    expect(splitAttachments("Add a section.\n\n[attachment: README.md]\n[attachment: hello.py]")).toEqual({
      text: "Add a section.",
      files: ["README.md", "hello.py"],
    });
  });

  it("allows a file with no typed text", () => {
    expect(composeCapture("  ", [{ name: "a.geojson", base64: "e30=" }])).toBe(
      '```attachment name="a.geojson" encoding="base64"\ne30=\n```',
    );
  });
});

describe("decision labels", () => {
  it("labels each decision in plain words", () => {
    expect(decisionLabel("accept")).toBe("Accept");
    expect(decisionLabel("return")).toBe("Return with direction");
  });
});

describe("floor layout", () => {
  it("seats site roles in the Site and civil set even outside Capital Projects mode", () => {
    const v = view(
      {
        runs: [
          {
            schema_version: "0.1.0",
            id: "r9",
            package_id: "WP-0001",
            package_revision: 0,
            role: "author",
            agent_baseline: "site-grading",
            runtime: { kind: "subscription", provider: "claude", model: "m" },
            round: 1,
            status: "running",
            queued_at: "2026-10-22T10:00:00Z",
          },
        ],
      },
      { mode: "general", agent_assignment: [{ role: "site-grading", agent_baseline: "site-grading", baseline_revision: 1 }] },
    );
    expect(layoutFloor([v], [])[0]?.room).toBe("site");
  });

  it("puts pre-checks in the verification bay, queued runs on the bench and office items in your office", () => {
    const run = (id: string, role: "author" | "pre-check", status: "running" | "queued" | "succeeded") => ({
      schema_version: "0.1.0" as const,
      id,
      package_id: "WP-0001",
      package_revision: 0,
      role,
      agent_baseline: "b",
      runtime: { kind: "subscription" as const, provider: "claude", model: "m" },
      round: 1,
      status,
      queued_at: "2026-10-22T10:00:00Z",
    });
    const v = view({ runs: [run("r1", "author", "running"), run("r2", "pre-check", "running"), run("r3", "author", "queued"), run("r4", "author", "succeeded")] });
    const figs = layoutFloor([v], [
      { kind: "accept", package_id: "WP-0002", package_revision: 0, title: "t", detail: "", since: "2026-10-22T10:00:00Z" },
    ]);
    expect(figs.map((f) => [f.id, f.room])).toEqual([
      ["run:r1", "site"],
      ["run:r2", "verify"],
      ["run:r3", "bench"],
      ["office:accept:WP-0002:0", "office"],
    ]);
  });
});

describe("output links", () => {
  it("keeps the folders of an output's path and encodes each part", () => {
    expect(api.outputUrl("WP-1", "reports/summary 1.md")).toMatch(/\/packages\/WP-1\/outputs\/reports\/summary%201\.md$/);
  });
});

describe("records", () => {
  it("pages the chain back from the newest entry", async () => {
    const { server } = await import("../test/server.js");
    const { http, HttpResponse } = await import("msw/http");
    const ev = (seq: number) => ({ seq, at: "2026-10-22T10:00:00Z", type: "t", subject: "s", actor: { kind: "system", id: "x" }, digest: { algorithm: "sha256", value: "0".repeat(64) } });
    const seen: string[] = [];
    server.use(
      http.get("*/events", ({ request }) => {
        seen.push(new URL(request.url).search);
        return HttpResponse.json([ev(3), ev(2), ev(1)]);
      }),
    );
    expect((await api.eventsBefore()).map((e) => e.seq)).toEqual([3, 2, 1]);
    await api.eventsBefore(900);
    expect(seen).toEqual(["?before=0", "?before=900"]);
  });
});


describe("project lane runtime", () => {
  it("keeps model and reasoning for the original CLI, and uses the override CLI's defaults on change", () => {
    const author = { ecosystem: "claude", model: "claude-sonnet-4-6", reasoning: "high" } as const;
    const codex = ecosystemById("codex");
    expect(laneRuntimeSelection(author, "claude")).toBe(author);
    expect(laneRuntimeSelection(author, "unknown")).toBe(author);
    expect(laneRuntimeSelection(author, "cursor")).toBe(author);
    expect(laneRuntimeSelection(author, "codex")).toEqual({
      ecosystem: "codex", model: codex.defaultModel, reasoning: codex.defaultReasoning,
    });
  });
});
