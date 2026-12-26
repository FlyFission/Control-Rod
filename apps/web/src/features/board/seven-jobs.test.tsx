import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { http, HttpResponse } from "msw/http";
import userEvent from "@testing-library/user-event";
import { server } from "../../test/server.js";
import { renderPage } from "../../test/render.js";
import { BLOCKED_EVIDENCE, FakeSource, SEVEN_JOBS, SevenJobsBoard, serveSevenJobs, sevenBranchOf, sevenFolderOf, type SevenJob } from "../../test/sevenJobs.js";
import { resetLiveStatus } from "../../lib/live.js";
import { saveMode } from "../../lib/mode.js";
import { Shell } from "../../components/Shell.js";
import { attentionItem } from "../../test/fixtures.js";

/** Seven jobs at once, in seven states: can a person triage them from the board alone (issue 124)? */

// The terminal draws on a canvas and needs a real browser. Here it is a stand-in that says when it
// has been mounted, so the test can show that nothing mounted it.
const terminal = vi.hoisted(() => ({ mounted: [] as string[] }));
vi.mock("../../components/CardTerminal.js", () => ({
  CardTerminal: ({ packageId }: { packageId: string }) => {
    terminal.mounted.push(packageId);
    return <p>terminal for {packageId}</p>;
  },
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
  terminal.mounted = [];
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
    const focused: (string | undefined)[] = [];
    for (let i = 0; i < expected.length + 2; i++) {
      await user.keyboard("n");
      focused.push(document.activeElement?.textContent ?? undefined);
    }
    const names = expected.map(titleOf);
    expect(focused).toEqual([...names, names[0], names[1]]);
  });

  it("keeps N on the board when the board opens after the app does", async () => {
    // The shell's key listener is then the older of the two, so it hears N first.
    server.use(http.get("*/inbox", () => HttpResponse.json({ items: [attentionItem({ package_id: "WP-ELSEWHERE", title: "Accept WP-ELSEWHERE", href: { to: "/packages/$id", id: "WP-ELSEWHERE" } })], waiting_on_others: [], digest: { head: 0, lines: [] } })));
    let openBoard = () => {};
    function Later() {
      const [on, setOn] = useState(false);
      openBoard = () => setOn(true);
      return on ? <SevenJobsBoard /> : null;
    }
    await renderPage(<Shell session={{ registered: true, signed_in: true, user: "ben" } as never}><Later /></Shell>);
    await screen.findByRole("button", { name: /^Next: Accept WP-ELSEWHERE/ });
    act(() => openBoard());
    const failed = (await screen.findByRole("button", { name: titleOf("WP-FAIL") })).closest("article")!;
    await waitFor(() => expect(failed.dataset["tone"]).toBe("needs"));
    const user = userEvent.setup();
    await user.keyboard("{Escape}");
    await user.keyboard("n");
    expect(document.activeElement?.textContent).toBe(titleOf("WP-FAIL"));
    expect(requests.some((r) => r.path.endsWith("/packages/WP-ELSEWHERE"))).toBe(false);
  });

  it("states every card's next step in words, and only the running work spins: the agent and the check", async () => {
    await board();
    for (const job of SEVEN_JOBS) {
      // The exact words, so "Accept" cannot pass for "Accepted".
      expect(within(cardOf(job).querySelector<HTMLElement>(".bd-next")!).getByText(job.next, { exact: true }), job.title).toBeTruthy();
      const spinner = within(cardOf(job)).queryByRole("img", { name: "Agent running" });
      if (job.running) expect(spinner, job.title).toBeTruthy();
      else expect(spinner, job.title).toBeNull();
    }
    const spinning = screen.getAllByRole("img", { name: "Agent running" }).map((el) => el.closest("article")!.querySelector(".bd-title")!.textContent);
    expect(spinning.sort()).toEqual(["Checking job", "Running job"]);
  });

  it("states the branch and folder on each card whose author run still stands (queued, running or done), and on no other, not a failed run's", async () => {
    await board();
    const withRun = ["WP-RUN", "WP-WAIT"];
    for (const job of SEVEN_JOBS) {
      const where = within(cardOf(job)).queryByRole("group", { name: "Where the work is" });
      if (!withRun.includes(job.id)) {
        expect(where, job.title).toBeNull();
        continue;
      }
      expect(where?.textContent, job.title).toContain(sevenBranchOf(job.id));
      expect(where?.textContent, job.title).toContain(sevenFolderOf(job.id).split("/").pop());
    }
  });

  it("opens the drawer for each card, with its own diff and evidence where the card has outputs", async () => {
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
      // Work ready to accept opens on its change; any other opens with a click.
      if (outputsRow.getAttribute("aria-expanded") !== "true") await user.click(outputsRow);
      const list = await within(drawer).findByRole("list", { name: "Produced outputs" });
      for (const path of job.outputs) expect(within(list).getByRole("button", { name: new RegExp(path.replace(".", "\\.")) }), `${job.title}: ${path}`).toBeTruthy();
      // A diff output is shown as a diff at once, and it is this card's own diff.
      if (job.outputs.some((p) => p.endsWith(".diff"))) {
        const diff = await within(drawer).findByTestId("diff-view");
        expect(diff.textContent, job.title).toContain(`new for ${job.id}`);
      }
    }
  });

  it("shows the blocked card's evidence in its drawer", async () => {
    await board();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Blocked job" }));
    const drawer = await screen.findByRole("complementary", { name: "Review WP-BLOCK" });
    // A check that could not decide opens its findings at once; any other opens with a click.
    const fold = await within(drawer).findByRole("button", { name: /Check result/ });
    if (fold.getAttribute("aria-expanded") !== "true") await user.click(fold);
    expect(within(drawer).getByText(BLOCKED_EVIDENCE.text)).toBeTruthy();
    // The evidence sits under "What the checker saw", folded until asked for.
    await user.click(within(drawer).getByText("What the checker saw"));
    expect(within(drawer).getByText(new RegExp(BLOCKED_EVIDENCE.evidence))).toBeTruthy();
    expect(within(drawer).getByText(`${BLOCKED_EVIDENCE.path}:${BLOCKED_EVIDENCE.line}`)).toBeTruthy();
  });

  it("offers a terminal in every drawer but opens none, whatever the triage does", async () => {
    await board();
    const user = userEvent.setup();
    // Sort and N first, then each drawer with its outputs and diff, as a person triaging would.
    await user.keyboard("n");
    await user.keyboard("n");
    for (const job of SEVEN_JOBS) {
      await user.click(screen.getByRole("button", { name: job.title }));
      const drawer = await screen.findByRole("complementary", { name: `Review ${job.id}` });
      // The way in is there: the card has a folder and a terminal could be opened from it.
      const entry = await within(drawer).findByRole("button", { name: `Terminal, opens in ${sevenFolderOf(job.id).split("/").pop()}, for ${job.title}` });
      expect(entry.textContent).toContain(sevenFolderOf(job.id).split("/").pop());
      if (job.outputs.length > 0) {
        const row = await within(drawer).findByRole("button", { name: /^.?\s*Outputs/ });
        if (row.getAttribute("aria-expanded") !== "true") await user.click(row);
        await within(drawer).findByRole("list", { name: "Produced outputs" });
      }
    }
    // ...and it was never used: the component never mounted, and no request opened or fed a shell.
    expect(terminal.mounted).toEqual([]);
    expect(screen.queryByText(/terminal for/)).toBeNull();
    expect(requests.filter((r) => r.method !== "GET" && /terminal/.test(r.path))).toEqual([]);
    expect(requests.filter((r) => /^\/terminals\//.test(r.path))).toEqual([]);
  });
});
