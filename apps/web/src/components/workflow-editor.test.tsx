import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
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

    // All 6 stages rendered, and agents Control Rod cannot sandbox yet (OpenCode) are marked
    const stageNodes = () => [...container.querySelectorAll<HTMLElement>("[data-stage-id]")].map((el) => el.dataset.stageId);
    expect(stageNodes()).toEqual(["brainstorm", "plan", "author", "check", "review", "ship"]);
    expect(screen.getAllByText("Not sandboxed yet").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTitle("OpenCode: not started yet, because Control Rod cannot sandbox it yet")).toBeTruthy();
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
});
