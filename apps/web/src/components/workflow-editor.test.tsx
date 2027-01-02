import { fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../test/server.js";
import { agentRows } from "../lib/agents.js";
import { buildPresetSpec, type WorkflowSpecV1 } from "../lib/workflowSpec.js";
import { WorkflowEditor } from "./WorkflowEditor.js";

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

const rows = agentRows(
  [
    { runtime: "claude", ready: true, version: "1", login_checked: true },
    { runtime: "codex", ready: true, version: "1", login_checked: true },
  ] as never,
  { reported: true, reported_at: "2026-11-24T17:00:00Z", platform: "darwin", probes: [], checkers: [], tiers: [], local_rule: "", pins: [] } as never,
  { confirmed: true, seats: [], check_in: "start-and-merge" } as never,
);

describe("WorkflowEditor", () => {
  it("renders stages, not-sandboxed markers, keyboard stage reorder, and agent assignment with blind-checker validation", async () => {
    const user = userEvent.setup();
    const initial = buildPresetSpec("superpowers", "light", "start-and-merge");
    const onSave = vi.fn().mockResolvedValue(undefined);

    const { container } = render(
      <WorkflowEditor
        rows={rows}
        initialCheckIn="start-and-merge"
        projectId="proj-1"
        projectName="Control-Rod"
        initialSpec={initial}
        onSaveSpec={onSave}
      />,
    );

    // All 6 stages rendered; every built-in agent is sandboxed now, OpenCode included
    const stageNodes = () => [...container.querySelectorAll<HTMLElement>("[data-stage-id]")].map((el) => el.dataset.stageId);
    expect(stageNodes()).toEqual(["brainstorm", "plan", "author", "check", "review", "ship"]);
    expect(screen.queryByText("Not sandboxed yet")).toBeNull();
    expect(screen.getByTitle("OpenCode (open models)")).toBeTruthy();
    expect(screen.queryByText("Coming soon")).toBeNull();
    expect(screen.getByText("No fallback · blind")).toBeTruthy();

    // Keyboard stage reorder: move Plan earlier -> Plan comes before Brainstorm
    await user.click(screen.getByRole("button", { name: "Move Plan earlier" }));
    expect(stageNodes().slice(0, 2)).toEqual(["plan", "brainstorm"]);

    // Assign author agent (claude) to a blind checker skill -> validation error & save disabled
    const checkSelect = screen.getByLabelText("Assign agent for Requesting code review");
    await user.selectOptions(checkSelect, "claude");
    expect(screen.getAllByRole("alert").some((el) => /cannot use Claude Code/i.test(el.textContent ?? ""))).toBe(true);
    const saveBtn = screen.getByRole("button", { name: "Save as my workflow" }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    // Switch back to Codex -> valid & save succeeds
    await user.selectOptions(checkSelect, "codex");
    expect(saveBtn.disabled).toBe(false);
    await user.click(saveBtn);
    expect(onSave).toHaveBeenCalledTimes(1);
    const savedSpec = onSave.mock.calls[0]![0] as WorkflowSpecV1;
    expect(savedSpec.stages[0]?.id).toBe("plan");
    expect(await screen.findByText(/Saved workflow for Control-Rod/i)).toBeTruthy();
  });

  it("marks the check-in choices that are not built, so the Check-ins menu offers nothing it cannot do", () => {
    render(
      <WorkflowEditor
        rows={rows}
        initialCheckIn="start-and-merge"
        projectId="proj-1"
        projectName="Control-Rod"
        initialSpec={buildPresetSpec("playbook", "light", "start-and-merge")}
        onSaveSpec={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    const options = within(screen.getByLabelText("Check-ins")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Just at the start (not built yet)", "At the start and before merge", "At every step (not built yet)"]);
  });

  it("supports swim-lane fork, Modified from upstream badge, Freeze default, Diff view, Nuclear toggle, and New pack", async () => {
    const user = userEvent.setup();
    const initial = buildPresetSpec("superpowers", "light", "start-and-merge");

    render(
      <WorkflowEditor
        rows={rows}
        initialCheckIn="start-and-merge"
        initialSpec={initial}
        onSaveSpec={async () => {}}
      />,
    );

    // Superpowers lane starts unforked with Auto-update active
    const spLane = document.querySelector<HTMLElement>('[data-lane-id="superpowers"]')!;
    expect(within(spLane).getByRole("button", { name: "Auto-update" }).getAttribute("aria-pressed")).toBe("true");

    // Fork Superpowers lane -> shows Modified from upstream, switches default to Freeze, exposes Diff view
    await user.click(within(spLane).getByRole("button", { name: "Fork lane" }));
    expect(within(spLane).getByText("Modified from upstream")).toBeTruthy();
    expect(within(spLane).getByRole("button", { name: "Freeze" }).getAttribute("aria-pressed")).toBe("true");

    // Open Diff view
    await user.click(within(spLane).getByRole("button", { name: "Diff view" }));
    expect(within(spLane).getByRole("region", { name: "Diff for Superpowers" })).toBeTruthy();

    // Toggle Nuclear context depth independently
    await user.click(screen.getByRole("button", { name: "Nuclear" }));
    const nuclearLane = document.querySelector<HTMLElement>('[data-lane-id="nuclear-grade"]')!;
    expect(nuclearLane).toBeTruthy();
    expect(within(nuclearLane).getByText(/Digest verified/i)).toBeTruthy();

    // Forking Nuclear lane triggers amber warning
    await user.click(within(nuclearLane).getByRole("button", { name: "Fork lane" }));
    expect(screen.getAllByText("Nuclear lane modified — flagged before run").length).toBeGreaterThanOrEqual(1);

    // Create a custom pack via New pack
    await user.click(screen.getByRole("button", { name: "New pack" }));
    await user.type(screen.getByLabelText("Pack name"), "Release Checklist");
    await user.click(screen.getByRole("button", { name: "Create pack" }));
    expect(screen.getByRole("heading", { name: "Release Checklist" })).toBeTruthy();
  });

  it("keeps every stage in reach when the row is wider than its frame: Earlier, Later and Jump to stage", async () => {
    const user = userEvent.setup();
    // jsdom has no layout: an 800 px frame holding a 2000 px row of stages.
    const frame = (el: Element) => el.classList.contains("wfe-canvas");
    const cw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const sw = Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return frame(this) ? 800 : 0; } });
    Object.defineProperty(Element.prototype, "scrollWidth", { configurable: true, get() { return frame(this) ? 2000 : 0; } });
    try {
      const { container } = render(
        <WorkflowEditor rows={rows} initialCheckIn="start-and-merge" initialSpec={buildPresetSpec("superpowers", "light", "start-and-merge")} onSaveSpec={async () => {}} />,
      );
      const region = screen.getByRole("region", { name: "Stages, scrolls sideways" });
      expect(region.tabIndex).toBe(0);
      expect(screen.getByText("Stages 1–2 of 6 in view")).toBeTruthy();
      expect((screen.getByRole("button", { name: /Earlier/ }) as HTMLButtonElement).disabled).toBe(true);
      expect(container.querySelector(".wfe-canvas-frame")?.hasAttribute("data-more-after")).toBe(true);

      // Later steps one stage on.
      await user.click(screen.getByRole("button", { name: /Later/ }));
      expect(region.scrollLeft).toBe(324);
      fireEvent.scroll(region);
      expect(screen.getByText("Stages 2–3 of 6 in view")).toBeTruthy();
      expect(container.querySelector(".wfe-canvas-frame")?.hasAttribute("data-more-before")).toBe(true);

      // Jump to stage reaches the last one.
      await user.selectOptions(screen.getByLabelText("Jump to stage"), "6. Ship");
      fireEvent.scroll(region);
      expect(screen.getByText("Stage 6 of 6 in view")).toBeTruthy();
    } finally {
      if (cw) Object.defineProperty(HTMLElement.prototype, "clientWidth", cw);
      if (sw) Object.defineProperty(Element.prototype, "scrollWidth", sw);
    }
  });

  it("says when what the editor shows is not saved, so choosing a preset alone is never mistaken for using it", async () => {
    const user = userEvent.setup();
    render(
      <WorkflowEditor rows={rows} initialCheckIn="start-and-merge" projectId="proj-1" projectName="Control-Rod" initialSpec={buildPresetSpec("superpowers", "light", "start-and-merge")} onSaveSpec={async () => {}} />,
    );
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
    await user.selectOptions(screen.getByLabelText("Workflow preset"), "pocock");
    expect(screen.getByText(/Unsaved changes/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save as my workflow" }));
    expect(await screen.findByText(/Every run that starts from now on in Control-Rod follows it/)).toBeTruthy();
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
    expect(screen.getByText(/saved for this project/)).toBeTruthy();
  });

  it("eliminates duplicate council strips in Council flow, runs Drill simulator, supports Undo/Redo, and ports custom skills", async () => {
    const user = userEvent.setup();
    render(
      <WorkflowEditor
        rows={rows}
        initialCheckIn="start-and-merge"
        initialSpec={buildPresetSpec("superpowers", "light", "start-and-merge")}
        onSaveSpec={async () => {}}
      />,
    );

    // ISA-101 Annunciator Strip is present
    expect(screen.getByRole("status", { name: "Workflow safety invariants" })).toBeTruthy();

    // Switch to Council flow: exactly ONE council strip ("At the table"), no duplicate "Flow diagram" button
    await user.click(screen.getByRole("button", { name: "Council flow" }));
    expect(screen.getAllByRole("list", { name: "At the table" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Flow diagram" })).toBeNull();

    // Run Drill simulator
    await user.click(screen.getByRole("button", { name: "Simulate drill" }));
    await user.click(screen.getByRole("button", { name: "3× fail (dispute)" }));
    expect(screen.getByText("DRILL")).toBeTruthy();
    expect(screen.getAllByText(/You settle the dispute/i).length).toBeGreaterThanOrEqual(1);

    // Open + Port skills modal and create a custom skill attached to Author
    await user.click(screen.getByRole("button", { name: "+ Port skills" }));
    await user.click(screen.getByRole("tab", { name: "Write custom skill" }));
    await user.type(screen.getByLabelText("Skill name"), "Threat Model Check");
    await user.click(screen.getByRole("button", { name: "Create & attach skill" }));

    // Undo restores previous state and Redo reapplies it
    const undoBtn = screen.getByRole("button", { name: "Undo workflow change" }) as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(false);
    await user.click(undoBtn);
    const redoBtn = screen.getByRole("button", { name: "Redo workflow change" }) as HTMLButtonElement;
    expect(redoBtn.disabled).toBe(false);
  });

  it("provides Process Engineer instrument bar with Design/Live/Drill modes, Main stream filter, and Live plant readout", async () => {
    const user = userEvent.setup();
    const { api } = await import("../api/client.js");
    const packagesSpy = vi.spyOn(api, "packages").mockResolvedValueOnce([]);

    render(
      <WorkflowEditor
        rows={rows}
        initialCheckIn="start-and-merge"
        initialSpec={buildPresetSpec("superpowers", "light", "start-and-merge")}
        onSaveSpec={async () => {}}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Council flow" }));

    // Full PFD is default and includes stand-in & dispute steps in the accessible StepList
    expect(screen.getByRole("button", { name: "Full PFD" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getAllByText(/Steps in as author/).length).toBeGreaterThanOrEqual(1);

    // Switching to Main stream filters out bypass/dispute branches to only spine steps
    await user.click(screen.getByRole("button", { name: "Main stream" }));
    expect(screen.getByRole("button", { name: "Main stream" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText(/Steps in as author/)).toBeNull();
    expect(screen.queryByText(/You settle the dispute/)).toBeNull();

    // Switch back to Full PFD
    await user.click(screen.getByRole("button", { name: "Full PFD" }));
    expect(screen.getAllByText(/Steps in as author/).length).toBeGreaterThanOrEqual(1);

    // Live mode with empty plant shows calm idle summary
    await user.click(screen.getByRole("button", { name: "Live" }));
    expect(await screen.findByText("Live plant: 0 active cards — all stations idle")).toBeTruthy();

    // Refresh with active packages shows waiting & running counts
    packagesSpy.mockResolvedValueOnce([
      {
        id: "pkg-1",
        title: "Draft waiting approval",
        project: "proj-1",
        status: "draft",
        deliverables: [{ kind: "code", description: "Patch" }],
      },
      {
        id: "pkg-2",
        title: "Author working",
        project: "proj-1",
        status: "in-work",
        deliverables: [],
      },
      {
        id: "pkg-3",
        title: "Blocked dispute",
        project: "proj-1",
        status: "in-verification",
        deliverables: [],
        check_blocked: { reason: "failed 3 times" },
      },
    ] as never);
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText(/Live plant: 3 active cards — 2 waiting · 1 running/)).toBeTruthy();

    packagesSpy.mockRestore();
  });

  it("supports Inspect & cherry-pick in PortSkillsModal GitHub repo tab", async () => {
    const user = userEvent.setup();
    const { workflowApi } = await import("../lib/workflowApi.js");
    const inspectSpy = vi.spyOn(workflowApi, "inspectRepoLane").mockResolvedValueOnce({
      ok: true,
      preview: {
        id: "repo-universal-skills",
        name: "Universal Skills",
        repoUrl: "https://github.com/FlyFission/universal-skills",
        commit: "abc12345def",
        digest: "sha256:repo-digest",
        license: "MIT",
        skills: [
          {
            skill: "universal:repo-siphon",
            label: "Repo Siphon",
            description: "Compare an outside repo against ours",
            defaultStage: "plan",
            digest: "sha256:s1",
            license: "MIT",
          },
          {
            skill: "universal:strict-check",
            label: "Strict Check",
            description: "Run extra blind verification checks",
            defaultStage: "check",
            digest: "sha256:s2",
            license: "Apache-2.0",
          },
        ],
      },
    });

    render(
      <WorkflowEditor
        rows={rows}
        initialCheckIn="start-and-merge"
        initialSpec={buildPresetSpec("superpowers", "light", "start-and-merge")}
        onSaveSpec={async () => {}}
      />,
    );

    await user.click(screen.getByRole("button", { name: "+ Port skills" }));
    await user.type(screen.getByLabelText("GitHub repository or manifest URL"), "FlyFission/universal-skills");
    await user.click(screen.getByRole("button", { name: "Inspect & cherry-pick" }));

    expect(inspectSpy).toHaveBeenCalledWith("FlyFission/universal-skills");
    const list = await screen.findByRole("list", { name: "Discovered repository skills" });
    expect(within(list).getByText("Repo Siphon")).toBeTruthy();
    expect(within(list).getByText("Strict Check")).toBeTruthy();
    expect(within(list).getByText("Apache-2.0")).toBeTruthy();

    // Uncheck Repo Siphon so only Strict Check is imported
    await user.click(within(list).getByRole("checkbox", { name: /Repo Siphon/ }));
    await user.click(screen.getByRole("button", { name: "Import 1 selected skill" }));

    expect(screen.getByText(/Ported 1 skill into "Universal Skills"/)).toBeTruthy();
    inspectSpy.mockRestore();
  });
});

describe("Available agents", () => {
  it("says each agent's state in Setup's words, never Seated for one that is not installed, and keeps tuning closed", () => {
    render(
      <WorkflowEditor rows={rows} initialCheckIn="start-and-merge" initialSpec={buildPresetSpec("superpowers", "light", "start-and-merge")} onSaveSpec={vi.fn()} />,
    );
    const tray = screen.getByRole("region", { name: "Available agents" });
    expect(within(tray).queryByText("Seated")).toBeNull();
    const codexChip = within(tray).getByRole("button", { name: /Codex/ });
    expect(codexChip.textContent).toContain("Ready");
    const grok = within(tray).getByRole("button", { name: /Grok/ });
    expect(grok.textContent).toContain("Not installed");
    expect(screen.getByText(/^More options/).closest("details")!.open).toBe(false);
  });
});

it("keeps lane checks unscoped and ignores a late response after a draft edit", async () => {
  const user = userEvent.setup();
  const initial = buildPresetSpec("superpowers", "light", "start-and-merge");
  const sent: unknown[] = [];
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  server.use(
    http.get("*/workflows/spec", () => HttpResponse.json({ spec: initial, saved: true })),
    http.post("*/workflows/lanes/update-check", async ({ request }) => {
      const body = await request.json() as { laneId?: string };
      sent.push(body);
      if (body.laneId) await pending;
      return HttpResponse.json({ spec: initial, results: [] });
    }),
  );
  render(<WorkflowEditor rows={rows} initialCheckIn="start-and-merge" projectId="project" />);
  await waitFor(() => expect(sent).toHaveLength(1));
  const lane = document.querySelector<HTMLElement>('[data-lane-id="superpowers"]')!;
  await user.click(within(lane).getByRole("button", { name: "Check updates" }));
  await waitFor(() => expect(sent).toHaveLength(2));
  await user.selectOptions(screen.getByLabelText("Assign agent for Writing plans"), "codex");
  finish();
  expect(await screen.findByText(/Your draft changed/)).toBeTruthy();
  expect((screen.getByLabelText("Assign agent for Writing plans") as HTMLSelectElement).value).toBe("codex");
  for (const body of sent) {
    expect(body).toHaveProperty("spec");
    for (const key of ["id", "scope", "project_id", "package_id"]) expect(body).not.toHaveProperty(key);
  }
});

it("leaves changes made during Save in the editor and compares them to the submitted version", async () => {
  const user = userEvent.setup();
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  server.use(
    http.put("*/workflows/spec", async ({ request }) => {
      const body = await request.json() as { spec: WorkflowSpecV1 };
      await pending;
      return HttpResponse.json({ spec: body.spec, saved: true });
    }),
  );
  render(<WorkflowEditor rows={rows} initialCheckIn="start-and-merge" initialSpec={buildPresetSpec("superpowers", "light", "start-and-merge")} />);
  await user.click(screen.getByRole("button", { name: "Save as my workflow" }));
  await user.selectOptions(screen.getByLabelText("Assign agent for Writing plans"), "codex");
  finish();
  await screen.findByRole("button", { name: "Save as my workflow" });
  expect(screen.getByText(/Unsaved changes/)).toBeTruthy();
  expect(screen.getByText("Your draft")).toBeTruthy();
  expect((screen.getByLabelText("Assign agent for Writing plans") as HTMLSelectElement).value).toBe("codex");
});

it("previews conflict resolution and rollback without writing a scoped workflow", async () => {
  const user = userEvent.setup();
  const spec = buildPresetSpec("superpowers", "light", "start-and-merge");
  const lane = spec.lanes.find(l => l.id === "superpowers")!;
  lane.versions.push({ version: 1, commit: "prior", digest: "old", recordedAt: "t", summary: "old", skills: lane.skills });
  lane.pendingConflict = {
    fromCommit: "old", toCommit: "new", toDigest: "fresh", upstreamSkills: lane.skills,
    conflicts: [{ skill: lane.skills[0]!.skill, reason: "modified-both" }],
  };
  const sent: unknown[] = [];
  server.use(http.post("*/workflows/lanes/:operation", async ({ request }) => {
    sent.push(await request.json());
    return HttpResponse.json({ ok: true, spec });
  }));
  render(<WorkflowEditor rows={rows} initialSpec={spec} initialCheckIn="start-and-merge" projectId="team" />);
  await user.click(screen.getByRole("button", { name: "Apply resolution" }));
  await screen.findByText(/Conflict resolution prepared/);
  await user.click(screen.getByRole("button", { name: "Rollback (v1)" }));
  await screen.findByText(/Rollback prepared/);
  expect(sent).toHaveLength(2);
  for (const body of sent) {
    expect(body).toHaveProperty("spec");
    for (const key of ["id", "scope", "project_id", "package_id"]) expect(body).not.toHaveProperty(key);
  }
});
