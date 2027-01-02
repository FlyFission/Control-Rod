import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createRootRoute, createRoute, createRouter, createMemoryHistory } from "@tanstack/react-router";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { Chat } from "../../pages/Chat.js";
import { WorkspaceProjectUser } from "../../lib/projects.js";
import { adoptSession } from "../../lib/session.js";
import { ChatRail } from "./Panels.js";
import { ChatSession } from "./session.js";

afterEach(() => document.head.querySelector('meta[name="controlrod-chat"]')?.remove());

const seat = (id: string, name: string, by: string, more = {}) => ({ id, name, by, place: "cloud", ready: true, web: true, ...more });
const table = [seat("chatgpt", "ChatGPT", "OpenAI"), seat("claude", "Claude", "Anthropic"),
  seat("gemini", "Gemini", "Google", { ready: false, note: "Run agy in a terminal and sign in with your plan." }),
  seat("local", "On this computer", "This computer", { place: "local", web: false })];

async function mount(enabled = true, marked = true, seats: unknown[] = table, turns: unknown[] = [], threadId = "t", council?: string[], rail = false) {
  localStorage.clear();
  if (council) localStorage.setItem("cr.chat-choice", JSON.stringify({ council, web: true }));
  if (marked) {
    const marker = document.createElement("meta");
    marker.name = "controlrod-chat";
    marker.content = "enabled";
    document.head.append(marker);
  }
  const probe = vi.fn();
  server.use(
    http.get("*/packages", () => HttpResponse.json([])),
    http.get("*/inbox", () => HttpResponse.json({ items: [], waiting_on_others: [], digest: { head: 0, lines: [] } })),
    http.get("*/chat/capabilities", () => {
      probe();
      return HttpResponse.json({ enabled, model: "ChatGPT", challenge: true, cost: "subscription", seats });
    }),
    http.get("*/chat/threads/t", () => HttpResponse.json({ id: threadId, turns, proposals: [] })),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({ component: () => <WorkspaceProjectUser value="reader">
    <ChatSession>{rail && <ChatRail />}<Outlet /></ChatSession>
  </WorkspaceProjectUser> });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [threadId ? "/chat/t" : "/chat"] }),
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/chat", component: Chat }),
      createRoute({ getParentRoute: () => root, path: "/chat/$threadId", component: Chat }),
      createRoute({ getParentRoute: () => root, path: "/", component: () => <p>Board</p> }),
    ]),
  });
  await router.load();
  render(<QueryClientProvider client={qc}><RouterProvider router={router} /></QueryClientProvider>);
  return Object.assign(probe, { qc, router });
}

describe("lost chat acknowledgements", () => {
  async function send() {
    const input = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "Summarize this" } });
    fireEvent.keyDown(input, { key: "Enter" });
    return input as HTMLTextAreaElement;
  }

  it("keeps the draft and files when creation inserts an empty thread but its reply is lost", async () => {
    const inserts = vi.fn();
    const start = vi.fn();
    server.use(
      http.post("*/chat/threads", async ({ request }) => {
        // The server inserts the thread before replying. History excludes it until a turn exists.
        inserts(await request.json());
        return HttpResponse.error();
      }),
      http.post("*/chat/threads/:id/turns", () => { start(); return HttpResponse.error(); }),
    );
    await mount(true, true, table, [], "");
    const file = Object.assign(new File(["text"], "draft.txt"), {
      arrayBuffer: async () => new TextEncoder().encode("text").buffer,
    });
    fireEvent.change(await screen.findByLabelText("Choose files"), { target: { files: [file] } });
    await screen.findByRole("button", { name: "Remove draft.txt" });
    const input = await send();
    await screen.findByText("Not sent");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(input.value).toBe("Summarize this");
    expect(screen.getByRole("button", { name: "Remove draft.txt" })).toBeDefined();
    expect(inserts.mock.calls).toEqual([[{}]]);
    expect(start).not.toHaveBeenCalled();
  });

  function loseStart(read: () => Response | Promise<Response>) {
    const starts: string[] = [];
    const reads: string[] = [];
    server.use(
      http.post("*/chat/threads/t/turns", async ({ request }) => {
        starts.push((await request.json() as { requestKey: string }).requestKey);
        return HttpResponse.error();
      }),
      http.get("*/chat/threads/t/attempts/:key", ({ params }) => {
        reads.push(String(params.key));
        return read();
      }),
    );
    return { starts, reads };
  }

  it("recovers a late commit by the original key without sending another turn", async () => {
    const { starts, reads } = loseStart(() => reads.length === 1
      ? new HttpResponse(null, { status: 404 }) : HttpResponse.json({ turnId: "a" }));
    server.use(http.get("*/chat/turns/a", () => HttpResponse.json({
      turnId: "a", parentTurnId: null, question: "Summarize this", answer: "Saved result",
      model: "first", depth: "quick", reason: "", state: "completed", seq: 1, citations: [],
    })));
    await mount();
    await send();
    await screen.findByText("Saved result", {}, { timeout: 3000 });
    expect(starts).toHaveLength(1);
    expect(reads).toEqual([starts[0], starts[0]]);
  });

  it.each([[404, 2], [403, 1]])("bounds missing or denied lookups (%i) and keeps delivery uncertain", async (status, count) => {
    const { starts, reads } = loseStart(() => new HttpResponse(null, { status }));
    await mount();
    await send();
    await screen.findByText("Send not confirmed", {}, { timeout: 3000 });
    expect(screen.getByRole("alert").textContent).toMatch(/Check history/);
    expect(starts).toHaveLength(1);
    expect(reads).toEqual(Array(count).fill(starts[0]));
  });

  it("does not repeat the lookup under a new session", async () => {
    const { qc } = await mount();
    const { reads } = loseStart(async () => {
      await adoptSession(qc, { signed_in: false, registered: true });
      return new HttpResponse(null, { status: 404 });
    });
    await send();
    await waitFor(() => expect(reads).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(reads).toHaveLength(1);
  });
});

describe("conversation", () => {
  it("keeps a removal made during another file read out of the submitted question", async () => {
    const submit = vi.fn();
    server.use(http.post("*/chat/threads/t/turns", async ({ request }) => {
      submit(await request.json());
      return HttpResponse.json({ message: "Not ready" }, { status: 409 });
    }));
    await mount();
    const picker = await screen.findByLabelText("Choose files");
    const input = screen.getByRole("textbox", { name: "Message" });
    const choose = (name: string, bytes: Promise<ArrayBuffer>) => {
      const file = Object.assign(new File(["x"], name), { arrayBuffer: () => bytes });
      fireEvent.change(picker, { target: { files: [file] } });
    };
    choose("private.txt", Promise.resolve(new TextEncoder().encode("secret").buffer));
    const remove = await screen.findByRole("button", { name: "Remove private.txt" });
    let finish!: (bytes: ArrayBuffer) => void;
    choose("public.txt", new Promise(resolve => { finish = resolve; }));
    fireEvent.click(remove);
    fireEvent.change(input, { target: { value: "Summarize this" } });
    finish(new TextEncoder().encode("safe").buffer);
    await screen.findByRole("button", { name: "Remove public.txt" });
    expect(screen.queryByRole("button", { name: "Remove private.txt" })).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      question: "Summarize this", sources: [{ title: "public.txt", text: "safe" }],
    })));
  });

  it("requires explicit consent on each reduced send, including after refusal", async () => {
    const submit = vi.fn();
    server.use(http.post("*/chat/threads/t/turns", async ({ request }) => {
      submit(await request.json());
      return HttpResponse.json({ message: "Not ready" }, { status: 409 });
    }));
    const saved = ["chatgpt", "claude", "gemini"];
    const { qc } = await mount(true, true, table, [], "t", saved);
    fireEvent.click(await screen.findByRole("button", { name: "Council" }));
    expect(screen.getByText(/Gemini unavailable.*ChatGPT and Claude/)).toBeDefined();
    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "What changed?" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const once = screen.getByRole("button", { name: "Send to 2 once" });
    expect(document.activeElement).toBe(once);
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(once);
    fireEvent.click(once);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect((input as HTMLTextAreaElement).value).toBe("What changed?");
    expect(document.activeElement).toBe(input);
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ seats: saved.slice(0, 2) }));
    expect(JSON.parse(localStorage.getItem("cr.chat-choice")!).council).toEqual(saved);
    fireEvent.keyDown(input, { key: "Enter" });
    const stale = screen.getByRole("button", { name: "Send to 2 once" });
    qc.setQueryData(["chat", "capabilities"], { enabled: true, seats: table.map(s => ({ ...s, ready: true })) });
    fireEvent.click(stale);
    await screen.findByRole("button", { name: /Assistant · ChatGPT, Claude, and Gemini/ });
    expect(submit).toHaveBeenCalledTimes(1);
  });
  it("blocks one remaining assistant and lets a person remove an unknown ID by position", async () => {
    const submit = vi.fn();
    server.use(http.post("*/chat/threads/t/turns", () => { submit(); return HttpResponse.error(); }));
    await mount(true, true, table, [], "t", ["chatgpt", "gemini", "unknown-private-id"]);
    fireEvent.click(await screen.findByRole("button", { name: "Council" }));
    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "Who is available?" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText(/Choose at least two assistants for Council/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /Assistant · ChatGPT/ }));
    expect(screen.queryByText(/unknown-private-id/)).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /Saved assistant 3/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /^Gemini/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /^Claude/ }));
    expect(JSON.parse(localStorage.getItem("cr.chat-choice")!).council).toEqual(["chatgpt", "claude"]);
    expect(submit).not.toHaveBeenCalled();
  });
  it("keeps an offline assistant through unrelated edits and asks the restored team in order", async () => {
    const submit = vi.fn();
    server.use(http.post("*/chat/threads/t/turns", async ({ request }) => {
      submit(await request.json());
      return HttpResponse.json({ message: "Test refusal" }, { status: 409 });
    }));
    const saved = ["chatgpt", "claude", "gemini"];
    const { qc } = await mount(true, true, [...table, seat("extra", "Extra", "Extra")], [], "t", saved);
    fireEvent.click(await screen.findByRole("button", { name: "Council" }));
    fireEvent.click(screen.getByRole("button", { name: /Assistant · ChatGPT/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /^On this computer/ }));
    expect(JSON.parse(localStorage.getItem("cr.chat-choice")!).council).toEqual([...saved, "local"]);
    expect((screen.getByRole("checkbox", { name: /^Extra/ }) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /^On this computer/ }));
    fireEvent.click(screen.getByRole("button", { name: /Assistant · ChatGPT/ }));
    qc.setQueryData(["chat", "capabilities"], { enabled: true, seats: table.map(s => ({ ...s, ready: true })) });
    await screen.findByRole("button", { name: /Assistant · ChatGPT, Claude, and Gemini/ });
    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "Restored?" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ seats: saved })));
  });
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
  it("says what each assistant needs, and keeps what is not ready out of reach", async () => {
    await mount(true, true, table.map(s => ({ ...s, ready: false, note: "Sign in to " + s.name })));
    expect(((await screen.findByRole("button", { name: "Council" })) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Assistant · Set up/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Set up assistants" })[0]!);
    expect(within(screen.getByRole("region", { name: "Assistants" })).getByText("Sign in to Gemini")).toBeDefined();
  });
  it("asks the chosen assistant, says where the question goes, and remembers the choice", async () => {
    const submit = vi.fn();
    server.use(http.post("*/chat/threads/t/turns", async ({ request }) => {
      submit(await request.json());
      return HttpResponse.json({ message: "Test refusal" }, { status: 400 });
    }));
    await mount();
    const input = await screen.findByRole("textbox", { name: "Message" });
    expect(screen.getByText("Goes to OpenAI on your plan · can search the web")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /Assistant · ChatGPT/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Claude/ }));
    fireEvent.click(screen.getByRole("button", { name: "Web" }));
    expect(screen.getByText("Goes to Anthropic on your plan")).toBeDefined();
    fireEvent.change(input, { target: { value: "Hello" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ seats: ["claude"], question: "Hello", depth: "auto" })));
    expect(submit.mock.calls[0]?.[0]).not.toHaveProperty("web");
    expect(JSON.parse(localStorage.getItem("cr.chat-choice")!)).toEqual({ chat: "claude", web: false, challenge: false });
    fireEvent.click(screen.getByRole("button", { name: /Assistant · Claude/ }));
    fireEvent.click(screen.getByRole("button", { name: /^On this computer/ }));
    expect(screen.getByText("Stays on this computer")).toBeDefined();
  });
  it("keeps the conversation on screen when a refresh fails, and hides it when access is refused", async () => {
    const turn = { turnId: "a", parentTurnId: null, question: "Q", answer: "Saved words", model: "first", depth: "quick", reason: "", state: "failed", seq: 1, citations: [] };
    const { qc } = await mount(true, true, table, [{ ...turn, reason: "Start the model server." }]);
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
    fireEvent.paste(input, { clipboardData: { files: [], getData: () => "/code" } });
    fireEvent.change(input, { target: { value: "/code" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ question: "/code" })));
    expect(screen.queryByText("Board")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect((input as HTMLTextAreaElement).value).toBe("/code");
  });

  it("shows each council answer as it is written and honours Stop before acknowledgement", async () => {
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
      http.get("*/chat/turns/a/events", () => new HttpResponse([
        { kind: "reply", seat: "claude", text: "Claude", state: "running" },
        { kind: "delta", seat: "claude", text: "Claude's own words" },
        { kind: "challenge", seat: "claude", text: "The other holds" },
        { kind: "reply", seat: "chatgpt", text: "ChatGPT", state: "running" },
        { kind: "reply", seat: "chatgpt", text: "ChatGPT has reached its plan limit", state: "failed" },
        { kind: "link", text: "A page", link: { url: "https://example.org/a", title: "A page" } },
        { kind: "delta", text: "A partial reply" },
        { kind: "finished", state: "cancelled", text: "" },
      ].map((e, i) => "data: " + JSON.stringify({ turnId: "a", seq: i + 1, ...e }) + "\n\n").join(""),
        { headers: { "content-type": "text/event-stream" } })),
    );
    await mount();
    const input = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.click(screen.getByRole("button", { name: "Council" }));
    expect(screen.getByText(/Goes to OpenAI and Anthropic on your plans/)).toBeDefined();
    fireEvent.change(input, { target: { value: "A question" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ depth: "council", question: "A question", seats: ["chatgpt", "claude"] })));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(screen.getByRole("button", { name: /Stopping/ })).toBeDefined();
    accept();
    await screen.findByText("A partial reply");
    expect(await screen.findByText(/Stopped · Partial answer/)).toBeDefined();
    expect(within(screen.getByRole("article", { name: "Claude" })).getByText("Claude's own words")).toBeDefined();
    expect(within(screen.getByRole("article", { name: "ChatGPT" })).getByText("ChatGPT has reached its plan limit")).toBeDefined();
    expect(screen.getByRole("link", { name: "A page", hidden: true }).getAttribute("rel")).toContain("noreferrer");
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
    // Flush the deferred transcript render triggered by resuming outside React.
    await act(async () => {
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
    });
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

function beginSlowRead() {
  let finish!: (bytes: ArrayBuffer) => void;
  const bytes = new Promise<ArrayBuffer>(resolve => { finish = resolve; });
  const file = Object.assign(new File(["x"], "notes.txt"), { arrayBuffer: () => bytes });
  fireEvent.change(screen.getByLabelText("Choose files"), { target: { files: [file] } });
  return () => finish(new TextEncoder().encode("branch notes").buffer);
}

it("carries a pending attachment onto the acknowledged answer and sends it with the follow-up", async () => {
  const submit = vi.fn();
  let accept!: () => void;
  const ready = new Promise<void>(resolve => { accept = resolve; });
  server.use(
    http.post("*/chat/threads/t/turns", async ({ request }) => {
      submit(await request.json());
      if (submit.mock.calls.length > 1) return HttpResponse.json({}, { status: 409 });
      await ready;
      return HttpResponse.json({ turnId: "a" });
    }),
    http.get("*/chat/turns/a/events", () => new HttpResponse([
      { kind: "delta", text: "Acknowledged answer" }, { kind: "finished", state: "completed", text: "" },
    ].map((e, i) => "data: " + JSON.stringify({ turnId: "a", seq: i + 1, ...e }) + "\n\n").join(""),
      { headers: { "content-type": "text/event-stream" } })),
  );
  await mount(true, true, table, [original]);
  await screen.findAllByText(original.question);
  const input = screen.getByRole("textbox", { name: "Message" });
  fireEvent.change(input, { target: { value: "First question" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  const finish = beginSlowRead();
  accept();
  await screen.findByText("Acknowledged answer");
  fireEvent.change(input, { target: { value: "Follow-up" } });
  finish();
  await screen.findByRole("button", { name: "Remove notes.txt" });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
    question: "Follow-up", parentTurnId: "a", sources: [{ title: "notes.txt", text: "branch notes" }],
  })));
});

it("keeps a pending read on its original answer when switching versions", async () => {
  await mount(true, true, table, [original, opinion]);
  const versions = await screen.findByRole("combobox", { name: "Answer version" });
  const finish = beginSlowRead();
  fireEvent.change(versions, { target: { value: original.turnId } });
  const input = screen.getByRole("textbox", { name: "Message" });
  fireEvent.change(input, { target: { value: "Other question" } });
  finish();
  await waitFor(() => expect((screen.getByRole("button", { name: "Send ↑" }) as HTMLButtonElement).disabled).toBe(false));
  expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe(original.turnId);
  expect(screen.queryByRole("button", { name: "Remove notes.txt" })).toBeNull();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: opinion.turnId } });
  await screen.findByRole("button", { name: "Remove notes.txt" });
});

it("restores each draft when the default answer becomes an explicit selection", async () => {
  await mount(true, true, table, [original, opinion]);
  const versions = await screen.findByRole("combobox", { name: "Answer version" });
  const draft = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: "Default branch notes" } });
  fireEvent.change(versions, { target: { value: original.turnId } });
  expect(draft.value).toBe("");
  fireEvent.change(draft, { target: { value: "First answer notes" } });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: opinion.turnId } });
  expect(draft.value).toBe("Default branch notes");
});

it("rejects a different thread returned for this URL", async () => {
  await mount(true, true, table, [original], "wrong-thread");
  expect(await screen.findByText("Conversation unavailable")).toBeDefined();
  expect(screen.queryByText(original.question)).toBeNull();
});

it("reopens a follow-up and its draft after switching the earlier answer version", async () => {
  const child = { ...original, turnId: "child", parentTurnId: "base", question: "And the follow-up?" };
  await mount(true, true, table, [original, opinion, child]);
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
  const { qc } = await mount(true, true, table, saved);
  const draft = await screen.findByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  await screen.findByRole("button", { name: "Ask the council" });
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

describe("selective Council recovery", () => {
  const base = {
    turnId: "r1", parentTurnId: null, question: "Compare the options", depth: "council", seq: 5, model: "Claude, ChatGPT",
    reason: "Council", state: "completed", answer: "Only one answer", citations: [], seats: ["claude", "chatgpt"],
    replies: [{ seat: "claude", name: "Claude", state: "answered", text: "Do not replay this" },
      { seat: "chatgpt", name: "ChatGPT", state: "failed", text: "", reason: "Timed out" }],
  };
  it("sends only the original question to the missing assistant on explicit request", async () => {
    const submit = vi.fn();
    server.use(http.post("*/chat/threads/t/turns", async ({ request }) => {
      submit(await request.json());
      return HttpResponse.json({ message: "No longer available" }, { status: 409 });
    }));
    await mount(true, true, table, [base]);
    const input = await screen.findByRole("textbox", { name: "Message" });
    await screen.findByText("Ask a missing assistant separately");
    fireEvent.change(input, { target: { value: "Work in progress" } });
    expect(screen.queryByText("Ask a missing assistant separately")).toBeNull();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(await screen.findByText("Ask a missing assistant separately"));
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Ask ChatGPT only/ }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0]![0]).toEqual({ question: base.question, parentTurnId: null, depth: "auto",
      seats: ["chatgpt"], requestKey: expect.any(String) });
  });
  it.each([{ web: true }, { citations: [{ title: "Attached", locator: "1", quote: "term" }] },
    { seats: ["claude"] }, { state: "cancelled" }])("does not replay an ineligible turn %j", async extra => {
    await mount(true, true, table, [{ ...base, ...extra }]);
    await screen.findByText("Only one answer");
    expect(screen.queryByText("Ask a missing assistant separately")).toBeNull();
  });
});

it("restores activity only on a fresh frame, then hides it while stopping", async () => {
  let reader!: ReadableStreamDefaultController<Uint8Array>;
  let attempts = 0;
  let finishCancel!: () => void;
  const cancel = new Promise<void>(resolve => { finishCancel = resolve; });
  server.use(
    http.get("*/chat/threads", () => HttpResponse.json({ threads: [{ id: "t", title: "Survey" }] })),
    http.post("*/chat/threads/t/turns", () => HttpResponse.json({ turnId: "again" })),
    http.get("*/chat/turns/again", () => HttpResponse.json({ turnId: "again", parentTurnId: null,
      question: "Continue", model: "ChatGPT", answer: "", state: "running", depth: "auto", seq: 0, citations: [] })),
    http.get("*/chat/turns/again/events", () => {
      if (++attempts === 1) return new HttpResponse(
        'data: {"kind":"delta","seq":1,"turnId":"unrelated","text":"Wrong answer"}\n\n',
        { headers: { "content-type": "text/event-stream" } });
      return new HttpResponse(new ReadableStream({ start(controller) { reader = controller; } }),
        { headers: { "content-type": "text/event-stream" } });
    }),
    http.post("*/chat/turns/again/cancel", async () => {
      await cancel;
      return HttpResponse.json({ state: "cancelled" });
    }),
  );
  await mount(true, true, table, [], "t", undefined, true);
  const input = await screen.findByRole("textbox", { name: "Message" });
  const rail = screen.getByRole("navigation", { name: "Conversations" });
  fireEvent.change(input, { target: { value: "Continue" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await screen.findByText("Reconnecting");
  await waitFor(() => expect(attempts).toBe(2), { timeout: 3000 });
  expect(rail.textContent).not.toContain("Answering");
  expect(screen.queryByText("Wrong answer")).toBeNull();
  reader.enqueue(new TextEncoder().encode(": heartbeat\n\n"));
  reader.enqueue(new TextEncoder().encode('data: {"kind":"delta","seq":1,"turnId":"again","text":"Recovered"}\n\n'));
  await screen.findByText("Recovered");
  expect(rail.textContent).toContain("Answering");
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(rail.textContent).not.toContain("Answering");
  finishCancel();
  await screen.findByText(/Stopped · Partial answer/);
});

it("keeps a pending snapshot when only the history entry changes for the same chat", async () => {
  const { qc, router } = await mount();
  const input = await screen.findByRole("textbox", { name: "Message" });
  fireEvent.change(input, { target: { value: "Keep draft" } });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const session = qc.fetchQuery({ queryKey: ["session"], queryFn: async () => {
    await gate;
    return { signed_in: true, user: "reader" };
  } });
  server.use(http.get("*/chat/threads/t", () => HttpResponse.json({ id: "t", proposals: [], turns: [
    { turnId: "new", question: "Updated", answer: "Fresh content", state: "completed", parentTurnId: null,
      depth: "auto", model: "ChatGPT", seq: 2, citations: [] },
  ] })));
  const refresh = qc.refetchQueries({ queryKey: ["chat", "thread", "t"] });
  const key = router.state.location.state.__TSR_key;
  await act(async () => { await router.navigate({ hash: "latest" }); });
  expect(router.state.location.state.__TSR_key).not.toBe(key);
  release();
  await Promise.all([session, refresh]);
  await screen.findByText("Fresh content");
  expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe("Keep draft");
});

it.each([
  ["   ", "Question"],
  ["a".repeat(119) + "👩‍🔬 next", "a".repeat(119) + "👩‍🔬…"],
])("names a saved turn without splitting a character: %s", async (question, label) => {
  await mount(true, true, table, [{ turnId: "a", parentTurnId: null, question, answer: "Read this",
    model: "ChatGPT", depth: "auto", state: "completed", seq: 1, citations: [] }]);
  await screen.findByRole("article", { name: label });
});
