import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { http, HttpResponse } from "msw/http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceProjectUser } from "../../lib/projects.js";
import { adoptSession } from "../../lib/session.js";
import { Chat } from "../../pages/Chat.js";
import { server } from "../../test/server.js";
import { attach } from "./attach.js";
import type { Turn } from "./client.js";
import { ChatSession } from "./session.js";
import { atWork } from "./working.js";

afterEach(() => document.head.querySelector('meta[name="controlrod-chat"]')?.remove());

async function mount(turns: Turn[] = [], thread = "t") {
  const marker = Object.assign(document.createElement("meta"), { name: "controlrod-chat", content: "enabled" });
  document.head.append(marker);
  server.use(
    http.get("*/chat/capabilities", () => HttpResponse.json({ enabled: true, model: "ChatGPT", cost: "subscription",
      seats: [{ id: "chatgpt", name: "ChatGPT", by: "OpenAI", place: "cloud", ready: true, web: true }] })),
    http.get("*/chat/threads", () => HttpResponse.json({ threads: [] })),
    http.get("*/chat/threads/t", () => HttpResponse.json({ id: "t", turns, proposals: [] })),
  );
  const root = createRootRoute({ component: () => <WorkspaceProjectUser value="reader">
    <ChatSession><Outlet /></ChatSession>
  </WorkspaceProjectUser> });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/chat/" + thread] }),
    routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: "/chat/$threadId", component: Chat })]),
  });
  await router.load();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RouterProvider router={router} /></QueryClientProvider>);
  return router;
}

const live = (over: object = {}, turn: Partial<Turn> = {}) =>
  ({ status: "Writing", stopping: false, turn: { turnId: "a", state: "running", ...turn } as Turn, ...over });

describe("whether an assistant is at work", () => {
  it("is so while a sent question is being answered", () => {
    expect(atWork(live())).toBe(true);
    expect(atWork(live({ status: "Waiting for ChatGPT" }, { state: "pending" }))).toBe(true);
  });
  it.each([
    ["nothing follows the answer", undefined],
    ["the question is still being sent", live({ status: "Sending" }, { turnId: "", state: "pending" })],
    ["it is being stopped", live({ stopping: true })],
    ["the connection is lost", live({ disconnected: true })],
    ["the connection is being retried", live({ status: "Reconnecting", awaitingEvent: true })],
    ["a table row is being looked up", live({}, { lookup: true })],
    ...(["completed", "cancelled", "failed", "interrupted"] as const).map((state) => [`the answer is ${state}`, live({}, { state })] as const),
  ] as const)("is not when %s", (_, run) => {
    expect(atWork(run)).toBe(false);
  });
});

describe("the atom in a conversation", () => {
  const frame = (event: object) => new TextEncoder().encode("data: " + JSON.stringify({ turnId: "a", ...event }) + "\n\n");

  it.each(["table.tsv", "note.txt"])("keeps only the first text source when mixing a TSV and notes, starting with %s", async first => {
    const other = first === "table.tsv" ? "note.txt" : "table.tsv";
    const files = [first, other].map(title => Object.assign(new File(["x"], title), {
      arrayBuffer: async () => new TextEncoder().encode("Item\tStyle\nA\tPlain").buffer,
    }));
    const pictures = [{ title: "image.png", type: "image/png" as const, data: "AA==" }];
    const { next, problems } = await attach(files, { sources: [], pictures });
    expect(next.sources.map(source => source.title)).toEqual([first]);
    expect(next.pictures).toEqual(pictures);
    expect(problems).toHaveLength(1);
  });

  it.each(["table.TSV", "note.txt"])("distinguishes an acknowledged fresh send from a lookup for %s", async title => {
    let events!: ReadableStreamDefaultController<Uint8Array>;
    server.use(
      http.post("*/chat/threads/t/turns", () => HttpResponse.json({ turnId: "a" })),
      http.get("*/chat/turns/a/events", () => new HttpResponse(new ReadableStream<Uint8Array>({
        start(c) { events = c; },
      }), { headers: { "content-type": "text/event-stream" } })),
    );
    await mount();
    const file = Object.assign(new File(["x"], title), {
      arrayBuffer: async () => new TextEncoder().encode("Item\tStyle\nA\tPlain").buffer,
    });
    fireEvent.change(await screen.findByLabelText("Choose files"), { target: { files: [file] } });
    await screen.findByRole("button", { name: "Remove " + title });
    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "A" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(events).toBeDefined());
    const lookup = title === "table.TSV";
    expect(document.querySelector(".atom") !== null).toBe(!lookup);
    events.enqueue(frame({ kind: "stage", seq: 1, text: "Reading" }));
    expect((await screen.findByText("Reading")).querySelector(".atom") !== null).toBe(!lookup);
    events.enqueue(frame({ kind: "finished", seq: 2, state: "completed", text: "" }));
    await waitFor(() => expect(document.querySelector(".chat-state")).toBeNull());
  });

  const saved: Turn = { turnId: "a", parentTurnId: null, question: "Saved question", model: "ChatGPT",
    depth: "quick", state: "running", seq: 1, answer: "Already saved", citations: [] };

  const council: Turn = { ...saved, depth: "council", replies: [
    { seat: "one", name: "First", state: "answered", text: "Yes" },
    { seat: "two", name: "Second", state: "answered", text: "No" },
  ] };
  const bothRunning: Turn = { ...council, model: "First, Second",
    replies: council.replies!.map(r => ({ ...r, state: "running", text: "" })) };
  const link = { kind: "link", text: "Report", link: { title: "Report", url: "https://example.org/report" } };
  const source = { kind: "source", text: "Manual", citation: {
    id: "passage", sourceId: "manual", title: "Manual", quote: "Read this", locator: "Introduction",
    revision: "A", digest: "digest", excerptDigest: "excerpt", authority: "Owner", historical: false, date: null,
  } };

  function observeEvents() {
    const cursors: string[] = [];
    let events!: ReadableStreamDefaultController<Uint8Array>;
    server.use(http.get("*/chat/turns/a/events", ({ request }) => new HttpResponse(new ReadableStream<Uint8Array>({
      start(c) {
        events = c;
        cursors.push(new URL(request.url).searchParams.get("after")!);
      },
    }), { headers: { "content-type": "text/event-stream" } })));
    return { cursors, heartbeat: () => events.enqueue(new TextEncoder().encode(": waiting\n\n")), send: (event: object) => events.enqueue(frame(event)) };
  }

  function expectIdle(status: string) {
    expect.soft(document.querySelector(".chat-state")?.textContent).toBe(status);
    expect.soft(document.querySelector(".atom")).toBeNull();
  }

  it.each([
    { turn: { ...saved, answer: "" }, event: source, content: "[1] Manual · Introduction" },
    { turn: council, event: { kind: "challenge", seat: "one", text: "A second opinion" }, content: "A second opinion" },
  ])("keeps reconnecting through a saved $event.kind and resumes after its sequence", async ({ turn, event, content }) => {
    const { cursors, send } = observeEvents();
    await mount([turn]);
    await waitFor(() => expect(cursors).toEqual(["1"]));
    send({ ...event, seq: 2 });
    await screen.findByText(content);
    expectIdle("Reconnecting");

    const updated = event.kind === "source" ? { ...turn, citations: [source.citation] }
      : { ...turn, replies: turn.replies?.map(r => r.seat === "one" ? { ...r, challenge: content } : r) };
    server.use(http.get("*/chat/threads/t", () => HttpResponse.json({ id: "t", turns: [{ ...updated, seq: 2 }] })));
    fireEvent(window, new Event("online"));
    await waitFor(() => expect(cursors).toEqual(["1", "2"]));
    send({ kind: "delta", seq: 2, text: "Replay" });
    send({ ...link, seq: 3 });
    await screen.findByText("Report");
    expect(screen.queryByText(/Replay/)).toBeNull();
    expect(screen.getByText(content)).toBeTruthy();
    expectIdle("Reconnecting");
    send({ kind: "delta", seq: 4, text: "New answer" });
    await screen.findByText(/New answer/);
    expect(screen.getByText("Writing").querySelector(".atom")).toBeTruthy();
    send({ kind: "finished", seq: 5, state: "completed", text: "" });
    await waitFor(() => expect(document.querySelector(".chat-state")).toBeNull());
    expect(document.querySelector(".atom")).toBeNull();
  });

  it("shows a new look-up during council review and keeps it active through a link", async () => {
    const { cursors, send } = observeEvents();
    await mount([council]);
    await waitFor(() => expect(cursors).toEqual(["1"]));
    send({ kind: "look", seq: 2, seat: "one", text: "Checking a page" });
    await screen.findByText("First: Checking a page");
    expect(document.querySelector(".atom")).toBeTruthy();
    send({ ...link, seq: 3 });
    await screen.findByText("Report");
    expect(document.querySelector(".atom")).toBeTruthy();
    send({ kind: "finished", seq: 4, state: "completed", text: "" });
    await waitFor(() => expect(document.querySelector(".chat-state")).toBeNull());
  });

  it("keeps waiting for the result when a link follows the last council answer", async () => {
    const { cursors, send } = observeEvents();
    await mount([{ ...council, replies: council.replies!.map(r => ({ ...r, state: "running" })) }]);
    await waitFor(() => expect(cursors).toEqual(["1"]));
    send({ kind: "reply", seq: 2, seat: "one", state: "answered", text: "First" });
    await waitFor(() => expect(document.querySelector('[aria-label="First"]')?.getAttribute("data-state")).toBe("answered"));
    expectIdle("Reconnecting");
    send({ kind: "reply", seq: 3, seat: "two", state: "answered", text: "Second" });
    await screen.findByText("Waiting for the result");
    expectIdle("Waiting for the result");
    send({ ...link, seq: 4 });
    await screen.findByText("Report");
    expectIdle("Waiting for the result");
    send({ kind: "stage", seq: 5, text: "Comparing answers" });
    expect((await screen.findByText("Comparing answers")).querySelector(".atom")).toBeTruthy();
    send({ kind: "finished", seq: 6, state: "interrupted", text: "" });
    await screen.findByText("Interrupted · Partial answer");
    expect(document.querySelector(".atom")).toBeNull();
  });

  async function submitQuestion() {
    await mount();
    const input = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "A question" } });
    fireEvent.keyDown(input, { key: "Enter" });
  }

  function lostAcknowledgement(read: () => Response | Promise<Response>) {
    const posted = vi.fn(() => new HttpResponse(null, { status: 503 }));
    const snapshot = vi.fn(read);
    server.use(
      http.post("*/chat/threads/t/turns", posted),
      http.get("*/chat/threads/t/attempts/:key", () => HttpResponse.json({ turnId: "a" })),
      http.get("*/chat/turns/a", snapshot),
    );
    return { posted, snapshot, ...observeEvents() };
  }

  it.each([true, false])("a scheduled retry respects Stop confirmation (%s)", async confirmed => {
    const snapshot = vi.fn(() => HttpResponse.json(saved));
    const posted = vi.fn(() => HttpResponse.json({ turnId: "a" }));
    server.use(
      http.post("*/chat/threads/t/turns", posted),
      http.get("*/chat/turns/a", snapshot),
      http.post("*/chat/turns/a/cancel", () => confirmed
        ? HttpResponse.json({ state: "cancelled" }) : new HttpResponse(null, { status: 503 })),
    );
    const { cursors, send } = observeEvents();
    await submitQuestion();
    await waitFor(() => expect(cursors).toEqual(["0"]));
    const schedule = globalThis.setTimeout;
    let retry: (() => void) | undefined;
    vi.stubGlobal("setTimeout", (callback: () => void, delay?: number, ...args: unknown[]) => {
      if (delay !== 500) return schedule(callback, delay, ...args);
      retry = callback;
    });
    try {
      send({ turnId: "different", kind: "delta", seq: 1, text: "Other turn" });
      await waitFor(() => expect(retry).toBeDefined());
    } finally {
      vi.unstubAllGlobals();
    }
    await screen.findByText("Reconnecting");
    expect(screen.queryByText("Other turn")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    if (confirmed) await screen.findByText("Stopped");
    else await waitFor(() => expect((screen.getByRole("button", { name: "Stop" }) as HTMLButtonElement).disabled).toBe(false));
    await act(async () => { retry!(); });
    if (confirmed) {
      expect(snapshot).not.toHaveBeenCalled();
      expect(cursors).toEqual(["0"]);
    } else {
      await waitFor(() => expect(cursors).toEqual(["0", "1"]));
      expectIdle("Reconnecting");
      send({ kind: "delta", seq: 2, text: " continued" });
      await screen.findByText("Already saved continued");
      send({ kind: "finished", seq: 3, state: "completed", text: "" });
      await waitFor(() => expect(document.querySelector(".chat-state")).toBeNull());
    }
    expect(posted).toHaveBeenCalledTimes(1);
  });

  it("starts immediately on a fresh acknowledgement and stays active through sources", async () => {
    server.use(http.post("*/chat/threads/t/turns", () => HttpResponse.json({ turnId: "a" })));
    const { cursors, send } = observeEvents();
    await submitQuestion();
    await waitFor(() => expect(cursors).toEqual(["0"]));
    expect(screen.getByText("Waiting for ChatGPT").querySelector(".atom")).toBeTruthy();
    send({ kind: "stage", seq: 1, text: "Checking selected passages" });
    expect((await screen.findByText("Checking selected passages")).querySelector(".atom")).toBeTruthy();
    send({ ...source, seq: 2 });
    await screen.findByText("[1] Manual · Introduction");
    expect(screen.getByText("Checking selected passages").querySelector(".atom")).toBeTruthy();
    send({ kind: "finished", seq: 3, state: "cancelled", text: "" });
    await screen.findByText("Stopped");
    expect(document.querySelector(".atom")).toBeNull();
  });

  it("recovers saved content once without treating a replayed stage or delta as activity", async () => {
    const { posted, cursors, heartbeat, send } = lostAcknowledgement(() => HttpResponse.json({ ...saved, seq: 2 }));
    await submitQuestion();
    await waitFor(() => expect(cursors).toHaveLength(1));
    expect.soft(cursors).toEqual(["2"]);
    heartbeat();
    send({ kind: "stage", seq: 1, text: "Checking passages" });
    send({ kind: "delta", seq: 2, text: saved.answer });
    send({ ...source, seq: 3 });
    await screen.findByText("[1] Manual · Introduction");
    expect(screen.getByText(saved.answer)).toBeTruthy();
    expectIdle("Reconnecting");
    send({ kind: "delta", seq: 4, text: " and new" });
    await screen.findByText("Already saved and new");
    expect(screen.getByText("Writing").querySelector(".atom")).toBeTruthy();
    send({ kind: "finished", seq: 5, state: "completed", text: "" });
    await waitFor(() => expect(document.querySelector(".chat-state")).toBeNull());
    expect(posted).toHaveBeenCalledTimes(1);
  });

  it.each(["completed", "cancelled", "interrupted", "failed"])("accepts a %s snapshot without opening a stream or resubmitting", async state => {
    const { posted, cursors } = lostAcknowledgement(() => HttpResponse.json({ ...saved, state, reason: "No response" }));
    await submitQuestion();
    await screen.findByText(saved.answer);
    const label = state === "failed" ? "No response" : state === "cancelled" ? "Stopped" : "Interrupted";
    if (state === "completed") expect(document.querySelector(".chat-state")).toBeNull();
    else expectIdle(label + " · Partial answer");
    expect(cursors).toEqual([]);
    expect(posted).toHaveBeenCalledTimes(1);
  });

  it("retains a confirmed turn through a failed snapshot and retries only the read", async () => {
    let failed = false;
    const { posted, cursors } = lostAcknowledgement(() => {
      if (failed) return HttpResponse.json(saved);
      failed = true;
      return new HttpResponse(null, { status: 503 });
    });
    await submitQuestion();
    await screen.findByText(saved.answer, {}, { timeout: 2000 });
    await waitFor(() => expect(cursors).toEqual(["1"]));
    expectIdle("Reconnecting");
    expect(posted).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Send not confirmed")).toBeNull();
  });

  it("stops observing a denied recovery without replaying the turn", async () => {
    const { posted, snapshot, cursors } = lostAcknowledgement(() => new HttpResponse(null, { status: 403 }));
    await submitQuestion();
    await waitFor(() => expect(snapshot).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByText("A question")).toBeNull());
    expect(cursors).toEqual([]);
    expect(posted).toHaveBeenCalledOnce();
  });

  it.each(["stop", "identity change"])("ignores a late recovery after %s", async end => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const { snapshot, posted, cursors } = lostAcknowledgement(async () => {
      await held;
      return HttpResponse.json(saved);
    });
    server.use(http.post("*/chat/turns/a/cancel", () => HttpResponse.json({ state: "cancelled" })));
    await submitQuestion();
    try {
      await waitFor(() => expect(snapshot).toHaveBeenCalledOnce());
      if (end === "stop") {
        fireEvent.click(screen.getByRole("button", { name: "Stop" }));
        await screen.findByText("Stopped");
      } else await adoptSession(new QueryClient(), { signed_in: false, registered: true });
    } finally {
      await act(async () => { release(); await held; });
    }
    expect(cursors).toEqual([]);
    expect(screen.queryByText(saved.answer)).toBeNull();
    expect(posted).toHaveBeenCalledOnce();
  });

  it("takes a new cursor on foreground and drops earlier seat activity", async () => {
    const { cursors, send } = observeEvents();
    await mount([bothRunning]);
    await waitFor(() => expect(cursors).toEqual(["1"]));
    send({ kind: "stage", seat: "two", seq: 2, text: "Checking a page" });
    await screen.findByText("Checking a page");
    expect(document.querySelector(".atom")).toBeTruthy();
    const newer = { ...bothRunning, seq: 4, answer: "Saved while hidden" };
    server.use(http.get("*/chat/threads/t", () => HttpResponse.json({ id: "t", turns: [newer] })));
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const now = vi.spyOn(Date, "now");
    try {
      const start = Date.now();
      visibility.mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
      now.mockReturnValue(start + 6000);
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
    } finally {
      visibility.mockRestore();
      now.mockRestore();
    }
    await waitFor(() => expect(cursors).toEqual(["1", "4"]));
    send({ kind: "stage", seq: 3, text: "Old progress" });
    send({ kind: "delta", seq: 4, text: newer.answer });
    send({ kind: "reply", seq: 5, seat: "one", state: "failed", text: "First failed" });
    await screen.findByText("First failed");
    // The answer is drawn at a lower priority than the status beside it.
    expect(await screen.findByText(newer.answer)).toBeTruthy();
    expectIdle("Reconnecting");
    send({ kind: "stage", seq: 6, seat: "two", text: "Checking again" });
    expect((await screen.findByText("Waiting for Second")).querySelector(".atom")).toBeTruthy();
  });

  it.each(["reload", "switch"])("waits for new evidence on %s to a saved running turn, including retries", async entry => {
    let calls = 0;
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    let events!: ReadableStreamDefaultController<Uint8Array>;
    server.use(
      http.get("*/chat/threads/other", () => HttpResponse.json({ id: "other", turns: [], proposals: [] })),
      http.get("*/chat/turns/a/events", async () => {
        if (++calls === 1) await hold;
        return new HttpResponse(new ReadableStream<Uint8Array>({
          start(c) {
            events = c;
            c.enqueue(new TextEncoder().encode(": heartbeat\n\n"));
            c.enqueue(frame({ kind: "delta", seq: 1, text: "Replay" }));
          },
        }), { headers: { "content-type": "text/event-stream" } });
      }),
    );
    const router = await mount([saved], entry === "switch" ? "other" : "t");
    if (entry === "switch") {
      await screen.findByRole("textbox", { name: "Message" });
      await act(() => router.navigate({ to: "/chat/$threadId", params: { threadId: "t" } }));
    }
    try {
      await waitFor(() => expect(calls).toBe(1));
      expect(document.querySelector(".atom")).toBeNull();
      expect(screen.getByText("Reconnecting")).toBeTruthy();
      release();
      await waitFor(() => expect(events).toBeDefined());
      expect(document.querySelector(".atom")).toBeNull();
      const newer = { ...saved, seq: 2, answer: "Saved during retry" };
      server.use(http.get("*/chat/threads/t", () => HttpResponse.json({ id: "t", turns: [newer] })));
      // Release only the retry backoff. The stream and its quiet timer use real time.
      const schedule = globalThis.setTimeout;
      let retry: (() => void) | undefined;
      vi.stubGlobal("setTimeout", (callback: () => void, delay?: number, ...args: unknown[]) => {
        if (delay !== 500) return schedule(callback, delay, ...args);
        retry = callback;
      });
      try {
        events.close();
        await waitFor(() => expect(retry).toBeDefined(), { timeout: 2000 });
      } finally {
        vi.unstubAllGlobals();
      }
      retry!();
      await waitFor(() => expect(calls).toBe(2), { timeout: 2000 });
      expect(document.querySelector(".atom")).toBeNull();
      events.enqueue(frame({ kind: "delta", seq: 2, text: newer.answer }));
      events.enqueue(frame({ ...link, seq: 3 }));
      await screen.findByText("Report");
      // The answer is drawn at a lower priority than the status beside it.
    expect(await screen.findByText(newer.answer)).toBeTruthy();
      expectIdle("Reconnecting");
      events.enqueue(frame({ kind: "delta", seq: 4, text: " and new" }));
      expect((await screen.findByText("Writing")).querySelector(".atom")).toBeTruthy();
      events.enqueue(frame({ kind: "finished", seq: 5, state: "completed", text: "" }));
      await waitFor(() => expect(document.querySelector(".atom")).toBeNull());
    } finally {
      release();
    }
  });

  it.each(["failed", "answered"])("does not infer work from a saved sibling when a seat is %s", async state => {
    const { cursors, send } = observeEvents();
    await mount([bothRunning]);
    await waitFor(() => expect(cursors).toEqual(["1"]));
    send({ kind: "reply", seq: 2, seat: "one", state, text: "First" });
    await waitFor(() => expect(document.querySelector('[aria-label="First"]')?.getAttribute("data-state")).toBe(state));
    expectIdle("Reconnecting");
    send({ kind: "reply", seq: 3, seat: "two", state: "failed", text: "Second failed" });
    await screen.findByText("Second failed");
    expectIdle("Waiting for the result");
    send({ kind: "finished", seq: 4, state: "failed", text: "No answers" });
    expect((await screen.findByText("No answers · Partial answer")).querySelector(".atom")).toBeNull();
  });

  it.each(["one", "two"])("keeps only confirmed seats active when seat %s finishes", async seat => {
    const { cursors, send } = observeEvents();
    await mount([bothRunning]);
    await waitFor(() => expect(cursors).toEqual(["1"]));
    send({ kind: "delta", seq: 2, seat: "one", text: "Live text" });
    await screen.findByText("Live text");
    expect(document.querySelector(".atom")).toBeTruthy();
    send({ kind: "reply", seq: 3, seat, state: "failed", text: "Seat failed" });
    await screen.findByText("Seat failed");
    if (seat === "one") expectIdle("Reconnecting");
    else expect(screen.getByText("Waiting for First").querySelector(".atom")).toBeTruthy();
  });

  it("shows a new synthesis stage after council replies have ended", async () => {
    server.use(http.get("*/chat/turns/a/events", () => new HttpResponse(new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(frame({ kind: "stage", seq: 2, text: "Comparing answers" })); },
    }), { headers: { "content-type": "text/event-stream" } })));
    await mount([council]);
    expect((await screen.findByText("Comparing answers")).querySelector(".atom")).toBeTruthy();
  });

  it("waits for an answer event before showing work again after Reconnect", async () => {
    let calls = 0;
    let release = () => {};
    const hold = new Promise<void>(resolve => { release = resolve; });
    let events!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(controller) { events = controller; } });
    server.use(
      http.post("*/chat/threads/t/turns", () => HttpResponse.json({ turnId: "a" })),
      http.get("*/chat/turns/a", () => HttpResponse.json(calls === 3 ? saved : { ...saved, answer: "", seq: 0 })),
      http.get("*/chat/turns/a/events", async () => {
        if (++calls <= 3) return new HttpResponse(null, { status: 503 });
        await hold;
        return new HttpResponse(body, { headers: { "content-type": "text/event-stream" } });
      }),
    );
    await mount();
    const input = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "A question" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const reconnect = await screen.findByRole("button", { name: "Reconnect" }, { timeout: 3500 });
    expect(calls).toBe(3);
    expect(document.querySelector(".atom")).toBeNull();
    fireEvent.click(reconnect);
    try {
      await waitFor(() => expect(calls).toBe(4));
      expect(document.querySelectorAll(".atom")).toHaveLength(0);
      expect(screen.getByText("Reconnecting")).toBeTruthy();
      release();
      events.enqueue(new TextEncoder().encode(": heartbeat\n\n"));
      await waitFor(() => expect(body.locked).toBe(true));
      expect(document.querySelectorAll(".atom")).toHaveLength(0);
      events.enqueue(frame({ kind: "delta", seq: 1, text: saved.answer }));
      events.enqueue(frame({ ...link, seq: 2 }));
      await screen.findByText("Report");
      expect(screen.getByText(saved.answer)).toBeTruthy();
      expectIdle("Reconnecting");
      events.enqueue(frame({ kind: "reply", seq: 3, seat: "chatgpt", state: "running", text: "ChatGPT" }));
      expect((await screen.findByText("Waiting for ChatGPT")).querySelector(".atom")).toBeTruthy();
      events.enqueue(frame({ kind: "delta", seq: 4, text: "Recovered" }));
      expect((await screen.findByText("Writing")).querySelector(".atom")).toBeTruthy();
    } finally {
      release();
      events.enqueue(frame({ kind: "finished", seq: 5, state: "completed", text: "" }));
      events.close();
    }
    await waitFor(() => expect(document.querySelector(".atom")).toBeNull());
    expect(calls).toBe(4);
  });

  it("shows the working atom while an answer is under way, beside words said once, and takes it away at the end", async () => {
    let finish = () => {};
    const done = new Promise<void>(resolve => { finish = resolve; });
    server.use(
      http.post("*/chat/threads/t/turns", () => HttpResponse.json({ turnId: "a" })),
      http.get("*/chat/turns/a/events", () => new HttpResponse(new ReadableStream({
        async start(c) {
          c.enqueue(frame({ kind: "delta", seq: 1, text: "The pump" }));
          await done;
          c.enqueue(frame({ kind: "finished", seq: 2, state: "completed", text: "" }));
          c.close();
        },
      }), { headers: { "content-type": "text/event-stream" } })),
    );
    await mount();
    const input = await screen.findByRole("textbox", { name: "Message" });
    expect(document.querySelector(".atom")).toBeNull();
    fireEvent.change(input, { target: { value: "A question" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const said = await screen.findByText("Writing");
    expect(said.getAttribute("role")).toBe("status");
    expect(said.textContent).toBe("Writing");
    expect(said.querySelector(".atom")!.getAttribute("aria-hidden")).toBe("true");
    expect(document.querySelectorAll(".atom")).toHaveLength(1);
    finish();
    await waitFor(() => expect(document.querySelector(".atom")).toBeNull());
    expect(screen.getByText("The pump")).toBeDefined();
  });
});
