import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "../../test/server.js";
import { renderPage } from "../../test/render.js";
import { FakeSource, SEVEN_JOBS, SevenJobsBoard, serveSevenJobs, type SevenJob } from "../../test/sevenJobs.js";
import { resetLiveStatus } from "../../lib/live.js";
import { saveMode } from "../../lib/mode.js";

/** Seven jobs at once, in seven states: can a person triage them from the board alone (issue 124)? */

// The terminal draws on a canvas and needs a real browser. Here it is a stand-in that says when it
// has been mounted, so the test can show that nothing mounted it.
vi.mock("../../components/CardTerminal.js", () => ({
  CardTerminal: ({ packageId }: { packageId: string }) => <p>terminal for {packageId}</p>,
}));

const needsPerson = SEVEN_JOBS.filter((j) => j.needsPerson);
const titleOf = (id: string) => SEVEN_JOBS.find((j) => j.id === id)!.title;
/** Every request the board made, so a test can say what was never asked for. */
let requests: { method: string; path: string }[] = [];

beforeEach(() => {
  vi.stubGlobal("EventSource", FakeSource);
  resetLiveStatus();
  saveMode("software");
  requests = [];
  server.events.on("request:start", ({ request }) => requests.push({ method: request.method, path: new URL(request.url).pathname }));
  serveSevenJobs();
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
});

/** The board, drawn and live, with every one of the seven cards read. */
async function board() {
  await renderPage(<SevenJobsBoard />);
  for (const job of SEVEN_JOBS) {
    const card = (await screen.findByRole("button", { name: job.title })).closest("article")!;
    await waitFor(() => expect(card.dataset["tone"]).toBe(job.tone));
  }
  // The card's first control is the prompt bar's; Escape leaves it, as in the other board tests.
  await userEvent.setup().keyboard("{Escape}");
}
const cardOf = (job: SevenJob) => screen.getByRole("button", { name: job.title }).closest("article")!;
const columnTitles = (column: SevenJob["column"]) => {
  const section = document.querySelector<HTMLElement>(`section.bd-col[data-column="${column}"]`)!;
  return within(section).getAllByRole("button").filter((b) => b.classList.contains("bd-title")).map((b) => b.textContent);
};

describe("seven jobs on one board", () => {
  it("puts the cards that need the person at the top of their columns, and the Needs-you count matches", async () => {
    await board();
    // Drafting lists Running, Waiting, Failed; Agent check lists Checking, Blocked.
    expect(columnTitles("drafting")).toEqual([titleOf("WP-FAIL"), titleOf("WP-RUN"), titleOf("WP-WAIT")]);
    expect(columnTitles("agent-check")).toEqual([titleOf("WP-BLOCK"), titleOf("WP-CHECK")]);
    expect(columnTitles("needs-signature")).toEqual([titleOf("WP-DECIDE")]);
    expect(columnTitles("reached")).toEqual([titleOf("WP-DONE")]);
    // Three need a decision or a fix: the failed run, the blocked check and the accept.
    expect(needsPerson).toHaveLength(3);
    expect(screen.getByRole("button", { name: `${needsPerson.length} needs you` })).toBeTruthy();
  });

  it("moves through exactly the cards that need the person with N, in order, and wraps", async () => {
    await board();
    const user = userEvent.setup();
    // Board order: Failed (Drafting), Blocked (Agent check), Decision (Needs signature).
    const expected = ["WP-FAIL", "WP-BLOCK", "WP-DECIDE"];
    expect(needsPerson.map((j) => j.id).sort()).toEqual([...expected].sort());
    const focused: (string | undefined)[] = [];
    for (let i = 0; i < expected.length + 2; i++) {
      await user.keyboard("n");
      focused.push(document.activeElement?.textContent ?? undefined);
    }
    const names = expected.map(titleOf);
    expect(focused).toEqual([...names, names[0], names[1]]);
  });

  it("states every card's next step in words, and only the running card shows a spinner", async () => {
    await board();
    for (const job of SEVEN_JOBS) {
      const line = cardOf(job).querySelector(".bd-next")!;
      expect(line.textContent, job.title).toContain(job.next);
      const spinner = within(cardOf(job)).queryByRole("img", { name: "Agent running" });
      if (job.running) expect(spinner, job.title).toBeTruthy();
      else expect(spinner, job.title).toBeNull();
    }
    expect(screen.getAllByRole("img", { name: "Agent running" })).toHaveLength(1);
  });

  it("opens the drawer for each card, with evidence or diff entry points where the card has outputs", async () => {
    await board();
    const user = userEvent.setup();
    for (const job of SEVEN_JOBS) {
      await user.click(screen.getByRole("button", { name: job.title }));
      const drawer = await screen.findByRole("complementary", { name: `Review ${job.id}` });
      expect(await within(drawer).findByRole("heading", { level: 2, name: job.title }), job.title).toBeTruthy();
      const outputsRow = await within(drawer).findByRole("button", { name: /^.?\s*Outputs/ });
      if (job.outputs.length === 0) {
        expect(outputsRow.textContent, job.title).toContain("None yet");
        continue;
      }
      expect(outputsRow.textContent, job.title).toContain(job.outputs.length === 1 ? "1 file" : `${job.outputs.length} files`);
      await user.click(outputsRow);
      const list = await within(drawer).findByRole("list", { name: "Produced outputs" });
      for (const path of job.outputs) expect(within(list).getByRole("button", { name: new RegExp(path.replace(".", "\\.")) }), `${job.title}: ${path}`).toBeTruthy();
      // A diff output is shown as a diff at once, with no Preview click.
      if (job.outputs.some((p) => p.endsWith(".diff"))) await waitFor(() => expect(within(drawer).getByTestId("diff-view"), job.title).toBeTruthy());
    }
  });

  it("needs no terminal to do any of it", async () => {
    await board();
    const user = userEvent.setup();
    for (const job of SEVEN_JOBS) {
      await user.click(screen.getByRole("button", { name: job.title }));
      await screen.findByRole("complementary", { name: `Review ${job.id}` });
    }
    await user.keyboard("n");
    expect(screen.queryByText(/terminal for/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Open a terminal/ })).toBeNull();
    // The shell is opened by a POST to the card's terminal; nothing sent one or touched a shell.
    expect(requests.filter((r) => r.method !== "GET" && /terminal/.test(r.path))).toEqual([]);
    expect(requests.filter((r) => /^\/terminals\//.test(r.path))).toEqual([]);
  });
});
