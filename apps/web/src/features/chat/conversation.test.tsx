import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createRootRoute, createRoute, createRouter, createMemoryHistory } from "@tanstack/react-router";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { Chat } from "../../pages/Chat.js";
import { ChatSession } from "./session.js";

afterEach(() => document.head.querySelector('meta[name="controlrod-chat"]')?.remove());

async function mount(enabled = true, marked = true, model = "first", turns: unknown[] = [], threadId = "t") {
  if (marked) {
    const marker = document.createElement("meta");
    marker.name = "controlrod-chat";
    marker.content = "enabled";
    document.head.append(marker);
  }
  const probe = vi.fn();
  server.use(
    http.get("*/chat/capabilities", () => {
      probe();
      return HttpResponse.json({ enabled, model, challenger: "other", challenge: !!model });
    }),
    http.get("*/chat/threads/t", () => HttpResponse.json({ id: threadId, turns, proposals: [] })),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({ component: () => <ChatSession><Outlet /></ChatSession> });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/chat/t"] }),
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/chat/$threadId", component: Chat }),
      createRoute({ getParentRoute: () => root, path: "/", component: () => <p>Board</p> }),
    ]),
  });
  await router.load();
  render(<QueryClientProvider client={qc}><RouterProvider router={router} /></QueryClientProvider>);
  return Object.assign(probe, { qc });
}

describe("conversation", () => {
  it("never probes a disabled installation, including stale thread URLs", async () => {
    const probe = await mount(true, false);
    expect(await screen.findByRole("link", { name: "Open the Board" })).toBeDefined();
    expect(probe).not.toHaveBeenCalled();
  });
  it("keeps disabled links on a safe path to the Board", async () => {
    await mount(false);
    expect(await screen.findByRole("link", { name: "Open the Board" })).toBeDefined();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
  it("explains unavailable choices while keeping table lookup discoverable", async () => {
    await mount(true, true, "");
    fireEvent.click(await screen.findByRole("button", { name: /Depth · Auto/ }));
    expect(screen.getByRole("button", { name: /Council.*Set up a local model first/ }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Model · No model/ }));
    expect(screen.getByText(/You can still inspect sources and look up a TSV row/)).toBeDefined();
  });
  it("keeps the conversation on screen when a refresh fails, and hides it when access is refused", async () => {
    const turn = { turnId: "a", parentTurnId: null, question: "Q", answer: "Saved words", model: "first", depth: "quick", reason: "", state: "failed", seq: 1, citations: [] };
    const { qc } = await mount(true, true, "first", [{ ...turn, reason: "Start the model server." }]);
    expect(await screen.findByText("Saved words")).toBeDefined();
    expect(screen.getByText(/Start the model server/)).toBeDefined();
    server.use(http.get("*/chat/threads/t", () => HttpResponse.error()), http.get("*/chat/capabilities", () => HttpResponse.error()));
    await qc.refetchQueries();
    expect(screen.getByText("Saved words")).toBeDefined();
    server.use(http.get("*/chat/threads/t", () => HttpResponse.json({ code: "unauthorized", message: "Sign in" }, { status: 401 })));
    await qc.refetchQueries({ queryKey: ["chat", "thread", "t"] });
    await waitFor(() => expect(screen.queryByText("Saved words")).toBeNull());
  });
  it("handles pasted commands as text and never switches destinations", async () => {
    const submit = vi.fn();
    server.use(http.post("*/chat/threads/t/turns", async ({ request }) => {
      submit(await request.json());
      return HttpResponse.json({ message: "Test refusal" }, { status: 400 });
    }));
    await mount();
    const input = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.paste(input);
    fireEvent.change(input, { target: { value: "/code" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ question: "/code" })));
    expect(screen.queryByText("Board")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect((input as HTMLTextAreaElement).value).toBe("/code");
  });

  it("chooses two local seats explicitly and honours Stop before acknowledgement", async () => {
    const submit = vi.fn();
    const cancel = vi.fn();
    let accept!: () => void;
    const ready = new Promise<void>(r => { accept = r; });
    server.use(
      http.post("*/chat/threads/t/turns", async ({ request }) => {
        submit(await request.json());
        await ready;
        return HttpResponse.json({ turnId: "a" });
      }),
      http.post("*/chat/turns/a/cancel", () => {
        cancel();
        return HttpResponse.json({ state: "stopping" });
      }),
      http.get("*/chat/turns/a/events", () => new HttpResponse('data: {"turnId":"a","kind":"delta","seq":1,"text":"A partial reply"}\n\ndata: {"turnId":"a","kind":"finished","seq":2,"state":"cancelled","text":""}\n\n',
        { headers: { "content-type": "text/event-stream" } })),
    );
    await mount();
    const input = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.click(screen.getByRole("button", { name: /Depth · Auto/ }));
    fireEvent.click(screen.getByRole("button", { name: /council/i }));
    expect(screen.getByText(/Two local passes · first and other/)).toBeDefined();
    fireEvent.change(input, { target: { value: "A question" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ depth: "council", question: "A question" })));
    expect(submit.mock.calls[0]?.[0]).not.toHaveProperty("seat");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(screen.getByRole("button", { name: /Stopping/ })).toBeDefined();
    accept();
    await screen.findByText("A partial reply");
    expect(await screen.findByText(/Stopped · Partial answer/)).toBeDefined();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("continues a running answer from the last part received when the app comes back to the front", async () => {
    const asked: (string | null)[] = [];
    let last!: () => void;
    const finish = new Promise<void>(r => { last = r; });
    const frame = (event: object) => "data: " + JSON.stringify({ turnId: "a", ...event }) + "\n\n";
    server.use(
      http.post("*/chat/threads/t/turns", () => HttpResponse.json({ turnId: "a" })),
      http.get("*/chat/turns/a/events", ({ request }) => {
        asked.push(new URL(request.url).searchParams.get("after") ?? request.headers.get("last-event-id"));
        // The first stream goes silent without an error, as a suspended phone app's does.
        if (asked.length === 1) return new HttpResponse(new ReadableStream({
          start(c) { c.enqueue(new TextEncoder().encode(frame({ kind: "delta", seq: 1, text: "The pump " }))); },
        }), { headers: { "content-type": "text/event-stream" } });
        last();
        return new HttpResponse(frame({ kind: "delta", seq: 2, text: "held pressure." }) + frame({ kind: "finished", seq: 3, state: "completed", text: "" }),
          { headers: { "content-type": "text/event-stream" } });
      }),
    );
    await mount();
    const input = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "A question" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText("The pump");
    const now = vi.spyOn(Date, "now");
    const state = vi.spyOn(document, "visibilityState", "get");
    try {
      now.mockReturnValue(1_000_000);
      state.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      now.mockReturnValue(1_060_000);
      state.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
    } finally {
      now.mockRestore();
      state.mockRestore();
    }
    await finish;
    expect(await screen.findByText("The pump held pressure.")).toBeDefined();
    expect(asked).toHaveLength(2);
    expect(asked[1]).toBe("1");
  });
});

const passage = {
  id: "one", sourceId: "file", title: "Shift log", revision: "r1", authority: "Operator", date: null,
  historical: false, digest: "a".repeat(64), excerptDigest: "b".repeat(64), locator: "L1", quote: "Valve closed.",
};
const original = {
  turnId: "base", parentTurnId: null, question: "Valve state?", answer: "**Closed** [1]", model: "first",
  state: "completed", depth: "grounded", reason: "Selected text", seq: 3, citations: [passage],
};
const opinion = { ...original, turnId: "other", challengeOf: "base", model: "other", answer: "Open [9]" };

describe("local comparison", () => {
  it("withholds the original when a frozen passage changes", async () => {
    await mount(true, true, "first", [original, { ...opinion, citations: [{ ...passage, quote: "Changed" }] }]);
    expect(await screen.findByText(/Comparison unavailable/)).toBeDefined();
    expect(screen.queryByText(/Closed/)).toBeNull();
  });
});

it("shows both raw answers with literal marker differences and invalid references", async () => {
  await mount(true, true, "first", [original, opinion]);
  fireEvent.click(await screen.findByRole("button", { name: "Compare answers" }));
  const panel = within(screen.getByRole("region", { name: "Compare answers" }));
  expect(panel.getByText(original.answer)).toBeDefined();
  expect(panel.getByText(opinion.answer)).toBeDefined();
  expect(panel.getByText(/Original only/)).toBeDefined();
  expect(panel.getByText(/Out of range.*\[9\]/)).toBeDefined();
});

it("keeps failed opinions partial and retries only through confirmation", async () => {
  await mount(true, true, "first", [original, { ...opinion, state: "failed" }]);
  const draft = await screen.findByRole("textbox", { name: "Message" });
  fireEvent.change(draft, { target: { value: "Keep my draft" } });
  fireEvent.click(await screen.findByRole("button", { name: "Compare answers" }));
  const panel = within(screen.getByRole("region", { name: "Compare answers" }));
  expect(panel.getByText(/failed · Partial answer/i)).toBeDefined();
  expect(panel.queryByText(/Original only/)).toBeNull();
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "Retry second opinion" }));
  expect(screen.getByText(/receives the original question/)).toBeDefined();
  expect((draft as HTMLTextAreaElement).value).toBe("Keep my draft");
});

it.each([
  ["changed question", [original, { ...opinion, question: original.question + " " }]],
  ["missing original", [opinion]],
  ["different model required", [original, { ...opinion, model: original.model }]],
  ["default tag alias", [original, { ...opinion, model: "First:latest" }]],
  ["Council", [original, { ...opinion, depth: "council" }]],
  ["missing passage", [original, { ...opinion, citations: [] }]],
  ["different excerpt digest", [original, { ...opinion, citations: [{ ...passage, excerptDigest: "c".repeat(64) }] }]],
] as const)("does not compare a mismatched pair (%s)", async (_, turns) => {
  await mount(true, true, "first", [...turns]);
  expect(await screen.findByText(/Comparison unavailable/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "Compare answers" })).toBeNull();
});

it("discloses missing evidence without interpreting a quick answer", async () => {
  const quick = { depth: "quick", citations: [] };
  await mount(true, true, "first", [{ ...original, ...quick }, { ...opinion, ...quick, answer: "<b>Open</b>" }]);
  fireEvent.click(await screen.findByRole("button", { name: "Compare answers" }));
  const panel = within(screen.getByRole("region", { name: "Compare answers" }));
  expect(panel.getByText("No passages were supplied.")).toBeDefined();
  expect(panel.getByText("No numeric markers")).toBeDefined();
  expect(panel.getByText("<b>Open</b>")).toBeDefined();
});

it("restores each draft when the default answer becomes an explicit selection", async () => {
  await mount(true, true, "first", [original, opinion]);
  const versions = await screen.findByRole("combobox", { name: "Answer version" });
  const draft = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: "Default branch notes" } });
  fireEvent.change(versions, { target: { value: original.turnId } });
  expect(draft.value).toBe("");
  fireEvent.change(draft, { target: { value: "First answer notes" } });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: opinion.turnId } });
  expect(draft.value).toBe("Default branch notes");
});

it("returns to the saved answer and its draft after a refused second opinion", async () => {
  const sent = vi.fn();
  server.use(http.post("*/chat/threads/t/turns", async ({ request }) => {
    sent(await request.json());
    return HttpResponse.json({ message: "Declined", code: "conflict" }, { status: 409 });
  }));
  await mount(true, true, "first", [original]);
  const draft = await screen.findByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: "Private draft" } });
  fireEvent.click(await screen.findByRole("button", { name: "Second opinion" }));
  fireEvent.click(screen.getByRole("button", { name: "Request second opinion" }));
  fireEvent.click(await screen.findByRole("button", { name: "Return to saved answer" }));
  expect(draft.value).toBe("Private draft");
  expect(sent).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(sent.mock.calls)).not.toContain("Private draft");
  expect(sent).toHaveBeenCalledWith(expect.objectContaining({ challengeOf: "base", question: original.question }));
});

it("rejects a different thread returned for this URL", async () => {
  await mount(true, true, "first", [original], "wrong-thread");
  expect(await screen.findByText("Conversation unavailable")).toBeDefined();
  expect(screen.queryByText(original.question)).toBeNull();
});

it("reopens a follow-up and its draft after switching the earlier answer version", async () => {
  const child = { ...original, turnId: "child", parentTurnId: "base", question: "And the follow-up?" };
  await mount(true, true, "first", [original, opinion, child]);
  const draft = await screen.findByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  await screen.findByText(child.question);
  fireEvent.change(draft, { target: { value: "Notes for the follow-up" } });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "other" } });
  expect(draft.value).toBe("");
  expect(screen.queryByText(child.question)).toBeNull();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "base" } });
  expect(draft.value).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Show follow-up" }));
  expect(screen.getByText(child.question)).toBeDefined();
  expect(draft.value).toBe("Notes for the follow-up");
});

it("keeps unsent notes on their original turn when the terminal appends a reply", async () => {
  const saved: unknown[] = [original];
  const { qc } = await mount(true, true, "first", saved);
  const draft = await screen.findByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  await screen.findByRole("button", { name: "Second opinion" });
  fireEvent.change(draft, { target: { value: "Browser notes" } });
  saved.push({ ...original, turnId: "next", parentTurnId: "base", question: "Terminal follow-up" });
  await qc.invalidateQueries();
  const follow = await screen.findByRole("button", { name: "Show follow-up" });
  expect(draft.value).toBe("Browser notes");
  fireEvent.click(follow);
  expect(draft.value).toBe("");
  expect(screen.getByText("Terminal follow-up")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Resume draft" }));
  expect(draft.value).toBe("Browser notes");
});
