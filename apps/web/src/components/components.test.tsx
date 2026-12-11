import { beforeEach, describe, expect, it } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../test/server.js";
import { renderPage } from "../test/render.js";
import { DIGEST, view } from "../test/fixtures.js";
import { CaptureBox, CAPTURE_LIMIT, captureBoxHeader } from "./CaptureBox.js";
import { CAPTURE_LIMITS } from "../lib/attachments.js";
import { captureMatchesScope } from "../lib/projects.js";
import { DecisionBar } from "./DecisionBar.js";
import { Inbox } from "../pages/Inbox.js";
import { RecentCaptures } from "./Captures.js";
import { RunCard, canRequeue, canStop, runStatusText } from "./RunLog.js";
import { independenceText } from "../lib/format.js";
import type { Run, WorkspaceProject } from "../api/types.js";
import type { Passkeys } from "../lib/decide.js";

/** What the server says this person may sign on WP-0001: the listed decisions allowed, the rest refused. */
function offer(allowed: string[], refusal = { reason: "The package is not in a state where this decision applies.", change: "Wait for the package to reach that step." }) {
  const all = ["release", "accept", "accept-with-findings", "return", "reject"];
  server.use(http.get("*/packages/WP-0001/actions", () => HttpResponse.json(all.map((k) => allowed.includes(k)
    ? { command: k, label: k, allowed: true, signature: "direct" }
    : { command: k, label: k, allowed: false, signature: "direct", reason_code: "not-allowed", ...refusal }))));
}

describe("capture", () => {
  it("tags a capture with the open project, so it shows on that project's Board (WEB-5)", () => {
    const project = { id: "prj_a", name: "Pump house", mode: "capital-projects" } as WorkspaceProject;
    const other = { id: "prj_b", name: "Other", mode: "capital-projects" } as WorkspaceProject;
    const text = captureBoxHeader(project) + "Check the sump pump sizing";
    expect(text.startsWith("[mode:capital-projects] [project-id:prj_a]\n\n")).toBe(true);
    const cap = { schema_version: "0.1.0", id: "C-9", text, source: "web", created_at: "2026-11-28T10:00:00Z" } as const;
    expect(captureMatchesScope(cap, "capital-projects", project)).toBe(true);
    expect(captureMatchesScope(cap, "capital-projects", other)).toBe(false);
    // With no project open, nothing is added and the capture reads as before.
    expect(captureBoxHeader(null)).toBe("");
  });

  it("sends the text as a web capture", async () => {
    let body: unknown;
    server.use(
      http.post("*/captures", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          { schema_version: "0.1.0", id: "C-1", text: "x", source: "web", created_at: "2026-10-22T10:00:00Z", disposition: "pending" },
          { status: 201 },
        );
      }),
    );
    await renderPage(<CaptureBox />);
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: "What needs doing?" }), "Review the relief valve sizing calculation");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(body).toEqual({ text: "Review the relief valve sizing calculation", source: "web", lane: "internal" }));
    await waitFor(() => expect((screen.getByRole("textbox", { name: "What needs doing?" }) as HTMLTextAreaElement).value).toBe(""));
  });

  it("sends an attached file as an attachment fence and shows its name, never the base64", async () => {
    let body: { text?: string } = {};
    server.use(
      http.post("*/captures", async ({ request }) => {
        body = (await request.json()) as { text: string };
        return HttpResponse.json(
          { schema_version: "0.1.0", id: "C-2", text: "x", source: "web", created_at: "2026-10-22T10:00:00Z" },
          { status: 201 },
        );
      }),
    );
    const { container } = await renderPage(<CaptureBox />);
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: "What needs doing?" }), "Draft a scope of work from these field notes");
    const file = new File(["P-101"], "field-notes.txt", { type: "text/plain" });
    const input = container.querySelector("#capture-file") as HTMLInputElement;
    await user.upload(input, file);
    expect(await screen.findByText("field-notes.txt")).toBeTruthy();
    expect(container.textContent).not.toContain("UC0xMDE=");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(body.text).toBe('Draft a scope of work from these field notes\n\n```attachment name="field-notes.txt" encoding="base64"\nUC0xMDE=\n```'),
    );
  });

  it("reads its limits from the generated capture contract the API also enforces", async () => {
    const limits = (await import("../../../../spec/generated/json-schema/CaptureLimits.json")).default.properties;
    expect(CAPTURE_LIMIT).toBe(limits.visible_text.const);
    expect(CAPTURE_LIMITS.attachments).toBe(limits.attachments.const);
    expect(CAPTURE_LIMITS.attachmentBytes).toBe(limits.attachment_bytes.const);
  });

  it("keeps a capture within the attachment count and says which file was left out", async () => {
    const { container } = await renderPage(<CaptureBox />);
    const user = userEvent.setup();
    const input = container.querySelector("#capture-file") as HTMLInputElement;
    const files = Array.from({ length: CAPTURE_LIMITS.attachments + 1 }, (_, i) => new File(["x"], `note-${i}.txt`, { type: "text/plain" }));
    await user.upload(input, files);
    expect(await screen.findByText(`note-${CAPTURE_LIMITS.attachments - 1}.txt`)).toBeTruthy();
    expect(screen.queryByText(`note-${CAPTURE_LIMITS.attachments}.txt`)).toBeNull();
    expect((await screen.findByRole("alert")).textContent).toBe(
      `One capture can carry up to ${CAPTURE_LIMITS.attachments} files. note-${CAPTURE_LIMITS.attachments}.txt was not added.`,
    );
  });

  it("refuses a capture over the contract limit before sending", async () => {
    let called = false;
    server.use(
      http.post("*/captures", () => {
        called = true;
        return HttpResponse.json({}, { status: 201 });
      }),
    );
    await renderPage(<CaptureBox />);
    const user = userEvent.setup();
    const box = screen.getByRole("textbox", { name: "What needs doing?" });
    await user.click(box);
    await user.paste("y".repeat(CAPTURE_LIMIT + 1));
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("Too long"));
    expect(called).toBe(false);
  });
});

describe("decision flow", () => {
  const passkeys = (calls: unknown[]): Passkeys => ({
    async get(options) {
      calls.push(options);
      return { id: "cred-1", response: { signature: "sig" }, type: "public-key" };
    },
    async create() {
      return {};
    },
  });

  it("asks for the digest, signs it with the passkey and sends the signed decision", async () => {
    const sent: unknown[] = [];
    const signed: unknown[] = [];
    server.use(
      http.post("*/packages/WP-0001/decisions/options", async ({ request }) => {
        sent.push(["options", await request.json()]);
        return HttpResponse.json({ subject_digest: DIGEST, options: { challenge: "abc", rpId: "localhost" } });
      }),
      http.post("*/packages/WP-0001/decisions", async ({ request }) => {
        sent.push(["decide", await request.json()]);
        return HttpResponse.json(
          {
            schema_version: "0.1.0",
            id: "D-1",
            package_id: "WP-0001",
            package_revision: 3,
            kind: "accept",
            actor: { kind: "human", id: "ben" },
            subject_digest: DIGEST,
            assertion: { credential_id: "cred-1", authenticator_data: "a", client_data_json: "c", signature: "s" },
            decided_at: "2026-10-22T10:00:00Z",
          },
          { status: 201 },
        );
      }),
    );
    const v = view(
      {
        pre_check: {
          schema_version: "0.1.0",
          package_id: "WP-0001",
          package_revision: 3,
          output: { path: "out/site-plan.pdf", digest: DIGEST },
          method: "agent-pre-check",
          verifier: "site-checker",
          evidence: [],
          findings: [],
          outcome: "pass",
        },
      },
      { status: "in-verification", revision: 3 },
    );
    offer(["accept", "return", "reject"]);
    await renderPage(<DecisionBar view={v} passkeys={passkeys(signed)} />);
    expect(screen.getByText("sha256:ab12cd34ef56")).toBeTruthy();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Accept" }));
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Accept recorded.");
    expect(signed).toEqual([{ challenge: "abc", rpId: "localhost" }]);
    expect(sent).toEqual([
      ["options", { kind: "accept", package_revision: 3, expected_subject_digest: DIGEST }],
      [
        "decide",
        {
          kind: "accept",
          package_revision: 3,
          assertion: { id: "cred-1", response: { signature: "sig" }, type: "public-key" },
        },
      ],
    ]);
  });

  it("offers no Accept on Safety work until a person verification covers the current work (ruling 16)", async () => {
    const pass = (covers: boolean) => ({ id: "pv1", package_revision: 3, outcome: "pass", covers_current_subject: covers });
    let verifs: unknown[] = [];
    server.use(http.get("*/packages/WP-0001/person-verifications", () => HttpResponse.json(verifs)));
    offer(["accept", "accept-with-findings", "return"]);
    const v = view({}, { status: "in-verification", revision: 3, grade: "safety" });
    const first = await renderPage(<DecisionBar view={v} passkeys={passkeys([])} />);
    expect(await screen.findByRole("button", { name: "Return with direction" })).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText(/A person verification of the current work must come before/).length).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Accept with findings/ })).toBeNull();
    first.unmount();
    // A pass that no longer covers the current work (the output changed within the revision) is not enough.
    verifs = [pass(false)];
    const second = await renderPage(<DecisionBar view={v} passkeys={passkeys([])} />);
    expect(await screen.findByRole("button", { name: "Return with direction" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    second.unmount();
    verifs = [pass(true)];
    await renderPage(<DecisionBar view={v} passkeys={passkeys([])} />);
    expect(await screen.findByRole("button", { name: "Accept" })).toBeTruthy();
  });

  it("withdraws Accept when a refresh of the person verifications fails after a covering pass", async () => {
    let fail = false;
    server.use(http.get("*/packages/WP-0001/person-verifications", () =>
      fail ? HttpResponse.json({ code: "boom" }, { status: 500 }) : HttpResponse.json([{ id: "pv1", package_revision: 3, outcome: "pass", covers_current_subject: true }])));
    offer(["accept", "return"]);
    const v = view({}, { status: "in-verification", revision: 3, grade: "safety" });
    const { qc } = await renderPage(<DecisionBar view={v} passkeys={passkeys([])} />);
    expect(await screen.findByRole("button", { name: "Accept" })).toBeTruthy();
    fail = true;
    await act(async () => void (await qc.refetchQueries({ queryKey: ["person-verifications"] })));
    expect(await screen.findByText(/The person verifications could not be read, so Accept is not offered/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });

  it("does not offer Accept while a refresh of a cached covering pass is in flight", async () => {
    let hold: Promise<void> | undefined;
    server.use(http.get("*/packages/WP-0001/person-verifications", async () => {
      if (hold) await hold;
      return HttpResponse.json([{ id: "pv1", package_revision: 3, outcome: "pass", covers_current_subject: true }]);
    }));
    offer(["accept", "return"]);
    const v = view({}, { status: "in-verification", revision: 3, grade: "safety" });
    const { qc } = await renderPage(<DecisionBar view={v} passkeys={passkeys([])} />);
    expect(await screen.findByRole("button", { name: "Accept" })).toBeTruthy();
    let release!: () => void;
    hold = new Promise<void>((r) => (release = r));
    act(() => void qc.invalidateQueries({ queryKey: ["person-verifications"] }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Accept" })).toBeNull());
    await act(async () => release());
    expect(await screen.findByRole("button", { name: "Accept" })).toBeTruthy();
  });

  it("reads the person verifications again on Accept and sends no decision when no pass covers the work", async () => {
    let covering = true;
    let asked = false;
    server.use(
      http.get("*/packages/WP-0001/person-verifications", () =>
        HttpResponse.json(covering ? [{ id: "pv1", package_revision: 3, outcome: "pass", covers_current_subject: true }] : [{ id: "pv1", package_revision: 3, outcome: "pass", covers_current_subject: false }])),
      http.post("*/packages/WP-0001/decisions/options", () => {
        asked = true;
        return HttpResponse.json({ subject_digest: DIGEST, options: { challenge: "abc" } });
      }),
    );
    offer(["accept", "return"]);
    const signed: unknown[] = [];
    const v = view({}, { status: "in-verification", revision: 3, grade: "safety" });
    await renderPage(<DecisionBar view={v} passkeys={passkeys(signed)} />);
    const button = await screen.findByRole("button", { name: "Accept" });
    // The work changed since the page read its verifications; the cached pass no longer covers it.
    covering = false;
    await userEvent.setup().click(button);
    expect(await screen.findByText(/A person verification of the current work must come before Accept/, { selector: "[role=alert]" })).toBeTruthy();
    expect(asked).toBe(false);
    expect(signed).toEqual([]);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Accept" })).toBeNull());
  });

  it("stops before signing when the package changed since the page loaded", async () => {
    const signed: unknown[] = [];
    let decided = false;
    server.use(
      http.post("*/packages/WP-0001/decisions/options", () =>
        HttpResponse.json({ subject_digest: { algorithm: "sha256", value: "ff".repeat(32) }, options: { challenge: "new" } }),
      ),
      http.post("*/packages/WP-0001/decisions", () => {
        decided = true;
        return HttpResponse.json({}, { status: 201 });
      }),
    );
    offer(["release", "reject"]);
    await renderPage(<DecisionBar view={view({}, { status: "draft", revision: 0 })} passkeys={passkeys(signed)} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Release" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("changed since you opened it"));
    expect(signed).toEqual([]);
    expect(decided).toBe(false);
  });

  it("offers a note before signing a rejection, but never requires one", async () => {
    const signed: unknown[] = [];
    offer(["release", "reject"]);
    await renderPage(<DecisionBar view={view({}, { status: "draft", revision: 0 })} passkeys={passkeys(signed)} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Close card" }));
    expect(screen.getByRole("textbox", { name: "Why close this card?" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Sign: Close card" }) as HTMLButtonElement).disabled).toBe(false);
    expect(signed).toEqual([]);
  });

  it("labels acceptance Accept whatever the package role", async () => {
    const v = view(
      {
        pre_check: {
          schema_version: "0.1.0",
          package_id: "WP-0001",
          package_revision: 0,
          output: { path: "out/scope-of-work.md", digest: DIGEST },
          method: "agent-pre-check",
          verifier: "site-checker",
          evidence: [],
          findings: [],
          outcome: "pass",
        },
      },
      {
        status: "in-verification",
        agent_assignment: [{ role: "scope-of-work", agent_baseline: "scope-of-work", baseline_revision: 1 }],
      },
    );
    offer(["accept", "return", "reject"]);
    await renderPage(<DecisionBar view={v} passkeys={passkeys([])} />);
    expect(await screen.findByRole("button", { name: "Accept" })).toBeTruthy();
  });

  it("requires direction before returning a package", async () => {
    const signed: unknown[] = [];
    let decided: unknown;
    server.use(
      http.post("*/packages/WP-0001/decisions/options", () =>
        HttpResponse.json({ subject_digest: DIGEST, options: { challenge: "xyz" } }),
      ),
      http.post("*/packages/WP-0001/decisions", async ({ request }) => {
        decided = await request.json();
        return HttpResponse.json(
          {
            schema_version: "0.1.0",
            id: "D-2",
            package_id: "WP-0001",
            package_revision: 0,
            kind: "return",
            actor: { kind: "human", id: "ben" },
            subject_digest: DIGEST,
            reason: "Use the 100 ft setback.",
            assertion: { credential_id: "cred-1", authenticator_data: "a", client_data_json: "c", signature: "s" },
            decided_at: "2026-10-22T10:00:00Z",
          },
          { status: 201 },
        );
      }),
    );
    offer(["return", "reject"]);
    await renderPage(<DecisionBar view={view({}, { status: "in-work" })} passkeys={passkeys(signed)} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Return with direction" }));
    const sign = screen.getByRole("button", { name: "Sign: Return with direction" });
    expect((sign as HTMLButtonElement).disabled).toBe(false);
    expect(signed).toEqual([]);
    await user.type(screen.getByLabelText("What should change in the next revision?"), "Use the 100 ft setback.");
    await user.click(sign);
    await waitFor(() =>
      expect(decided).toMatchObject({ kind: "return", package_revision: 0, reason: "Use the 100 ft setback." }),
    );
  });

  it("shows the bound revision and digest as a signing readout above the decision buttons", async () => {
    offer(["accept"]);
    await renderPage(<DecisionBar view={view({}, { status: "in-verification", revision: 3 })} passkeys={passkeys([])} />);
    const readout = await screen.findByRole("region", { name: "Signing readout" });
    expect(within(readout).getByText("version 4 (revision 3)")).toBeTruthy();
    expect(within(readout).getByText("Version")).toBeTruthy();
    const button = await screen.findByRole("button", { name: "Accept" });
    // The readout comes before the buttons in the document, so it is read before the person signs.
    expect(readout.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("never disappears: with nothing open to the viewer it says why, what is missing and what would change it", async () => {
    offer([], { reason: "This needs the approver role, which your qualification does not include", change: "An administrator issues you a qualification with that role." });
    await renderPage(<DecisionBar view={view({ binds: "Signing releases revision 0 of WP-0001 as drafted: 1 acceptance criterion and 1 deliverable (sha256:ab12cd34ef56)." }, { status: "draft", revision: 0 })} passkeys={passkeys([])} />);
    expect(await screen.findByText(/which your qualification does not include/)).toBeTruthy();
    expect(screen.getByText(/What would change it: An administrator issues you a qualification/)).toBeTruthy();
    expect(screen.getByText(/Signing releases revision 0 of WP-0001/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Your decision" })).toBeTruthy();
  });

  it("puts away a decision whose permission was withdrawn, and never signs on a failed refresh", async () => {
    offer(["return", "reject"]);
    const { qc } = await renderPage(<DecisionBar view={view({}, { status: "in-work" })} passkeys={passkeys([])} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Return with direction" }));
    expect(screen.getByRole("button", { name: "Sign: Return with direction" })).toBeTruthy();
    // The viewer's qualification is revoked: the next answer refuses everything.
    offer([], { reason: "This needs the reviewer role, which your qualification does not include", change: "An administrator restores it." });
    await qc.invalidateQueries({ queryKey: ["actions"] });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Sign: Return with direction" })).toBeNull());
    expect(screen.getByText(/reviewer role, which your qualification does not include/)).toBeTruthy();
  });

  it("disables signing when a refresh of what the viewer may sign fails", async () => {
    offer(["release", "reject"]);
    const { qc } = await renderPage(<DecisionBar view={view({}, { status: "draft", revision: 0 })} passkeys={passkeys([])} />);
    await screen.findByRole("button", { name: "Release" });
    server.use(http.get("*/packages/WP-0001/actions", () => HttpResponse.json({ code: "error", message: "down" }, { status: 500 })));
    await qc.invalidateQueries({ queryKey: ["actions"] });
    await screen.findByText(/could not be refreshed/);
    expect((screen.getByRole("button", { name: "Release" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says when what the viewer may sign could not be checked", async () => {
    server.use(http.get("*/packages/WP-0001/actions", () => HttpResponse.json({ code: "error", message: "down" }, { status: 500 })));
    await renderPage(<DecisionBar view={view({}, { status: "draft", revision: 0 })} passkeys={passkeys([])} />);
    expect(await screen.findByText("What you may sign could not be checked.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
  });

  it("shows the refusal when the kernel does not allow the decision", async () => {
    server.use(
      http.post("*/packages/WP-0001/decisions/options", () =>
        HttpResponse.json({ subject_digest: DIGEST, options: { challenge: "q" } }),
      ),
      http.post("*/packages/WP-0001/decisions", () =>
        HttpResponse.json({ code: "forbidden", message: "The digest you signed is not the current one." }, { status: 409 }),
      ),
    );
    offer(["release", "reject"]);
    await renderPage(<DecisionBar view={view()} passkeys={passkeys([])} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Release" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "The digest you signed is not the current one.");
  });
});

const attention = (over: Record<string, unknown>) => ({
  kind: "accept", package_id: "WP-1", package_revision: 1, title: "Accept WP-1", detail: "Pre-check passed.", since: "2026-10-22T09:00:00Z",
  risk: { rank: 41, label: "Standard gate" }, href: { to: "/packages/$id", id: "WP-1", hash: "decide" }, ...over,
});

describe("inbox", () => {
  beforeEach(() => {
    // Each test starts with no cursor on this browser, whatever an earlier test's first visit stored.
    window.localStorage.clear();
    server.use(http.get("*/auth/session", () => HttpResponse.json({ registered: true, signed_in: true, user: "ben" })));
  });

  it("keeps the server's gate risk order, says what each signature binds, and keeps others' work apart", async () => {
    // A cursor already stored, so the first visit does not move it and start a later request.
    window.localStorage.setItem("cr.lastSeenSeq:ben", "12");
    server.use(
      http.get("*/inbox", () =>
        HttpResponse.json({
          items: [
            attention({ kind: "lost", package_id: "WP-9", title: "Lost WP-9", detail: "Author run lost", risk: { rank: 20, label: "Outcome unknown" }, href: { to: "/packages/$id", id: "WP-9", hash: "runs" } }),
            attention({ binds: "Signing binds revision 1 of WP-1, 2 outputs and its pre-check (pass, 0 findings) (sha256:ab12cd34ef56).", decisions: ["accept", "return"] }),
          ],
          waiting_on_others: [
            attention({ package_id: "WP-7", title: "Material WP-7", risk: { rank: 40, label: "High consequence gate" }, decisions: [], waiting_on: "someone who is an approver", reason: "This needs the Material grade" }),
          ],
          digest: { head: 12, lines: [] },
        }),
      ),
    );
    await renderPage(<Inbox />);
    await screen.findByText("Accept WP-1");
    const mine = screen.getByRole("list", { name: "2 waiting on you" });
    expect([...mine.querySelectorAll(".office-title")].map((n) => n.textContent)).toEqual(["Lost WP-9", "Accept WP-1"]);
    expect(mine.textContent).toContain("Not sure the run stopped");
    expect(screen.getByText(/Signing binds revision 1 of WP-1/)).toBeTruthy();
    // The choices live in the drawer, not as a sentence on the row.
    expect(screen.queryByText(/You may/)).toBeNull();
    expect(screen.getByRole("link", { name: "Open the runs" }).getAttribute("href")).toBe("/packages/WP-9#runs");
    // Work only someone else may sign is listed apart, with who and why, and not counted as yours.
    expect(mine.textContent).not.toContain("Material WP-7");
    expect(screen.getByText(/Waiting on someone else/)).toBeTruthy();
    expect(screen.getByText(/Waiting on someone who is an approver/)).toBeTruthy();
  });

  it("draws a risk band at each item's left edge by rank, and a short digest only where an item has one", async () => {
    window.localStorage.setItem("cr.lastSeenSeq:ben", "12");
    server.use(
      http.get("*/inbox", () =>
        HttpResponse.json({
          items: [
            attention({ kind: "scram", package_id: undefined, scram_id: "S-1", title: "SCRAM: test", risk: { rank: 0, label: "Security hold" }, href: { to: "/policies", hash: "command-scram.restart" } }),
            attention({ subject_digest: { algorithm: "sha256", value: "ab12cd34ef56aabbcc" }, binds: "Signing binds revision 1.", decisions: ["accept"] }),
          ],
          waiting_on_others: [],
          digest: { head: 12, lines: [] },
        }),
      ),
    );
    await renderPage(<Inbox />);
    await screen.findByText("Accept WP-1");
    const rows = screen.getByRole("list", { name: "2 waiting on you" }).querySelectorAll(":scope > li");
    expect(rows[0]!.querySelector(".risk-band")!.getAttribute("data-level")).toBe("4");
    expect(rows[0]!.querySelector(".risk-band")!.getAttribute("data-tone")).toBe("trip");
    expect(rows[1]!.querySelector(".risk-band")!.getAttribute("data-level")).toBe("1");
    expect(rows[0]!.querySelector(".risk-band svg")!.getAttribute("data-glyph")).toBe("cross");
    expect(rows[1]!.querySelector(".risk-band svg")!.getAttribute("data-glyph")).toBe("bang");
    // A scram item has no digest; the decision has a short one.
    expect(rows[0]!.querySelector(".inbox-more")?.textContent ?? "").not.toContain("sha256:");
    expect(rows[1]!.querySelector(".inbox-more")!.textContent).toContain("sha256:ab12cd34ef56");
  });

  it("shows the digest lines in words and marks them seen, on this person's own cursor", async () => {
    window.localStorage.setItem("cr.lastSeenSeq:dora", "10");
    window.localStorage.setItem("cr.lastSeenSeq:alice", "3");
    const asked: string[] = [];
    server.use(
      http.get("*/auth/session", () => HttpResponse.json({ registered: true, signed_in: true, user: "dora" })),
      http.get("*/inbox", ({ request }) => {
        asked.push(new URL(request.url).search);
        return HttpResponse.json({
          items: [], waiting_on_others: [],
          digest: { head: 15, lines: [
            { topic: "changes", text: "2 packages changed: 2 drafted.", count: 2 },
            { topic: "signatures", text: "No decisions were signed.", count: 0 },
            { topic: "lateness", text: "Nothing has waited on you more than a day.", count: 0 },
            { topic: "disputes", text: "No checks that disagreed are open.", count: 0 },
            { topic: "gates", text: "No gate criteria are open.", count: 0 },
            { topic: "spend", text: "No spend recorded.", count: 0 },
          ] },
        });
      }),
    );
    try {
      await renderPage(<Inbox />);
      expect(await screen.findByText("2 packages changed: 2 drafted.")).toBeTruthy();
      expect(screen.getByText("Nothing waits on you.")).toBeTruthy();
      expect(screen.getByText(/Decisions and held work arrive here as they need you/)).toBeTruthy();
      await waitFor(() => expect(asked).toContain("?since=10"));
      await userEvent.setup().click(screen.getByRole("button", { name: "Mark as seen" }));
      await waitFor(() => expect(window.localStorage.getItem("cr.lastSeenSeq:dora")).toBe("15"));
      await waitFor(() => expect(asked).toContain("?since=15"));
      // Another person's cursor on this browser is untouched.
      expect(window.localStorage.getItem("cr.lastSeenSeq:alice")).toBe("3");
    } finally {
      window.localStorage.removeItem("cr.lastSeenSeq:dora");
      window.localStorage.removeItem("cr.lastSeenSeq:alice");
    }
  });
});

describe("runs that need the owner", () => {
  const lostRun: Run = {
    schema_version: "0.1.0",
    id: "R-lost",
    package_id: "WP-9",
    package_revision: 0,
    role: "author",
    agent_baseline: "author-claude",
    runtime: { kind: "subscription", provider: "claude", model: "default" },
    round: 1,
    status: "lost",
    queued_at: "2026-10-22T10:00:00Z",
    error: "Runner lost: no heartbeat from the daemon.",
  };

  it.each(["requirements-preparer", "technical-preparer"] as const)("does not offer unsupported preparer requeue for %s", async (role) => {
    const run: Run = {...lostRun, role};
    server.use(http.get("*/packages/WP-9/runs/R-lost/log",()=>HttpResponse.json({lines:[]})));
    await renderPage(<RunCard packageId="WP-9" run={run} />);
    expect(canRequeue(run)).toBe(false);
    expect(screen.queryByRole("button",{name:"Requeue this run"})).toBeNull();
  });

  it("opens the full log: plain summary first, every line numbered, and a filter for problem lines", async () => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
    server.use(http.get("*/packages/WP-9/runs/R-lost/log", () => HttpResponse.json({ lines: ["starting", "error: could not read the file", "done"] })));
    await renderPage(<RunCard packageId="WP-9" run={lostRun} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Open full log" }));
    const dlg = screen.getByRole("dialog", { name: /Author log, round 1/ });
    expect(within(dlg).getByText("Runner lost: no heartbeat from the daemon.")).toBeTruthy();
    const log = within(dlg).getByRole("log");
    await waitFor(() => expect(log.querySelectorAll("li").length).toBe(3));
    await user.click(within(dlg).getByLabelText(/Only problem lines \(1\)/));
    expect([...log.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["error: could not read the file"]);
    expect(log.querySelector("li")!.getAttribute("value")).toBe("2");
    await user.click(within(dlg).getByRole("button", { name: "Close full log" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a lost run plainly and lets the owner requeue it once", async () => {
    let posted = "";
    server.use(
      http.get("*/packages/WP-9/runs/R-lost/log", () => HttpResponse.json({ lines: [] })),
      http.post("*/packages/WP-9/runs/R-lost/requeue", ({ request }) => {
        posted = new URL(request.url).pathname;
        return HttpResponse.json({ ...lostRun, id: "R-new", status: "queued", requeue_of: "R-lost" }, { status: 201 });
      }),
    );
    await renderPage(<RunCard packageId="WP-9" run={lostRun} />);
    expect(screen.getByText("Lost: the daemon stopped answering")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Requeue this run" }));
    await waitFor(() => expect(posted).toBe("/packages/WP-9/runs/R-lost/requeue"));
    expect(canRequeue({ ...lostRun, requeued_as: "R-new" })).toBe(false);
    expect(canRequeue({ ...lostRun, status: "running" })).toBe(false);
  });

  it("holds requeue on a run whose outcome is unknown and reconciles it with a signed reason", async () => {
    const unknown: Run = { ...lostRun, id: "R-unk", outcome_unknown: { since: "2026-10-31T00:00:00Z", reason: "lease lapsed" } };
    const signed: unknown[] = [];
    let body: { reason?: string } = {};
    server.use(
      http.get("*/packages/WP-9/runs/R-unk/log", () => HttpResponse.json({ lines: [] })),
      http.post("*/packages/WP-9/runs/R-unk/reconcile/options", () => HttpResponse.json({ subject_digest: { algorithm: "sha256", value: "d".repeat(64) }, options: { challenge: "c" } })),
      http.post("*/packages/WP-9/runs/R-unk/reconcile", async ({ request }) => {
        body = (await request.json()) as { reason?: string };
        return HttpResponse.json({ ...unknown, reconciliation: { disposition: "abandoned", evidence: "x", recorded_at: "2026-10-31T00:00:00Z", by: { kind: "human", id: "ben" } } });
      }),
    );
    const keys: Passkeys = { async get(o) { signed.push(o); return { id: "cred-1", response: { signature: "sig" }, type: "public-key" }; }, async create() { return {}; } };
    await renderPage(<RunCard packageId="WP-9" run={unknown} passkeys={keys} />);
    expect(canRequeue(unknown)).toBe(false);
    expect(screen.queryByRole("button", { name: "Requeue this run" })).toBeNull();
    expect(screen.getByText(/Outcome unknown/)).toBeTruthy();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Why will this run never report?"), "The laptop was wiped");
    await user.click(screen.getByRole("button", { name: "Sign with passkey and reconcile" }));
    await waitFor(() => expect(body.reason).toBe("The laptop was wiped"));
    expect(signed).toHaveLength(1);
    expect(canRequeue({ ...unknown, reconciliation: { disposition: "abandoned", evidence: "x", recorded_at: "2026-10-31T00:00:00Z", by: { kind: "human", id: "ben" } } })).toBe(true);
  });

  it("stops a running run and shows it as stopping until the daemon confirms", async () => {
    const running: Run = { ...lostRun, id: "R-run", status: "running", label: "Run: python3" };
    delete running.error;
    let posted = "";
    server.use(
      http.get("*/packages/WP-9/runs/R-run/log", () => HttpResponse.json({ lines: [] })),
      http.post("*/packages/WP-9/runs/R-run/stop", ({ request }) => {
        posted = new URL(request.url).pathname;
        return HttpResponse.json({ ...running, stop_requested_at: "2026-10-22T12:00:00Z" });
      }),
    );
    await renderPage(<RunCard packageId="WP-9" run={running} />);
    expect(screen.queryByRole("button", { name: "Requeue this run" })).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Stop this run" }));
    await waitFor(() => expect(posted).toBe("/packages/WP-9/runs/R-run/stop"));
    const stopping = { ...running, stop_requested_at: "2026-10-22T12:00:00Z" };
    expect(runStatusText(stopping)).toBe("Stopping: waiting for the daemon to confirm");
    expect(canStop(stopping)).toBe(false);
    expect(canStop({ ...running, status: "queued" })).toBe(true);
  });

});

describe("pre-check independence", () => {
  const held: Run = {
    schema_version: "0.1.0",
    id: "R-chk",
    package_id: "WP-7",
    package_revision: 0,
    role: "pre-check",
    agent_baseline: "unassigned",
    runtime: { kind: "local", provider: "any", model: "any" },
    round: 1,
    status: "queued",
    queued_at: "2026-10-22T10:00:00Z",
    waiting_reason: "Waiting for an independent runtime: install Codex, or proceed with a recorded owner override.",
  };

  it("shows why a pre-check is held and signs the owner's override with the passkey", async () => {
    const sent: unknown[] = [];
    const signed: unknown[] = [];
    const passkeys: Passkeys = {
      async get(options) {
        signed.push(options);
        return { id: "cred-1", response: { signature: "sig" }, type: "public-key" };
      },
      async create() {
        return {};
      },
    };
    server.use(
      http.get("*/packages/WP-7/runs/R-chk/log", () => HttpResponse.json({ lines: [] })),
      http.post("*/packages/WP-7/runs/R-chk/override-independence/options", async ({ request }) => {
        sent.push(["options", await request.json()]);
        return HttpResponse.json({ subject_digest: DIGEST, options: { challenge: "xyz", rpId: "localhost" } });
      }),
      http.post("*/packages/WP-7/runs/R-chk/override-independence", async ({ request }) => {
        sent.push(["override", await request.json()]);
        return HttpResponse.json({ ...held, independence_override: { by: "ben", at: "2026-10-22T11:00:00Z", reason: "No Codex yet" } });
      }),
    );
    await renderPage(<RunCard packageId="WP-7" run={held} passkeys={passkeys} />);
    expect(screen.getByText(held.waiting_reason as string)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Sign with passkey and proceed" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Why may this pre-check run on the author's runtime?"), "No Codex yet");
    await user.click(button);
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toEqual(["options", { reason: "No Codex yet" }]);
    expect(signed).toEqual([{ challenge: "xyz", rpId: "localhost" }]);
    expect(sent[1]).toEqual(["override", { reason: "No Codex yet", assertion: { id: "cred-1", response: { signature: "sig" }, type: "public-key" } }]);
  });

  it("says plainly when a pre-check shared the author's runtime under an override", () => {
    const base = {
      schema_version: "0.1.0" as const,
      package_id: "WP-7",
      package_revision: 0,
      output: { path: "r.md", digest: DIGEST },
      method: "agent-pre-check" as const,
      verifier: "checker-claude",
      evidence: [],
      findings: [],
      outcome: "pass" as const,
    };
    expect(
      independenceText({
        ...base,
        independence: {
          runtime: "shared",
          author_runtime: { kind: "subscription", provider: "claude", model: "default" },
          checker_runtime: { kind: "subscription", provider: "claude", model: "default" },
          owner_override: { by: "ben", at: "2026-10-22T11:00:00Z", reason: "No Codex yet", subject_digest: DIGEST, assertion: { credential_id: "c", authenticator_data: "a", client_data_json: "j", signature: "s" } },
        },
      }),
    ).toBe("Shared runtime: the author and the pre-check both ran on claude, in separate sessions. Owner override by ben: No Codex yet");
    expect(
      independenceText({
        ...base,
        independence: {
          runtime: "independent",
          author_runtime: { kind: "subscription", provider: "claude", model: "default" },
          checker_runtime: { kind: "subscription", provider: "codex", model: "gpt-5-codex" },
        },
      }),
    ).toBe("Independent runtime: the author ran on claude, the pre-check on codex gpt-5-codex.");
  });
});

describe("runtime readiness in the office", () => {
  it("shows a runtime the daemon found not ready, with its reason", async () => {
    server.use(
      http.get("*/auth/session", () => HttpResponse.json({ registered: true, signed_in: true, user: "ben" })),
      http.get("*/inbox", () => HttpResponse.json({ items: [], waiting_on_others: [], digest: { head: 1, lines: [] } })),
      http.get("*/runtimes", () =>
        HttpResponse.json({
          reported_at: "2026-10-22T12:00:00Z",
          runtimes: [
            { runtime: "claude", ready: true, version: "2.1.0", login_checked: false },
            { runtime: "codex", ready: false, reason: "codex is installed but not signed in.", login_checked: true },
          ],
        }),
      ),
    );
    await renderPage(<Inbox />);
    expect(await screen.findByText("Codex can't take work right now.")).toBeTruthy();
    expect(screen.getByText(/not signed in/)).toBeTruthy();
    expect(screen.queryByText(/claude is not ready/)).toBeNull();
  });
});

describe("stranded intake", () => {
  it("shows a failed intake with its error and retries it on request", async () => {
    let requeued = "";
    server.use(
      http.get("*/office", () => HttpResponse.json({ items: [], waiting_on_you: 0 })),
      http.get("*/captures", () =>
        HttpResponse.json([
          {
            schema_version: "0.1.0",
            id: "C-1234abcd",
            text: "Draft a scope of work",
            source: "web",
            created_at: "2026-10-22T10:00:00Z",
            disposition: "pending",
            intake: { run_id: "R-9", status: "failed", error: "model unavailable" },
          },
        ]),
      ),
      http.post("*/packages/C-1234abcd/runs/R-9/requeue", () => {
        requeued = "R-9";
        return HttpResponse.json({}, { status: 201 });
      }),
    );
    await renderPage(<RecentCaptures />);
    expect(await screen.findByText(/Intake failed: model unavailable/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry intake" }));
    await waitFor(() => expect(requeued).toBe("R-9"));
  });
});

describe("data lanes", () => {
  it("sends the chosen lane and says a sensitive lane stays on this computer", async () => {
    let body: unknown;
    server.use(http.post("*/captures", async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ schema_version: "0.1.0", id: "C-9", text: "x", source: "web", created_at: "2026-10-22T10:00:00Z", disposition: "pending" }, { status: 201 });
    }));
    await renderPage(<CaptureBox />);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText("Data lane"), "proprietary");
    expect(screen.getByText(/Stays on this computer until a provider is approved/)).toBeTruthy();
    await user.type(screen.getByRole("textbox"), "Client drawings");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(body).toMatchObject({ text: "Client drawings", lane: "proprietary" }));
  });
});

describe("reading a live run log", () => {
  const running: Run = {
    schema_version: "0.1.0",
    id: "R-live",
    package_id: "WP-9",
    package_revision: 0,
    role: "author",
    agent_baseline: "author-claude",
    runtime: { kind: "subscription", provider: "claude", model: "default" },
    round: 1,
    status: "running",
    queued_at: "2026-10-22T10:00:00Z",
  };

  /** A log the test can grow, as a running agent does. */
  function growingLog(lines: string[]) {
    server.use(http.get("*/packages/WP-9/runs/R-live/log", () => HttpResponse.json({ lines: [...lines] })));
  }
  const refresh = (qc: { invalidateQueries: (o: { queryKey: string[] }) => Promise<void> }) => qc.invalidateQueries({ queryKey: ["runlog", "WP-9", "R-live"] });
  const logText = () => screen.getByLabelText("Author log").textContent;

  it("lets the reader freeze a moving log, counts what arrives meanwhile, and catches up on resume", async () => {
    const lines = ["one", "two"];
    growingLog(lines);
    const { qc } = await renderPage(<RunCard packageId="WP-9" run={running} />);
    await waitFor(() => expect(logText()).toBe("one\ntwo"));
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Pause updates" }));
    lines.push("three", "four");
    await refresh(qc);
    await waitFor(() => expect(screen.getByText("Paused: 2 new lines since you paused.")).toBeTruthy());
    expect(logText()).toBe("one\ntwo");

    await user.click(screen.getByRole("button", { name: "Resume updates" }));
    await waitFor(() => expect(logText()).toBe("one\ntwo\nthree\nfour"));
    expect(screen.queryByText(/new lines since you paused/)).toBeNull();
  });

  it("fetches the log again on resume, so lines that landed after the last poll are not missed", async () => {
    const lines = ["one"];
    growingLog(lines);
    await renderPage(<RunCard packageId="WP-9" run={running} />);
    await waitFor(() => expect(logText()).toBe("one"));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Pause updates" }));
    // Lines land with no poll in between (the next poll is seconds away), as when a run ends.
    lines.push("final");
    await user.click(screen.getByRole("button", { name: "Resume updates" }));
    await waitFor(() => expect(logText()).toBe("one\nfinal"));
  });

  it("says plainly when nothing has arrived while paused", async () => {
    growingLog(["one"]);
    await renderPage(<RunCard packageId="WP-9" run={running} />);
    await waitFor(() => expect(logText()).toBe("one"));
    await userEvent.setup().click(screen.getByRole("button", { name: "Pause updates" }));
    expect(screen.getByText("Paused: nothing new since you paused.")).toBeTruthy();
  });

  it("offers no pause on a run that has finished", async () => {
    growingLog(["one"]);
    await renderPage(<RunCard packageId="WP-9" run={{ ...running, status: "succeeded", finished_at: "2026-10-22T11:00:00Z" }} />);
    expect(screen.queryByRole("button", { name: "Pause updates" })).toBeNull();
  });
});
