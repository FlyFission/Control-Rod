import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { renderPage } from "../../test/render.js";
import { view } from "../../test/fixtures.js";
import type { Decision, PackageView, Run } from "../../api/types.js";
import { buildReceiptModel } from "../../lib/receipt/model.js";
import { REMOVABLE_FIELD_IDS, REMOVABLE_FIELDS } from "../../lib/receipt/fields.js";
import { renderReceiptHtml } from "../../lib/receipt/render.js";
import { BoardReviewDrawer } from "./BoardReviewDrawer.js";

const D = (c: string) => ({ algorithm: "sha256" as const, value: c.repeat(64) });
const accept: Decision = {
  schema_version: "0.1.0",
  id: "DEC-0003",
  package_id: "WP-1",
  package_revision: 2,
  kind: "accept",
  actor: { kind: "human", id: "mem_ada" },
  subject_digest: D("c"),
  assertion: { credential_id: "cred", authenticator_data: "ad", client_data_json: "cd", signature: "sig" },
  decided_at: "2026-11-30T14:05:09Z",
} as Decision;

const acceptedView = (): PackageView => view({ decisions: [accept], subject_digest: D("a") }, { id: "WP-1", title: "Cockpit", status: "accepted", revision: 2 });
const openView = (): PackageView => view({}, { id: "WP-1", title: "Cockpit", status: "in-verification" });

function serve(v: PackageView) {
  server.use(
    http.get("*/admin", () => HttpResponse.json({ members: [], registry: { qualifications: [] }, projects: [] })),
    http.get("*/packages/:id/actions", () => HttpResponse.json([])),
    http.get("*/packages/:id/person-verifications", () => HttpResponse.json([])),
    http.get("*/packages/:id", () => HttpResponse.json(v)),
  );
}

afterEach(() => vi.restoreAllMocks());

describe("the acceptance receipt action", () => {
  it("is absent for a package that is not accepted", async () => {
    serve(openView());
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
    await screen.findByRole("heading", { level: 2, name: "Cockpit" });
    await screen.findByText(/Open the full case/);
    expect(screen.queryByRole("button", { name: "Acceptance receipt" })).toBeNull();
  });

  it("is absent when the status says accepted but the latest decision is not an acceptance", async () => {
    serve(view({ decisions: [{ ...accept, kind: "return" }] }, { id: "WP-1", title: "Cockpit", status: "accepted", revision: 2 }));
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
    await screen.findByText(/Open the full case/);
    expect(screen.queryByRole("button", { name: "Acceptance receipt" })).toBeNull();
  });

  it("is present for an accepted package and opens a preview with every field on", async () => {
    serve(acceptedView());
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Acceptance receipt" }));
    const dialog = await screen.findByRole("dialog", { name: "Acceptance receipt" });
    for (const f of REMOVABLE_FIELDS) expect((within(dialog).getByRole("checkbox", { name: f.label }) as HTMLInputElement).checked).toBe(true);
    const frame = within(dialog).getByTitle("Receipt preview") as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("");
    const expected = renderReceiptHtml(buildReceiptModel({ view: acceptedView(), egress: new Map() }), REMOVABLE_FIELD_IDS);
    expect(frame.getAttribute("srcdoc")).toBe(expected);
    expect(expected).toContain("cannot be checked on its own");
  });

  it("keeps the preview out of the Tab order and takes focus back when the frame grabs it", async () => {
    serve(acceptedView());
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Acceptance receipt" }));
    const dialog = await screen.findByRole("dialog", { name: "Acceptance receipt" });
    const frame = within(dialog).getByTitle("Receipt preview") as HTMLIFrameElement;
    expect(frame.tabIndex).toBe(-1);
    expect(frame.getAttribute("sandbox")).toBe("");
    frame.focus();
    expect(document.activeElement).toBe(frame);
    window.dispatchEvent(new Event("blur"));
    await waitFor(() => expect(document.activeElement).toBe(dialog));
  });

  it("changes the preview when a field is unticked", async () => {
    serve(acceptedView());
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Acceptance receipt" }));
    const dialog = await screen.findByRole("dialog", { name: "Acceptance receipt" });
    const frame = within(dialog).getByTitle("Receipt preview");
    const before = frame.getAttribute("srcdoc");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Digests" }));
    const after = frame.getAttribute("srcdoc");
    expect(after).not.toBe(before);
    const without = REMOVABLE_FIELD_IDS.filter((id) => id !== "digests");
    expect(after).toBe(renderReceiptHtml(buildReceiptModel({ view: acceptedView(), egress: new Map() }), without));
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Digests" }));
    expect(frame.getAttribute("srcdoc")).toBe(before);
  });

  it("downloads exactly the bytes of the chosen preview, under the named file", async () => {
    serve(acceptedView());
    let blob: Blob | undefined;
    const create = vi.fn((b: Blob) => ((blob = b), "blob:receipt"));
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Acceptance receipt" }));
    const dialog = await screen.findByRole("dialog", { name: "Acceptance receipt" });
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "What the check found" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Download HTML" }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(blob!.type).toBe("text/html");
    const text = await new Promise<string>((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.readAsText(blob!);
    });
    expect(text).toBe(renderReceiptHtml(buildReceiptModel({ view: acceptedView(), egress: new Map() }), REMOVABLE_FIELD_IDS.filter((id) => id !== "findings")));
    expect(names).toEqual(["acceptance-receipt-WP-1-r2.html"]);
    expect(revoke).toHaveBeenCalledWith("blob:receipt");
  });

  it("prints the same bytes from a frame that cannot run scripts", async () => {
    serve(acceptedView());
    const win = Object.assign(new EventTarget(), { focus: vi.fn(), print: vi.fn() });
    vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(win as never);
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Acceptance receipt" }));
    const dialog = await screen.findByRole("dialog", { name: "Acceptance receipt" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Print" }));
    const temp = document.body.querySelector<HTMLIFrameElement>(":scope > iframe[aria-hidden]");
    expect(temp).not.toBeNull();
    expect(temp!.getAttribute("sandbox")).not.toMatch(/allow-scripts/);
    expect(temp!.getAttribute("srcdoc")).toBe(renderReceiptHtml(buildReceiptModel({ view: acceptedView(), egress: new Map() }), REMOVABLE_FIELD_IDS));
    await waitFor(() => expect(win.print).toHaveBeenCalledTimes(1));
    temp!.remove();
  });

  describe("removing the print frame", () => {
    afterEach(() => vi.useRealTimers());

    async function clickPrint(print: () => void) {
      serve(acceptedView());
      const win = Object.assign(new EventTarget(), { focus: vi.fn(), print: vi.fn(print) });
      vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(win as never);
      await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
      await userEvent.click(await screen.findByRole("button", { name: "Acceptance receipt" }));
      const dialog = await screen.findByRole("dialog", { name: "Acceptance receipt" });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const printButton = within(dialog).getByRole("button", { name: "Print" });
      printButton.click();
      await vi.waitFor(() => expect(win.print).toHaveBeenCalledTimes(1), { timeout: 2000, interval: 5 });
      return win;
    }
    const frames = () => document.body.querySelectorAll(":scope > iframe[aria-hidden]").length;

    it("removes the frame when printing ends, not on a short timer", async () => {
      const win = await clickPrint(() => {});
      vi.advanceTimersByTime(1500);
      expect(frames()).toBe(1);
      win.dispatchEvent(new Event("afterprint"));
      expect(frames()).toBe(0);
    });

    it("removes the frame at once after a print that throws", async () => {
      await clickPrint(() => {
        throw new Error("print failed");
      });
      expect(frames()).toBe(0);
      // jsdom 31 schedules its own redraw timer (about 17 ms). Let it run, so only a leftover fallback timer counts.
      vi.advanceTimersByTime(100);
      expect(vi.getTimerCount()).toBe(0);
      expect(() => vi.advanceTimersByTime(10 * 60 * 1000)).not.toThrow();
      expect(frames()).toBe(0);
    });

    it("still removes the frame on a long fallback timer when afterprint never comes", async () => {
      await clickPrint(() => {});
      vi.advanceTimersByTime(10 * 60 * 1000);
      expect(frames()).toBe(0);
    });
  });

  describe("what left the machine", () => {
    const run = (id: string, role: string) => ({ id, package_id: "WP-1", package_revision: 2, role, status: "succeeded", round: 1, queued_at: "2026-11-30T09:10:00Z", started_at: "2026-11-30T09:11:00Z", runtime: { kind: "subscription", provider: "claude", model: "m" } }) as unknown as Run;
    const withRuns = () => ({ ...acceptedView(), runs: [run("R-a", "author"), run("R-c", "pre-check")] });
    const record = { package: "WP-1", role: "author", coverage: "only-proxy-honouring-programs", lane: "internal", not_itemised: 0,
      connections: [{ host: "api.example.com", port: 443, decision: "allowed", bytes_sent: 1, bytes_received: 1, started_at: "2026-11-30T09:11:30Z", end: "completed" }] };
    const open = async () => {
      await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
      await userEvent.click(await screen.findByRole("button", { name: "Acceptance receipt" }));
      const dialog = await screen.findByRole("dialog", { name: "Acceptance receipt" });
      return { dialog, button: (name: string) => within(dialog).getByRole("button", { name }) as HTMLButtonElement, html: () => within(dialog).getByTitle("Receipt preview").getAttribute("srcdoc")! };
    };

    it("is filled from each run's record, and nothing can be handed over before they are read", async () => {
      serve(withRuns());
      let release = () => {};
      const held = new Promise<void>((r) => (release = r));
      server.use(
        http.get("*/packages/WP-1/runs/R-a/egress", () => HttpResponse.json({ recorded: true, egress: record })),
        http.get("*/packages/WP-1/runs/R-c/egress", async () => { await held; return HttpResponse.json({ recorded: false }); }),
      );
      const { button, html } = await open();
      expect(button("Download HTML").disabled).toBe(true);
      expect(button("Print").disabled).toBe(true);
      release();
      await waitFor(() => expect(button("Download HTML").disabled).toBe(false));
      expect(button("Print").disabled).toBe(false);
      expect(html()).toContain("Data lane internal, 1 run recorded. Connected to: api.example.com (1 connection).");
      expect(html()).toContain("Not recorded for 1 of 2 runs: 1 has no record. This does not mean nothing left the machine.");
    });

    it("says a record could not be read, and the receipt can still be made", async () => {
      serve(withRuns());
      server.use(
        http.get("*/packages/WP-1/runs/R-a/egress", () => HttpResponse.json({ recorded: true, egress: { ...record, coverage: "filter-off", connections: [] } })),
        http.get("*/packages/WP-1/runs/R-c/egress", () => HttpResponse.json({ code: "boom" }, { status: 500 })),
      );
      const { button, html } = await open();
      await waitFor(() => expect(button("Download HTML").disabled).toBe(false));
      expect(html()).toContain("Not recorded for 2 of 2 runs: the filter was off for 1; the record of 1 could not be read when this receipt was made.");
    });
  });

  it("closes on Escape and returns focus to the action, leaving the drawer open", async () => {
    serve(acceptedView());
    const onClose = vi.fn();
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={onClose} />);
    const action = await screen.findByRole("button", { name: "Acceptance receipt" });
    await userEvent.click(action);
    const dialog = await screen.findByRole("dialog", { name: "Acceptance receipt" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Close acceptance receipt" })).toBe(document.activeElement));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Acceptance receipt" }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps Tab inside the dialog and closes from its close button", async () => {
    serve(acceptedView());
    await renderPage(<BoardReviewDrawer packageId="WP-1" mode="software" onClose={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Acceptance receipt" }));
    const dialog = await screen.findByRole("dialog", { name: "Acceptance receipt" });
    await userEvent.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(within(dialog).getByRole("button", { name: "Print" })).toBe(document.activeElement);
    await userEvent.tab();
    expect(within(dialog).getByRole("button", { name: "Close acceptance receipt" })).toBe(document.activeElement);
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Acceptance receipt" }));
  });
});
