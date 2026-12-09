import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { renderPage } from "../../test/render.js";
import { DIGEST, pkg, view } from "../../test/fixtures.js";
import type { ActionDescriptor, CaptureView, Run } from "../../api/types.js";
import { BoardReviewDrawer } from "./BoardReviewDrawer.js";
import { CaptureDrawer } from "./CaptureDrawer.js";
import { PromptBar } from "./PromptBar.js";
import { CardActions } from "./CardActions.js";
import type { BoardCard } from "./useBoardData.js";
import { capturePlan, checkoutOf, composeCaptureText, splitCaptureText, wordsPlan } from "./WordsPlan.js";

const act = (command: string, allowed = true, extra: Partial<ActionDescriptor> = {}): ActionDescriptor =>
  ({ command, label: command, allowed, signature: "none", ...extra }) as ActionDescriptor;
const run = (over: Partial<Run> = {}): Run =>
  ({ id: "R-1", package_id: "WP-1", package_revision: 0, role: "author", agent_baseline: "a", runtime: { kind: "local", provider: "claude", model: "m" }, round: 1, status: "running", queued_at: "2026-12-08T09:00:00Z", ...over }) as Run;

afterEach(() => window.localStorage.clear());

describe("wordsPlan: when the words can change", () => {
  const v = (status: string, over: Record<string, unknown> = {}) => view({ draft_etag: '"e1"', ...over } as never, { status } as never);
  it("lets a draft edit in place", () => {
    expect(wordsPlan(v("draft"), [act("draft.edit")]).kind).toBe("edit");
  });
  it("says why a draft in guided preparation cannot", () => {
    const plan = wordsPlan(v("draft", { preparation_enrolled: true }), [act("draft.edit", false)]);
    expect(plan).toMatchObject({ kind: "refused" });
    expect((plan as { why: string }).why).toMatch(/guided preparation/);
  });
  it("uses the server's own reason when it refuses the draft edit", () => {
    const plan = wordsPlan(v("draft"), [act("draft.edit", false, { reason: "Only a draft can be edited" })]);
    expect(plan).toEqual({ kind: "refused", why: "Only a draft can be edited." });
  });
  it("offers edit and run again once an agent has the work, if sending it back is open", () => {
    expect(wordsPlan(v("in-work"), [act("return")]).kind).toBe("rerun");
    expect(wordsPlan(v("in-verification"), [act("return")]).kind).toBe("rerun");
  });
  it("gives the server's reason when sending it back is closed", () => {
    const plan = wordsPlan(v("in-work"), [act("return", false, { reason: "Needs a qualified person", change: "Ask the lead" })]);
    expect(plan).toEqual({ kind: "refused", why: "Needs a qualified person. Ask the lead." });
  });
  it("keeps accepted and closed work as signed", () => {
    expect(wordsPlan(v("accepted"), []).kind).toBe("refused");
    expect(wordsPlan(v("closed"), []).kind).toBe("refused");
  });
});

describe("capture words", () => {
  const cap = (over: Partial<CaptureView> = {}): CaptureView =>
    ({ schema_version: "0.1.0", id: "C-1", text: "[mode:software] [project-id:prj_a] [repo:alpha]\n\nFix the loging bug", source: "web", created_at: "2026-12-08T09:00:00Z", disposition: "pending", lane: "internal", ...over }) as CaptureView;
  it("splits the header from what was typed and puts it back", () => {
    const { header, typed } = splitCaptureText(cap().text);
    expect(typed).toBe("Fix the loging bug");
    expect(composeCaptureText(header, "Fix the login bug")).toBe("[mode:software] [project-id:prj_a] [repo:alpha]\n\nFix the login bug");
    expect(composeCaptureText("", " plain ")).toBe("plain");
  });
  it("reuses the same worktree", () => {
    const c = cap({ checkout: { repo: "alpha", root: "/r", path: "/r/.worktrees/alpha/x", branch: "cr/x" } as never });
    expect(checkoutOf(c)).toEqual({ repo: "alpha", local_path: "/r/.worktrees/alpha/x", branch: "cr/x", workspace_root: "/r" });
  });
  it("refuses attachments, answered and taken-in captures in words", () => {
    expect(capturePlan(cap()).kind).toBe("edit");
    expect(capturePlan(cap({ text: 'hello\n\n```attachment name="a.txt" encoding="base64"\nQUJD\n```' })).kind).toBe("refused");
    expect(capturePlan(cap({ disposition: "answered" })).kind).toBe("refused");
    expect(capturePlan(cap({ package_ids: ["P-1"] })).kind).toBe("refused");
  });
});

function serveCard(status: string, opts: { actions?: ActionDescriptor[]; put?: (req: Request) => Response | Promise<Response>; extra?: Record<string, unknown>; puts?: { etag: string | null; body: any }[] } = {}) {
  server.use(
    http.get("*/admin", () => HttpResponse.json({ members: [], registry: { qualifications: [] }, projects: [] })),
    http.get("*/packages/:id/person-verifications", () => HttpResponse.json([])),
    http.get("*/packages/:id/actions", () => HttpResponse.json(opts.actions ?? [act("draft.edit")])),
    http.get("*/packages/:id", () => HttpResponse.json(view({ draft_etag: '"e1"', ...(opts.extra ?? {}) } as never, { id: "WP-1", title: "Fix the loging bug", objective: "Fix the loging bug in the sign-in page.", status } as never))),
    http.put("*/packages/:id", async ({ request }) => {
      if (opts.puts) opts.puts.push({ etag: request.headers.get("if-match"), body: await request.clone().json() });
      if (opts.put) return opts.put(request);
      const body = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json(body, { headers: { ETag: '"e2"' } });
    }),
  );
}

async function openDrawer() {
  await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
  return screen.findByRole("complementary", { name: "Review WP-1" });
}

describe("editing a draft in the drawer", () => {
  it("shows a pencil with a name, and Enter in the title saves with If-Match", async () => {
    const puts: { etag: string | null; body: any }[] = [];
    serveCard("draft", { puts });
    const drawer = await openDrawer();
    const user = userEvent.setup();
    await user.click(await within(drawer).findByRole("button", { name: "Edit" }));
    const title = within(drawer).getByRole("textbox", { name: "Title" });
    expect((title as HTMLInputElement).value).toBe("Fix the loging bug");
    expect((within(drawer).getByRole("textbox", { name: "Request" }) as HTMLTextAreaElement).value).toBe("Fix the loging bug in the sign-in page.");
    await user.clear(title);
    await user.type(title, "Fix the login bug{Enter}");
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.etag).toBe('"e1"');
    expect(puts[0]!.body.title).toBe("Fix the login bug");
    expect(puts[0]!.body.objective).toBe("Fix the loging bug in the sign-in page.");
    await waitFor(() => expect(within(drawer).queryByRole("textbox", { name: "Title" })).toBeNull());
  });

  it("opens by double-clicking the title, and Escape cancels without saving", async () => {
    const puts: { etag: string | null; body: any }[] = [];
    serveCard("draft", { puts });
    const drawer = await openDrawer();
    const user = userEvent.setup();
    await user.dblClick(await within(drawer).findByRole("heading", { level: 2, name: "Fix the loging bug" }));
    const title = within(drawer).getByRole("textbox", { name: "Title" });
    await user.type(title, " more");
    await user.keyboard("{Escape}");
    expect(within(drawer).queryByRole("textbox", { name: "Title" })).toBeNull();
    expect(within(drawer).getByRole("heading", { level: 2, name: "Fix the loging bug" })).toBeTruthy();
    expect(puts).toHaveLength(0);
  });

  it("opens straight into the editor when asked to (from the card's menu)", async () => {
    serveCard("draft");
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" startEditing onClose={() => {}} />);
    expect(await screen.findByRole("textbox", { name: "Title" })).toBeTruthy();
  });

  it("on a conflict says so, keeps what was typed, and Reload keeps it too", async () => {
    serveCard("draft", { put: () => HttpResponse.json({ code: "stale", message: "This draft changed since you opened it. Reload and review it before saving." }, { status: 409 }) });
    const drawer = await openDrawer();
    const user = userEvent.setup();
    await user.click(await within(drawer).findByRole("button", { name: "Edit" }));
    const title = within(drawer).getByRole("textbox", { name: "Title" });
    await user.clear(title);
    await user.type(title, "Fix the login bug");
    await user.click(within(drawer).getByRole("button", { name: "Save" }));
    expect((await within(drawer).findByRole("alert")).textContent).toBe("This card changed. Reload and try again.");
    expect((within(drawer).getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Fix the login bug");
    await user.click(within(drawer).getByRole("button", { name: "Reload" }));
    await within(drawer).findByText(/Your words are kept/);
    expect((within(drawer).getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Fix the login bug");
  });

  it("explains next to the control why a card in guided preparation cannot be edited", async () => {
    serveCard("draft", { extra: { preparation_enrolled: true }, actions: [act("draft.edit", false, { reason: "Use preparation editing" })] });
    const drawer = await openDrawer();
    const button = await within(drawer).findByRole("button", { name: "Edit, not available" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    const why = within(drawer).getAllByText(/guided preparation/)[0]!;
    expect(button.getAttribute("aria-describedby")).toBe(why.id);
    await userEvent.click(button);
    expect(within(drawer).queryByRole("textbox", { name: "Title" })).toBeNull();
  });

  it("says accepted work keeps its words", async () => {
    serveCard("accepted", { actions: [] });
    const drawer = await openDrawer();
    expect(await within(drawer).findByRole("button", { name: "Edit, not available" })).toBeTruthy();
    expect(within(drawer).getAllByText(/stay as they were signed/).length).toBeGreaterThan(0);
  });
});

describe("edit and run again", () => {
  it("stops the run, sends the card back with the new words, saves them and releases it, in that order", async () => {
    const calls: string[] = [];
    let state: "in-work" | "draft" = "in-work";
    let saved: Record<string, unknown> | null = null;
    let returnReason = "";
    server.use(
      http.get("*/admin", () => HttpResponse.json({ members: [], registry: { qualifications: [] }, projects: [] })),
      http.get("*/packages/:id/person-verifications", () => HttpResponse.json([])),
      http.get("*/packages/:id/actions", () => HttpResponse.json(state === "in-work" ? [act("return"), act("reject")] : [act("release"), act("draft.edit")])),
      http.get("*/packages/:id", () =>
        HttpResponse.json(
          state === "in-work"
            ? view({ runs: [run()] }, { id: "WP-1", title: "Fix the loging bug", objective: "Fix the loging bug.", status: "in-work" })
            : view({ draft_etag: '"r1"', runs: [run({ status: "stopped" })] }, { id: "WP-1", revision: 1, title: "Fix the loging bug", objective: "Fix the loging bug.", status: "draft", ...(saved ? (saved as object) : {}) }),
        ),
      ),
      http.post("*/packages/:id/runs/:runId/stop", () => {
        calls.push("stop");
        return HttpResponse.json(run({ status: "stopped" }));
      }),
      http.post("*/packages/:id/decisions", async ({ request }) => {
        const b = (await request.json()) as { kind: string; reason?: string };
        calls.push(b.kind);
        if (b.kind === "return") {
          state = "draft";
          returnReason = b.reason ?? "";
        }
        return HttpResponse.json({ kind: b.kind, id: `D-${b.kind}` });
      }),
      http.put("*/packages/:id", async ({ request }) => {
        calls.push(`put:${request.headers.get("if-match")}`);
        saved = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(saved, { headers: { ETag: '"r2"' } });
      }),
    );
    const drawer = await openDrawer();
    const user = userEvent.setup();
    const button = await within(drawer).findByRole("button", { name: "Edit and run again" });
    await user.click(button);
    expect(within(drawer).getByText(/kept as recorded/)).toBeTruthy();
    const title = within(drawer).getByRole("textbox", { name: "Title" });
    await user.clear(title);
    await user.type(title, "Fix the login bug");
    await user.click(within(drawer).getByRole("button", { name: "Save and run again" }));
    await waitFor(() => expect(calls).toEqual(["stop", "return", 'put:"r1"', "release"]));
    expect(returnReason).toContain("Title: Fix the login bug");
    expect(saved).toMatchObject({ title: "Fix the login bug" });
  });

  it("keeps the words and says so when the card could not be sent back", async () => {
    serveCard("in-work", { actions: [act("return")], extra: { runs: [] } });
    server.use(http.post("*/packages/:id/decisions", () => HttpResponse.json({ code: "stale", message: "That revision is no longer current" }, { status: 409 })));
    const drawer = await openDrawer();
    const user = userEvent.setup();
    await user.click(await within(drawer).findByRole("button", { name: "Edit and run again" }));
    const title = within(drawer).getByRole("textbox", { name: "Title" });
    await user.clear(title);
    await user.type(title, "New words");
    await user.click(within(drawer).getByRole("button", { name: "Save and run again" }));
    expect((await within(drawer).findByRole("alert")).textContent).toBe("This card changed. Reload and try again.");
    expect((within(drawer).getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("New words");
  });
});

describe("a capture intake has not taken in", () => {
  const cap = {
    schema_version: "0.1.0", id: "C-1", text: "[mode:software] [project-id:prj_a] [repo:alpha]\n\nFix the loging bug", source: "web", created_at: "2026-12-08T09:00:00Z", disposition: "pending", lane: "internal",
    checkout: { repo: "alpha", root: "/r", path: "/r/.worktrees/alpha/fix", branch: "cr/fix" },
  } as unknown as CaptureView;

  it("adds a corrected copy in the same worktree and dismisses the first", async () => {
    const calls: string[] = [];
    let made: any;
    server.use(
      http.post("*/captures", async ({ request }) => {
        calls.push("capture");
        made = await request.json();
        return HttpResponse.json({ id: "C-2" }, { status: 201 });
      }),
      http.post("*/captures/C-1/dismiss", () => {
        calls.push("dismiss");
        return HttpResponse.json({});
      }),
    );
    const onReplaced = vi.fn();
    await renderPage(<CaptureDrawer capture={cap} onClose={() => {}} onReplaced={onReplaced} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const box = screen.getByRole("textbox", { name: "What should it do?" });
    expect((box as HTMLTextAreaElement).value).toBe("Fix the loging bug");
    await user.clear(box);
    await user.type(box, "Fix the login bug");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onReplaced).toHaveBeenCalledWith("C-2"));
    expect(calls).toEqual(["capture", "dismiss"]);
    expect(made.text).toBe("[mode:software] [project-id:prj_a] [repo:alpha]\n\nFix the login bug");
    expect(made.checkout).toEqual({ repo: "alpha", local_path: "/r/.worktrees/alpha/fix", branch: "cr/fix", workspace_root: "/r" });
    expect(made.lane).toBe("internal");
  });

  it("keeps the words when the corrected copy is refused, and never dismisses the first", async () => {
    let dismissed = false;
    server.use(
      http.post("*/captures", () => HttpResponse.json({ code: "too-large", message: "The text is too long" }, { status: 400 })),
      http.post("*/captures/C-1/dismiss", () => {
        dismissed = true;
        return HttpResponse.json({});
      }),
    );
    await renderPage(<CaptureDrawer capture={cap} onClose={() => {}} startEditing />);
    const user = userEvent.setup();
    const box = await screen.findByRole("textbox", { name: "What should it do?" });
    await user.type(box, " now");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The text is too long");
    expect((screen.getByRole("textbox", { name: "What should it do?" }) as HTMLTextAreaElement).value).toBe("Fix the loging bug now");
    expect(dismissed).toBe(false);
  });

  it("explains why an answered request cannot be edited", async () => {
    await renderPage(<CaptureDrawer capture={{ ...cap, disposition: "answered" } as CaptureView} onClose={() => {}} />);
    expect(await screen.findByRole("button", { name: "Edit, not available" })).toBeTruthy();
    expect(screen.getByText(/already answered/)).toBeTruthy();
  });
});

describe("right after sending", () => {
  it("offers Edit on the card a single send just made", async () => {
    server.use(
      http.get("*/repos/local", () => HttpResponse.json([{ name: "alpha", path: "/r/alpha", folder: "/r", folder_path: "/r", available: true, project_id: "prj_a", project_name: "alpha", author: "claude", checker: "codex" }])),
      http.post("*/prompt", () => HttpResponse.json({ card_id: "C-9", project_id: "prj_a", expected_to_start: true }, { status: 201 })),
      http.get("*/admin", () => HttpResponse.json({ default_signing_policy: null })),
    );
    const onEditSent = vi.fn();
    await renderPage(<PromptBar onEditSent={onEditSent} />);
    const box = await screen.findByRole("textbox", { name: "What should it do?" });
    await screen.findByRole("button", { name: /Repo alpha\. Change where new tasks run/ });
    const user = userEvent.setup();
    await user.type(box, "Fix the loging bug{Enter}");
    await user.click(await screen.findByRole("button", { name: "Edit the card you just added" }));
    expect(onEditSent).toHaveBeenCalledWith("C-9");
  });
});

describe("Edit in the card's menu", () => {
  const allow = (command: string): ActionDescriptor => ({ command, label: command, allowed: true, signature: "direct" });
  const card = (status: string): BoardCard =>
    ({ pkg: pkg({ id: "WP-7", title: "Pump curve memo", status: status as never }), kinds: ["doc"], column: "ready", next: { tone: "needs", text: "x" }, runActive: false, lastKnown: false, nuclear: false, offered: [allow("release")], digest: DIGEST }) as BoardCard;

  it("lists Edit for a draft and calls back when chosen", async () => {
    const onEdit = vi.fn();
    await renderPage(<CardActions card={card("draft")} onEdit={onEdit} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Move to, Pump curve memo/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("calls it Edit and run again once an agent has the work", async () => {
    await renderPage(<CardActions card={card("in-work")} onEdit={() => {}} />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Move to, Pump curve memo/ }));
    expect(await screen.findByRole("menuitem", { name: "Edit and run again" })).toBeTruthy();
  });

  it("has no Edit item for accepted work", async () => {
    await renderPage(<CardActions card={card("accepted")} onEdit={() => {}} />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Move to, Pump curve memo/ }));
    expect(screen.queryByRole("menuitem", { name: /^Edit/ })).toBeNull();
  });
});
