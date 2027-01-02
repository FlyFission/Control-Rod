import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { api } from "../api/client.js";
import type { Session } from "../api/types.js";
import { writeNotifyChoice } from "../lib/attention.js";
import { attentionItem } from "../test/fixtures.js";
import { renderPage } from "../test/render.js";
import { server } from "../test/server.js";
import { AnswerQuestion } from "./AnswerQuestion.js";
import { Shell } from "./Shell.js";

const viewer = { registered: true, signed_in: true, user: "ben" } as Session;
const waiting = attentionItem({
  kind: "question", title: "Question on WP-1", href: { to: "/packages/$id", id: "WP-1", hash: "question" },
  question: {
    package_id: "WP-1", revision: 1, round: 1, run_id: "author-1",
    asked_at: attentionItem().since, question: "Proceed?", options: [{ label: "Yes" }, { label: "No" }],
  },
});

describe("a question answered on another device", () => {
  afterEach(() => {
    writeNotifyChoice("ben", false);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(["same viewer", "different viewer"])("rechecks a sleeping laptop's alert after the phone answers (%s)", async (scenario) => {
    let notice: { onclick: (() => void) | null; close: () => void } | undefined;
    vi.stubGlobal("Notification", class {
      static permission = "granted";
      onclick: (() => void) | null = null;
      close = vi.fn();
      constructor() { notice = this; }
    });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    vi.spyOn(window, "focus").mockImplementation(() => {});
    writeNotifyChoice("ben", true);

    let pending = false;
    let current = viewer;
    const answers: unknown[] = [];
    const cards: string[] = [];
    server.use(
      http.get("*/auth/session", () => HttpResponse.json(current)),
      http.get("*/inbox", () => HttpResponse.json({
        items: pending ? [waiting] : [], waiting_on_others: [], digest: { head: 0, lines: [] },
      })),
      http.get("*/packages/:id", ({ params }) => {
        cards.push(String(params["id"]));
        return HttpResponse.json({}, { status: 404 });
      }),
      http.post("*/packages/WP-1/runs/author-1/answer", async ({ request }) => {
        answers.push(await request.json());
        pending = false;
        return HttpResponse.json({ answered: true, run: { id: "author-2" } });
      }),
    );

    const laptop = await renderPage(<Shell session={viewer}><p>Laptop</p></Shell>);
    const badge = ["inbox", "ben", "badge"];
    await waitFor(() => expect(laptop.qc.getQueryData(badge)).toMatchObject({ items: [] }));
    await waitFor(() => expect(laptop.qc.getQueryData(["scrams", false])).toBeDefined());
    pending = true;
    await act(() => laptop.qc.invalidateQueries({ queryKey: badge }));
    await waitFor(() => expect(notice?.onclick).toBeTypeOf("function"));
    const wake = notice!.onclick!;

    // A separate query client reads and answers the same run. The laptop misses the update.
    visibility.mockReturnValue("visible");
    const phoneRead = await api.inbox();
    const question = phoneRead.items[0]!.question!;
    const done = vi.fn();
    const phone = await renderPage(<AnswerQuestion packageId={question.package_id} question={question} onDone={done} />);
    expect(phone.qc).not.toBe(laptop.qc);
    await userEvent.setup().click(screen.getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
    phone.unmount();
    expect((await api.inbox()).items).toEqual([]);
    expect(laptop.qc.getQueryData(badge)).toMatchObject({ items: [waiting] });

    if (scenario === "different viewer") current = { ...viewer, user: "dora" };
    const sessionRead = vi.spyOn(api, "session");
    const inboxRead = vi.spyOn(api, "inbox");
    await act(async () => {
      wake();
      wake();
      await Promise.all([sessionRead.mock.results[0]!.value, inboxRead.mock.results[0]!.value]);
    });
    expect(sessionRead).toHaveBeenCalledOnce();
    expect(inboxRead).toHaveBeenCalledOnce();
    if (scenario === "same viewer") await screen.findByText("inbox");
    else expect(laptop.router.state.location.pathname).toBe("/");
    expect(notice!.close).toHaveBeenCalledOnce();
    expect(cards).toEqual([]);
    expect(answers).toEqual([{ choice: 0 }]);
  });
});
