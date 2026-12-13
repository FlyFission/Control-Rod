import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PackageView } from "../../api/types.js";
import type { DecisionSigner } from "../../components/DecisionBar.js";
import { PolicyAnswerNote, otherAnswerNote } from "./PolicyAnswerNote.js";

const answer = {
  run_id: "R-ask", question: "Metric or imperial?", choice: 1, answered_at: "2026-12-13T10:10:00Z", waited_seconds: 605,
  options: [{ label: "Imperial" }, { label: "Metric" }],
};
const view = (extra: object = { policy_answer: answer }) => ({ package: { id: "WP-1" }, outputs: [], ...extra }) as unknown as PackageView;
const signer = (allowed: string[]) => ({ allowed, current: true, busy: false, scramLock: { locked: false }, choose: vi.fn(), setReason: vi.fn() }) as unknown as DecisionSigner;

describe("an answer Control Rod took for the person", () => {
  it("says which suggestion it took, and each other option sends the card back with that answer", async () => {
    const d = signer(["accept", "return"]);
    render(<PolicyAnswerNote view={view()} d={d} />);
    expect(screen.getByRole("heading").textContent).toBe("Took the agent's suggestion: Metric. You can change it.");
    await userEvent.click(screen.getByRole("button", { name: 'Send back with "Imperial" instead' }));
    expect(d.choose).toHaveBeenCalledWith("return");
    expect(d.setReason).toHaveBeenCalledWith(otherAnswerNote(answer, 0));
    expect(otherAnswerNote(answer, 0)).toContain('My answer is "Imperial" instead');
  });

  it("promises no change it cannot offer, and shows nothing when nobody answered by policy", () => {
    const { unmount } = render(<PolicyAnswerNote view={view()} d={signer([])} />);
    expect(screen.getByRole("heading").textContent).toBe("Took the agent's suggestion: Metric.");
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
    const { container } = render(<PolicyAnswerNote view={view({})} d={signer(["return"])} />);
    expect(container.textContent).toBe("");
  });
});
