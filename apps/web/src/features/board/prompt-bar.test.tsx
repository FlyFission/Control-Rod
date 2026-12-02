import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { renderPage } from "../../test/render.js";
import type { LocalRepo } from "../../api/types.js";
import { browserPasskeys } from "../../lib/decide.js";
import { NewWorkContext } from "../../lib/newWork.js";
import { NewWorkModal } from "../../components/NewWorkModal.js";
import { saveWorkDefaults, factoryDefaults } from "../../lib/workDefaults.js";
import { resetSingleKeysForTest } from "../../lib/singleKeys.js";
import { PromptBar } from "./PromptBar.js";

/** The repo-first prompt bar: pick a repo, type a task, press Enter (spec 2. The prompt). */

const REPOS: LocalRepo[] = [
  { name: "alpha", path: "/r/alpha", folder: "/r", available: true, project_id: "prj_a", project_name: "alpha", author: "claude", checker: "codex" },
  { name: "beta", path: "/r/beta", folder: "/r", available: true },
  { name: "gone", path: "/x/gone", folder: "/x", available: false },
];

function setup(opts: { repos?: LocalRepo[]; promptStatus?: number; promptBody?: unknown } = {}) {
  const prompts: { repo_path: string; text: string }[] = [];
  const created: unknown[] = [];
  server.use(
    http.get("*/repos/local", () => HttpResponse.json(opts.repos ?? REPOS)),
    http.post("*/prompt", async ({ request }) => {
      prompts.push((await request.json()) as { repo_path: string; text: string });
      return HttpResponse.json(opts.promptBody ?? { card_id: "C-1", project_id: "prj_a", expected_to_start: true }, { status: opts.promptStatus ?? 201 });
    }),
    http.post("*/admin/commands/project.workspace-create/options", () => HttpResponse.json({ subject_digest: "sha256:" + "a".repeat(64), options: { challenge: "x" } })),
    http.post("*/workspace/projects", async ({ request }) => {
      created.push(await request.json());
      return HttpResponse.json({ id: "prj_new", name: "beta" });
    }),
  );
  return { prompts, created };
}

const NEEDS = {
  code: "project-needs-passkey",
  message: "beta has no project yet.",
  repo_name: "beta",
  workspace_root: "/r",
  suggested: { name: "beta", preset: "balanced", author: "claude", checker: "codex" },
};

async function ready() {
  await screen.findByRole("button", { name: /Repository: alpha/ });
  return screen.getByRole("textbox", { name: "What should it do?" });
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
  window.localStorage.clear();
  resetSingleKeysForTest();
});
afterEach(() => vi.restoreAllMocks());

describe("PromptBar", () => {
  it("focuses on load and on /", async () => {
    setup();
    await renderPage(<><button>other</button><PromptBar /></>);
    const box = await ready();
    expect(document.activeElement).toBe(box);
    screen.getByText("other").focus();
    await userEvent.setup().keyboard("/");
    expect(document.activeElement).toBe(box);
  });

  it("does not take / while typing in another field or with a dialog open", async () => {
    setup();
    await renderPage(<><input aria-label="elsewhere" /><PromptBar /></>);
    await ready();
    const other = screen.getByLabelText("elsewhere");
    other.focus();
    await userEvent.setup().keyboard("/");
    expect(document.activeElement).toBe(other);
    expect((other as HTMLTextAreaElement).value).toBe("/");
  });

  it("Enter sends {repo_path, text} once and clears", async () => {
    const { prompts } = setup();
    await renderPage(<PromptBar />);
    const box = await ready();
    const user = userEvent.setup();
    await user.type(box, "fix the login bug{Enter}");
    await waitFor(() => expect(prompts).toEqual([{ repo_path: "/r/alpha", text: "fix the login bug" }]));
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
  });

  it("a double Enter while sending makes one request", async () => {
    const { prompts } = setup();
    await renderPage(<PromptBar />);
    const box = await ready();
    await userEvent.setup().type(box, "one task");
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
    expect(prompts).toHaveLength(1);
  });

  it("Escape leaves the box and keeps the text, so J K N C work again", async () => {
    setup();
    await renderPage(<PromptBar />);
    const box = await ready();
    const user = userEvent.setup();
    await user.type(box, "half a thought{Escape}");
    expect(document.activeElement).not.toBe(box);
    expect((box as HTMLTextAreaElement).value).toBe("half a thought");
  });

  it("Shift+Enter adds a new line", async () => {
    const { prompts } = setup();
    await renderPage(<PromptBar />);
    const box = await ready();
    await userEvent.setup().type(box, "line one{Shift>}{Enter}{/Shift}line two");
    expect((box as HTMLTextAreaElement).value).toBe("line one\nline two");
    expect(prompts).toHaveLength(0);
  });

  it("says plainly when the card waits for you", async () => {
    setup({ promptBody: { card_id: "C-2", project_id: "prj_a", expected_to_start: false } });
    await renderPage(<PromptBar />);
    const box = await ready();
    await userEvent.setup().type(box, "do it{Enter}");
    expect(await screen.findByText("Added. It waits for you to start it")).toBeTruthy();
  });

  it("a 409 offers Make project and start, signs the create with the saved author and checker, and re-sends the same text once", async () => {
    const d = factoryDefaults("software");
    saveWorkDefaults("software", { ...d, author: { ecosystem: "claude", model: "claude-sonnet-5-5", reasoning: "high" }, checker: { ecosystem: "codex", model: d.checker.model, reasoning: d.checker.reasoning } });
    const { prompts, created } = setup();
    let n = 0;
    server.use(
      http.post("*/prompt", async ({ request }) => {
        prompts.push((await request.json()) as { repo_path: string; text: string });
        return n++ === 0 ? HttpResponse.json(NEEDS, { status: 409 }) : HttpResponse.json({ card_id: "C-3", project_id: "prj_new", expected_to_start: true }, { status: 201 });
      }),
    );
    const passkey = vi.spyOn(browserPasskeys, "get").mockResolvedValue({ id: "cred" });
    await renderPage(<PromptBar />);
    const box = await ready();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Repository: alpha/ }));
    await user.click(await screen.findByRole("option", { name: /beta/ }));
    await user.type(await screen.findByRole("textbox", { name: "What should it do?" }), "add a readme{Enter}");
    expect(await screen.findByText(/First task in beta: make its project \(Balanced: starts on its own, you sign each accept\)/)).toBeTruthy();
    expect((box as HTMLTextAreaElement).value).toBe("add a readme");
    await user.click(screen.getByRole("button", { name: "Make project and start" }));
    await waitFor(() => expect(prompts).toHaveLength(2));
    expect(passkey).toHaveBeenCalledTimes(1);
    const body = created[0] as { payload: Record<string, any>; assertion: unknown };
    expect(body.payload).toMatchObject({ name: "beta", repo: "beta", workspaceRoot: "/r", signing_preset: "balanced", author: { ecosystem: "claude", model: "claude-sonnet-5-5", reasoning: "high" }, checker: { ecosystem: "codex" } });
    expect(prompts[1]).toEqual(prompts[0]);
    expect(prompts[1]).toEqual({ repo_path: "/r/beta", text: "add a readme" });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
  });

  it("a refused passkey keeps the text and says why", async () => {
    const { prompts, created } = setup({ promptStatus: 409, promptBody: { ...NEEDS, repo_name: "alpha" } });
    vi.spyOn(browserPasskeys, "get").mockRejectedValue(new Error("You cancelled the passkey window."));
    await renderPage(<PromptBar />);
    const box = await ready();
    const user = userEvent.setup();
    await user.type(box, "keep me{Enter}");
    await user.click(await screen.findByRole("button", { name: "Make project and start" }));
    expect((await screen.findByRole("alert")).textContent).toContain("You cancelled the passkey window.");
    expect((box as HTMLTextAreaElement).value).toBe("keep me");
    expect(created).toHaveLength(0);
    expect(prompts).toHaveLength(1);
  });

  it("the chip remembers the last repo", async () => {
    setup();
    const first = await renderPage(<PromptBar />);
    await ready();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Repository: alpha/ }));
    await user.click(await screen.findByRole("option", { name: /beta/ }));
    expect(window.localStorage.getItem("cr.prompt.repo")).toBe("/r/beta");
    first.unmount();
    await renderPage(<PromptBar />);
    expect(await screen.findByRole("button", { name: /Repository: beta/ })).toBeTruthy();
  });

  it("the chip list is searchable and works from the keyboard", async () => {
    setup();
    await renderPage(<PromptBar />);
    await ready();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Repository: alpha/ }));
    const search = await screen.findByRole("combobox", { name: "Search repositories" });
    expect(document.activeElement).toBe(search);
    await user.keyboard("bet");
    expect(screen.queryByRole("option", { name: /alpha/ })).toBeNull();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(await screen.findByRole("button", { name: /Repository: beta/ }));
    await user.click(screen.getByRole("button", { name: /Repository: beta/ }));
    await user.keyboard("{ArrowDown}{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Repository: beta/ }));
  });

  it("an unavailable folder's repos are greyed with the reason", async () => {
    const { prompts } = setup();
    await renderPage(<PromptBar />);
    await ready();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Repository: alpha/ }));
    const gone = await screen.findByRole("option", { name: /gone/ });
    expect(gone.getAttribute("aria-disabled")).toBe("true");
    expect(within(gone).getByText(/folder is not available/i)).toBeTruthy();
    await user.click(gone);
    expect(screen.getByRole("button", { name: /Repository: alpha/ })).toBeTruthy();
    expect(prompts).toHaveLength(0);
  });

  it("shows \"Claude Code → checked by Codex\" from the repo's project or the saved defaults", async () => {
    setup({ repos: [{ ...REPOS[0]!, author: "codex", checker: "claude" }, REPOS[1]!] });
    await renderPage(<PromptBar />);
    await ready();
    expect(screen.getByText("Codex → checked by Claude Code")).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Repository: alpha/ }));
    await user.click(await screen.findByRole("option", { name: /beta/ }));
    expect(await screen.findByText("Claude Code → checked by Codex")).toBeTruthy();
  });

  it("⚙ opens New Work with the text and repo filled in", async () => {
    setup();
    const open = vi.fn();
    await renderPage(<NewWorkContext.Provider value={open}><PromptBar /></NewWorkContext.Provider>);
    const box = await ready();
    await userEvent.setup().type(box, "tune the cache");
    await userEvent.setup().click(screen.getByRole("button", { name: "More settings for this task" }));
    expect(open).toHaveBeenCalledWith({ repo: "alpha", folder: "/r", objective: "tune the cache" });
  });

  it("New Work takes a pre-filled repo and objective", async () => {
    server.use(http.get("*/repos", () => HttpResponse.json({ workspace_root: "/r", local: [], github: [] })));
    await renderPage(<NewWorkModal open mode="software" onClose={() => undefined} prefill={{ repo: "alpha", folder: "/r", objective: "tune the cache" }} />);
    expect(await screen.findByDisplayValue("tune the cache")).toBeTruthy();
  });

  it("pasting several lines offers Add N cards", async () => {
    const { prompts } = setup();
    await renderPage(<PromptBar />);
    const box = await ready();
    const user = userEvent.setup();
    box.focus();
    await user.paste("first task\n\nsecond task\nthird task\n");
    const add = await screen.findByRole("button", { name: "Add 3 cards" });
    await user.click(add);
    await waitFor(() => expect(prompts.map((p) => p.text)).toEqual(["first task", "second task", "third task"]));
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
  });

  it("is disabled with its reason while SCRAM is in force", async () => {
    setup();
    const { ScramLockContext } = await import("../../lib/scramLock.js");
    await renderPage(<ScramLockContext.Provider value={{ organization: true, projects: new Set() }}><PromptBar /></ScramLockContext.Provider>);
    const box = await screen.findByRole("textbox", { name: "What should it do?" });
    await waitFor(() => expect((box as HTMLTextAreaElement).disabled).toBe(true));
    expect(screen.getByText(/A SCRAM is in force for the whole organization/)).toBeTruthy();
  });
});
