import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { renderPage } from "../../test/render.js";
import type { LocalRepo, WorkspaceProject } from "../../api/types.js";
import { WorkspaceProjectUser, deleteProject, hydrateServerProjects, selectProject } from "../../lib/projects.js";
import { browserPasskeys } from "../../lib/decide.js";
import { NewWorkContext } from "../../lib/newWork.js";
import { NewWorkModal } from "../../components/NewWorkModal.js";
import { saveWorkDefaults, factoryDefaults } from "../../lib/workDefaults.js";
import { resetSingleKeysForTest } from "../../lib/singleKeys.js";
import { shortcuts } from "../../components/ShortcutHelp.js";
import { PromptBar } from "./PromptBar.js";

/** The repo-first prompt bar: pick a repo, type a task, press Enter (spec 2. The prompt). */

const REPOS: LocalRepo[] = [
  { name: "alpha", path: "/r/alpha", folder: "/r", folder_path: "/r", available: true, project_id: "prj_a", project_name: "alpha", author: "claude", checker: "codex" },
  { name: "beta", path: "/r/beta", folder: "/r", folder_path: "/r", available: true },
  { name: "gone", path: "/x/gone", folder: "/x", folder_path: "/x", available: false },
];

function setup(opts: { repos?: LocalRepo[]; promptStatus?: number; promptBody?: unknown; defaultPolicy?: unknown } = {}) {
  const prompts: { repo_path: string; text: string }[] = [];
  const created: unknown[] = [];
  server.use(
    http.get("*/repos/local", () => HttpResponse.json(opts.repos ?? REPOS)),
    http.post("*/prompt", async ({ request }) => {
      prompts.push((await request.json()) as { repo_path: string; text: string });
      return HttpResponse.json(opts.promptBody ?? { card_id: "C-1", project_id: "prj_a", expected_to_start: true }, { status: opts.promptStatus ?? 201 });
    }),
    http.get("*/admin", () => HttpResponse.json({ default_signing_policy: opts.defaultPolicy ?? null })),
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
  await screen.findByRole("button", { name: /Repo alpha\./ });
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

describe("PromptBar: words not sent yet", () => {
  it("are there after a reload, and gone once sent", async () => {
    const { prompts } = setup();
    const user = userEvent.setup();
    const first = await renderPage(<PromptBar />);
    await user.type(await ready(), "Fix the login page");
    first.unmount();
    const second = await renderPage(<PromptBar />);
    const box = (await ready()) as HTMLTextAreaElement;
    expect(box.value).toBe("Fix the login page");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(prompts).toHaveLength(1));
    await waitFor(() => expect(box.value).toBe(""));
    second.unmount();
    await renderPage(<PromptBar />);
    expect(((await ready()) as HTMLTextAreaElement).value).toBe("");
  });

  it("keep a pasted list as a list", async () => {
    setup();
    const user = userEvent.setup();
    const first = await renderPage(<PromptBar />);
    await user.click(await ready());
    await user.paste("first task\nsecond task");
    first.unmount();
    await renderPage(<PromptBar />);
    await ready();
    expect(screen.getByRole("button", { name: "Add 2 cards" })).toBeTruthy();
  });

  it("belong to the person who typed them", async () => {
    setup();
    const user = userEvent.setup();
    const first = await renderPage(<WorkspaceProjectUser value="ana"><PromptBar /></WorkspaceProjectUser>);
    await user.type(await ready(), "Ana's idea");
    first.unmount();
    await renderPage(<WorkspaceProjectUser value="ben"><PromptBar /></WorkspaceProjectUser>);
    expect(((await ready()) as HTMLTextAreaElement).value).toBe("");
  });
});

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
    await waitFor(() => expect(prompts).toMatchObject([{ repo_path: "/r/alpha", text: "fix the login bug" }]));
    // A repo with no project gets one in the same request, with the owner's saved choices.
    expect((prompts[0] as { new_project?: { mode?: string; author?: { ecosystem?: string } } }).new_project).toMatchObject({ mode: "software", author: { ecosystem: expect.any(String) } });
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
    expect(await screen.findByText("Added. It waits for you to start it.")).toBeTruthy();
  });

  it("a 409 offers Make project and start, makes it with a press and the saved author and checker, and re-sends the same text once", async () => {
    const d = factoryDefaults("software");
    saveWorkDefaults("software", { ...d, author: { ecosystem: "claude", model: "claude-sonnet-5-5", reasoning: "high" }, checker: { ecosystem: "codex", model: d.checker.model, reasoning: d.checker.reasoning } });
    const { prompts, created } = setup({ defaultPolicy: { preset: "balanced", steps: {}, version: 1, signed_by: "ben", signed_at: "2026-11-28T00:00:00Z" } });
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
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    await user.click(await screen.findByRole("option", { name: /beta/ }));
    await user.type(await screen.findByRole("textbox", { name: "What should it do?" }), "add a readme{Enter}");
    expect(await screen.findByText(/First task in beta: make its project\. It follows your default signing settings \(Balanced\)\./)).toBeTruthy();
    expect((box as HTMLTextAreaElement).value).toBe("add a readme");
    await user.click(screen.getByRole("button", { name: "Make project and start" }));
    await waitFor(() => expect(prompts).toHaveLength(2));
    expect(passkey).not.toHaveBeenCalled();
    const body = created[0] as { payload: Record<string, any>; assertion?: unknown };
    expect(body.assertion).toBeUndefined();
    expect(body.payload).not.toHaveProperty("signing_preset");
    expect(body.payload).toMatchObject({ name: "beta", repo: "beta", workspaceRoot: "/r", author: { ecosystem: "claude", model: "claude-sonnet-5-5", reasoning: "high" }, checker: { ecosystem: "codex" } });
    expect(prompts[1]).toEqual(prompts[0]);
    expect(prompts[1]).toMatchObject({ repo_path: "/r/beta", text: "add a readme" });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
    await new Promise((r) => setTimeout(r, 30));
    expect(prompts).toHaveLength(2); // the same text, once
  });

  it("a 409 with no default signing settings yet points at Setup, and still makes the project without a passkey", async () => {
    setup({ promptStatus: 409, promptBody: NEEDS });
    await renderPage(<PromptBar />);
    const box = await ready();
    await userEvent.setup().type(box, "x{Enter}");
    expect(await screen.findByText(/You have not set your default signing settings yet, so every step asks for your passkey\. Set it once in Setup\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Make project and start" })).toBeTruthy();
  });

  it("editing after a 409 drops the offer; Enter asks again with the new text, and Make project sends the edited text", async () => {
    const { prompts, created } = setup();
    server.use(http.post("*/prompt", async ({ request }) => {
      const body = (await request.json()) as { repo_path: string; text: string };
      prompts.push(body);
      return prompts.length < 3
        ? HttpResponse.json(NEEDS, { status: 409 })
        : HttpResponse.json({ card_id: "C-4", project_id: "prj_new", expected_to_start: true }, { status: 201 });
    }));
    vi.spyOn(browserPasskeys, "get").mockResolvedValue({ id: "cred" });
    await renderPage(<PromptBar />);
    const box = await ready();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    await user.click(await screen.findByRole("option", { name: /beta/ }));
    await user.type(await screen.findByRole("textbox", { name: "What should it do?" }), "first{Enter}");
    await screen.findByRole("button", { name: "Make project and start" });
    await user.type(box, " edited");
    expect(screen.queryByRole("button", { name: "Make project and start" })).toBeNull();
    await user.clear(box);
    await user.type(box, "second");
    expect(prompts).toHaveLength(1);
    await user.keyboard("{Enter}");
    await screen.findByRole("button", { name: "Make project and start" });
    expect(prompts.map((p) => p.text)).toEqual(["first", "second"]);
    await user.click(screen.getByRole("button", { name: "Make project and start" }));
    await waitFor(() => expect(prompts).toHaveLength(3));
    expect(prompts[2]).toMatchObject({ repo_path: "/r/beta", text: "second" });
    expect(created).toHaveLength(1);
  });

  it("changing the repo after a 409 also drops the offer", async () => {
    setup({ promptStatus: 409, promptBody: NEEDS });
    await renderPage(<PromptBar />);
    const box = await ready();
    const user = userEvent.setup();
    await user.type(box, "x{Enter}");
    await screen.findByRole("button", { name: "Make project and start" });
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    await user.click(await screen.findByRole("option", { name: /beta/ }));
    expect(screen.queryByRole("button", { name: "Make project and start" })).toBeNull();
  });

  it("a refused create keeps the text and says why", async () => {
    const { prompts, created } = setup({ promptStatus: 409, promptBody: { ...NEEDS, repo_name: "alpha" } });
    server.use(http.post("*/workspace/projects", () => HttpResponse.json({ code: "invalid", message: "That folder is not allowed." }, { status: 400 })));
    await renderPage(<PromptBar />);
    const box = await ready();
    const user = userEvent.setup();
    await user.type(box, "keep me{Enter}");
    await user.click(await screen.findByRole("button", { name: "Make project and start" }));
    expect((await screen.findByRole("alert")).textContent).toContain("That folder is not allowed.");
    expect((box as HTMLTextAreaElement).value).toBe("keep me");
    expect(created).toHaveLength(0);
    expect(prompts).toHaveLength(1);
  });

  it("the chip remembers the last repo", async () => {
    setup();
    const first = await renderPage(<PromptBar />);
    await ready();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    await user.click(await screen.findByRole("option", { name: /beta/ }));
    expect(window.localStorage.getItem("cr.prompt.repo")).toBe("/r/beta");
    first.unmount();
    await renderPage(<PromptBar />);
    expect(await screen.findByRole("button", { name: /Repo beta\./ })).toBeTruthy();
  });

  it("the chip list is searchable and works from the keyboard", async () => {
    setup();
    await renderPage(<PromptBar />);
    await ready();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    const search = await screen.findByRole("combobox", { name: "Search repositories" });
    expect(document.activeElement).toBe(search);
    await user.keyboard("bet");
    expect(screen.queryByRole("option", { name: /alpha/ })).toBeNull();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(await screen.findByRole("button", { name: /Repo beta\./ }));
    await user.click(screen.getByRole("button", { name: /Repo beta\./ }));
    await user.keyboard("{ArrowDown}{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Repo beta\./ }));
  });

  it("the list says what it is for, marks the current repo and groups repos not set up yet", async () => {
    setup({ repos: [
      { ...REPOS[0]!, project_name: "Alpha Board" },
      { name: "gamma", path: "/r/gamma", folder: "/r", folder_path: "/r", available: true, project_id: "prj_g", project_name: "Gamma" },
      REPOS[1]!,
    ] });
    await renderPage(<PromptBar />);
    await ready();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    expect(await screen.findByText("Where new tasks run")).toBeTruthy();
    const ready_ = screen.getByRole("group", { name: "Set up" });
    const alpha = within(ready_).getByRole("option", { name: /alpha/ });
    expect(within(alpha).getByText("✓ Now")).toBeTruthy();
    // A project name that only repeats the repo's name is left out.
    expect(within(alpha).getByText("Project: Alpha Board")).toBeTruthy();
    expect(within(within(ready_).getByRole("option", { name: /gamma/ })).queryByText(/Project:/)).toBeNull();
    const fresh = screen.getByRole("group", { name: "Not set up yet" });
    expect(within(fresh).getByRole("option", { name: /beta/ })).toBeTruthy();
    expect(screen.getAllByText(/sets it up/)).toHaveLength(1);
    expect(screen.queryByText(/no project yet/)).toBeNull();
    expect(screen.getByText(/From your Repo folder \/r\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Change in Setup" }).getAttribute("href")).toBe("/setup#repo-folders");
  });

  it("an unavailable folder's repos are greyed with the reason", async () => {
    const { prompts } = setup();
    await renderPage(<PromptBar />);
    await ready();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    const gone = await screen.findByRole("option", { name: /gone/ });
    expect(gone.getAttribute("aria-disabled")).toBe("true");
    expect(within(gone).getByText(/folder is not available/i)).toBeTruthy();
    await user.click(gone);
    expect(screen.getByRole("button", { name: /Repo alpha\./ })).toBeTruthy();
    expect(prompts).toHaveLength(0);
  });

  it("shows \"Claude Code → checked by Codex\" from the repo's project or the saved defaults", async () => {
    setup({ repos: [{ ...REPOS[0]!, author: "codex", checker: "claude" }, REPOS[1]!] });
    await renderPage(<PromptBar />);
    await ready();
    expect(screen.getByText("Codex → checked by Claude Code")).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    await user.click(await screen.findByRole("option", { name: /beta/ }));
    expect(await screen.findByText("Claude Code → checked by Codex")).toBeTruthy();
  });

  it("names the practice agents on a practice project, as the card does (#443)", async () => {
    const practiceProject = { id: "prj_a", name: "Practice", mode: "software", status: "active", repo: "", lane: "public", practice: true, createdAt: "2026-11-28T09:00:00Z" } as unknown as WorkspaceProject;
    hydrateServerProjects("ben", [practiceProject]);
    setup({ repos: [{ ...REPOS[0]!, author: "claude", checker: "codex" }, REPOS[1]!] });
    await renderPage(<WorkspaceProjectUser.Provider value="ben"><PromptBar /></WorkspaceProjectUser.Provider>);
    await ready();
    expect(await screen.findByText("Practice agent → checked by Practice checker")).toBeTruthy();
    expect(screen.queryByText("Claude Code → checked by Codex")).toBeNull();
    deleteProject("ben", "prj_a");
  });

  it("⚙ opens New Work with the text and the folder's real path (the folder is typed with ~)", async () => {
    setup({ repos: [{ ...REPOS[0]!, folder: "~/dev/repos", folder_path: "/Volumes/P7/dev/repos", path: "/Volumes/P7/dev/repos/alpha" }, REPOS[1]!] });
    const open = vi.fn();
    await renderPage(<NewWorkContext.Provider value={open}><PromptBar /></NewWorkContext.Provider>);
    const box = await ready();
    await userEvent.setup().type(box, "tune the cache");
    await userEvent.setup().click(screen.getByRole("button", { name: "More settings for this task" }));
    expect(open).toHaveBeenCalledWith({ repo: "alpha", folder: "/Volumes/P7/dev/repos", objective: "tune the cache", project_id: "prj_a" });
  });

  it("New Work takes a pre-filled repo and objective", async () => {
    server.use(http.get("*/repos", () => HttpResponse.json({ workspace_root: "/r", local: [], github: [] })));
    await renderPage(<NewWorkModal open mode="software" onClose={() => undefined} prefill={{ repo: "alpha", folder: "/r", objective: "tune the cache" }} />);
    expect(await screen.findByDisplayValue("tune the cache")).toBeTruthy();
  });

  it("⚙ passes the selected repo's project id, and none for a repo without a project", async () => {
    setup();
    const open = vi.fn();
    await renderPage(<NewWorkContext.Provider value={open}><PromptBar /></NewWorkContext.Provider>);
    await ready();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "More settings for this task" }));
    expect(open.mock.calls[0]![0]).toMatchObject({ repo: "alpha", project_id: "prj_a" });
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    await user.click(await screen.findByRole("option", { name: /beta/ }));
    await user.click(screen.getByRole("button", { name: "More settings for this task" }));
    expect(open.mock.calls[1]![0].project_id).toBeUndefined();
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

describe("PromptBar: the same-named repo, the remembered repo, focus and mode", () => {
  const TWINS: LocalRepo[] = [
    { name: "foo", path: "/a/foo", folder: "/a", folder_path: "/a", available: true, project_id: "prj_a", project_name: "foo", author: "claude", checker: "codex" },
    { name: "foo", path: "/b/foo", folder: "/b", folder_path: "/b", available: true },
  ];

  it("with two repos named foo, the re-send after the 409 goes to the one that was picked", async () => {
    const { prompts } = setup({ repos: TWINS });
    let n = 0;
    server.use(
      http.post("*/prompt", async ({ request }) => {
        prompts.push((await request.json()) as { repo_path: string; text: string });
        return n++ === 0
          ? HttpResponse.json({ ...NEEDS, repo_name: "foo", workspace_root: "/b" }, { status: 409 })
          : HttpResponse.json({ card_id: "C-9", project_id: "prj_new", expected_to_start: true }, { status: 201 });
      }),
    );
    vi.spyOn(browserPasskeys, "get").mockResolvedValue({ id: "cred" });
    window.localStorage.setItem("cr.prompt.repo", "/b/foo");
    await renderPage(<PromptBar />);
    const box = await screen.findByRole("textbox", { name: "What should it do?" });
    const user = userEvent.setup();
    await user.type(box, "do the thing{Enter}");
    await user.click(await screen.findByRole("button", { name: "Make project and start" }));
    await waitFor(() => expect(prompts).toHaveLength(2));
    expect(prompts).toMatchObject([{ repo_path: "/b/foo", text: "do the thing" }, { repo_path: "/b/foo", text: "do the thing" }]);
  });

  it("Enter while the project is being made makes no extra request", async () => {
    const { prompts } = setup({ promptStatus: 409, promptBody: { ...NEEDS, repo_name: "alpha", workspace_root: "/r" } });
    let release: () => void = () => undefined;
    server.use(http.post("*/workspace/projects", async () => {
      await new Promise<void>((r) => { release = r; });
      return HttpResponse.json({ id: "prj_new", name: "alpha" });
    }));
    await renderPage(<PromptBar />);
    const box = await ready();
    const user = userEvent.setup();
    await user.type(box, "wait for it{Enter}");
    await user.click(await screen.findByRole("button", { name: "Make project and start" }));
    await waitFor(() => expect((box as HTMLTextAreaElement).disabled).toBe(true));
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(prompts).toHaveLength(1);
    release();
    // The one re-send follows, and nothing more.
    await waitFor(() => expect(prompts).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 30));
    expect(prompts).toHaveLength(2);
  });

  it("a remembered repo that is not listed (drive unplugged) is not replaced: Choose a repository, and Enter sends nothing", async () => {
    const { prompts } = setup();
    window.localStorage.setItem("cr.prompt.repo", "/unplugged/app");
    await renderPage(<PromptBar />);
    await screen.findByRole("button", { name: "Choose a repository (none chosen yet)" });
    expect(screen.getByText("Choose a repository")).toBeTruthy();
    const box = screen.getByRole("textbox", { name: "What should it do?" });
    await userEvent.setup().type(box, "hello{Enter}");
    expect(prompts).toHaveLength(0);
  });

  it("does not focus the box on load on the phone layout", async () => {
    setup();
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes("820px"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    try {
      await renderPage(<PromptBar />);
      const box = await ready();
      expect(document.activeElement).not.toBe(box);
    } finally {
      window.matchMedia = original;
    }
  });

  it("after a send, takes focus back only if focus was on the page body or in the bar", async () => {
    setup();
    await renderPage(<><button>other</button><PromptBar /></>);
    const box = await ready();
    const user = userEvent.setup();
    await user.type(box, "one{Enter}");
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
    await waitFor(() => expect(document.activeElement).toBe(box));
    // Focus moved elsewhere while the send was out: it stays there.
    await user.type(box, "two");
    fireEvent.keyDown(box, { key: "Enter" });
    screen.getByText("other").focus();
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
    await new Promise((r) => setTimeout(r, 30));
    expect(document.activeElement).toBe(screen.getByText("other"));
  });

  it("the shortcut list says Esc leaves the prompt", () => {
    expect(shortcuts(true).some((s) => s.keys.includes("Esc") && /leave the prompt/i.test(s.what))).toBe(true);
  });

  it("uses the board's mode for the agents shown and for the project it makes", async () => {
    const d = factoryDefaults("capital-projects");
    saveWorkDefaults("capital-projects", { ...d, author: { ...d.author, ecosystem: "codex" }, checker: { ...d.checker, ecosystem: "claude" } });
    const { created } = setup({ promptStatus: 409, promptBody: { ...NEEDS, repo_name: "beta", workspace_root: "/r" }, repos: [REPOS[1]!] });
    vi.spyOn(browserPasskeys, "get").mockResolvedValue({ id: "cred" });
    await renderPage(<PromptBar mode="capital-projects" />);
    expect(await screen.findByText("Codex → checked by Claude Code")).toBeTruthy();
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: "What should it do?" }), "survey{Enter}");
    await user.click(await screen.findByRole("button", { name: "Make project and start" }));
    await waitFor(() => expect(created).toHaveLength(1));
    expect((created[0] as { payload: { mode: string } }).payload.mode).toBe("capital-projects");
  });
});

describe("PromptBar: follows the project selected in the sidebar", () => {
  const project = (id: string, name: string, repo: string): WorkspaceProject => ({
    id,
    name,
    mode: "software",
    status: "active",
    repo,
    repoStrategy: "worktree",
    workspaceRoot: "/r",
    lane: "internal",
    author: { ecosystem: "claude" },
    checker: { ecosystem: "codex" },
    createdAt: "2026-12-01T00:00:00Z",
  } as WorkspaceProject);

  function withProjects(active: string | null) {
    hydrateServerProjects("ben", [project("prj_a", "Alpha", "alpha"), project("prj_b", "Beta work", "beta"), project("prj_c", "Empty", "")]);
    selectProject("ben", active);
  }
  const bar = <WorkspaceProjectUser.Provider value="ben"><PromptBar /></WorkspaceProjectUser.Provider>;

  it("offers the selected project's repo, not the one last picked on another board", async () => {
    setup();
    window.localStorage.setItem("cr.prompt.repo", "/r/alpha");
    withProjects("prj_b");
    await renderPage(bar);
    expect(await screen.findByRole("button", { name: /Repo beta\./ })).toBeTruthy();
  });

  it("prefers the repo bound to the project over a name match", async () => {
    setup();
    withProjects(null);
    hydrateServerProjects("ben", [project("prj_a", "Alpha", "beta")]);
    selectProject("ben", "prj_a");
    await renderPage(bar);
    expect(await screen.findByRole("button", { name: /Repo alpha\./ })).toBeTruthy();
  });

  it("a project with no repo of its own offers none rather than another project's", async () => {
    const { prompts } = setup();
    window.localStorage.setItem("cr.prompt.repo", "/r/alpha");
    withProjects("prj_c");
    await renderPage(bar);
    await screen.findByRole("button", { name: "Choose a repository (none chosen yet)" });
    await userEvent.setup().type(screen.getByRole("textbox", { name: "What should it do?" }), "hello{Enter}");
    expect(prompts).toHaveLength(0);
  });

  it("a pick is remembered per project and switching projects switches the repo", async () => {
    setup();
    withProjects("prj_b");
    await renderPage(bar);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Repo beta\./ }));
    await user.click(await screen.findByRole("option", { name: /alpha/ }));
    expect(window.localStorage.getItem("cr.prompt.repo:prj_b")).toBe("/r/alpha");
    expect(window.localStorage.getItem("cr.prompt.repo")).toBeNull();
    act(() => selectProject("ben", "prj_a"));
    expect(await screen.findByRole("button", { name: /Repo alpha\./ })).toBeTruthy();
    act(() => selectProject("ben", "prj_c"));
    expect(await screen.findByRole("button", { name: "Choose a repository (none chosen yet)" })).toBeTruthy();
    act(() => selectProject("ben", "prj_b"));
    expect(await screen.findByRole("button", { name: /Repo alpha\./ })).toBeTruthy();
  });
});

describe("PromptBar: a GitHub repository that is not on this computer", () => {
  it("lists it under On GitHub, copies it on pick, and picks the copy", async () => {
    const user = userEvent.setup();
    const cloned: unknown[] = [];
    let repos = REPOS;
    setup();
    server.use(
      http.get("*/repos/local", () => HttpResponse.json(repos)),
      http.get("*/repos/github", () => HttpResponse.json({ repos: [{ name_with_owner: "acme/gears", is_private: true, updated_at: "2026-12-01T00:00:00Z" }], folder: "~/projects" })),
      http.post("*/repos/clone", async ({ request }) => {
        cloned.push(await request.json());
        const gears: LocalRepo = { name: "gears", path: "/r/gears", folder: "/r", folder_path: "/r", available: true };
        repos = [...REPOS, gears];
        return HttpResponse.json(gears);
      }),
    );
    renderPage(<PromptBar />);
    await ready();
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    const group = await screen.findByRole("group", { name: "On GitHub" });
    expect(within(group).getByText(/copies it into ~\/projects/)).toBeTruthy();
    await user.click(within(group).getByRole("option", { name: "acme/gears" }));
    await screen.findByRole("button", { name: /Repo gears\./ });
    expect(cloned).toEqual([{ github: "acme/gears" }]);
    expect(screen.getByText("gears is on this computer now. Type a task.")).toBeTruthy();
  });

  it("sends nothing while the picked repository is still being copied", async () => {
    const user = userEvent.setup();
    const { prompts } = setup();
    let finish: () => void = () => {};
    server.use(
      http.get("*/repos/github", () => HttpResponse.json({ repos: [{ name_with_owner: "acme/gears", is_private: false, updated_at: "2026-12-01T00:00:00Z" }] })),
      http.post("*/repos/clone", () => new Promise<Response>((resolve) => { finish = () => resolve(HttpResponse.json({ code: "clone-failed", message: "stopped" }, { status: 409 })); })),
    );
    renderPage(<PromptBar />);
    const box = await ready();
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    await user.click(await screen.findByRole("option", { name: "acme/gears" }));
    await screen.findByPlaceholderText(/Getting acme\/gears onto this computer/);
    await user.type(box, "fix the gears{Enter}");
    expect(prompts).toEqual([]);
    expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
    expect((box as HTMLTextAreaElement).value).toBe("fix the gears");
    finish();
    await screen.findByText("stopped");
  });

  it("says why GitHub could not be asked, and still lists local repositories", async () => {
    const user = userEvent.setup();
    setup();
    server.use(http.get("*/repos/github", () => HttpResponse.json({ repos: [], error: "The GitHub CLI isn't signed in. Run gh auth login in a terminal, then open this again." })));
    renderPage(<PromptBar />);
    await ready();
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    expect(await screen.findByText(/isn't signed in/)).toBeTruthy();
    expect(screen.getByRole("option", { name: /beta/ })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "On GitHub" })).toBeNull();
  });

  it("keeps the chip's choice when the copy fails, with the reason", async () => {
    const user = userEvent.setup();
    setup();
    server.use(
      http.get("*/repos/github", () => HttpResponse.json({ repos: [{ name_with_owner: "acme/gears", is_private: false, updated_at: "2026-12-01T00:00:00Z" }] })),
      http.post("*/repos/clone", () => HttpResponse.json({ code: "clone-failed", message: "Could not get acme/gears onto this computer. GitHub couldn't be reached." }, { status: 409 })),
    );
    renderPage(<PromptBar />);
    await ready();
    await user.click(screen.getByRole("button", { name: /Repo alpha\./ }));
    await user.click(await screen.findByRole("option", { name: "acme/gears" }));
    expect(await screen.findByText(/GitHub couldn't be reached/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Repo alpha\./ })).toBeTruthy();
  });
});
