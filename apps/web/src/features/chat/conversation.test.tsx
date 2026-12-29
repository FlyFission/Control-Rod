import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createRootRoute, createRoute, createRouter, createMemoryHistory } from "@tanstack/react-router";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { Chat } from "../../pages/Chat.js";
import { ChatSession } from "./session.js";

afterEach(() => document.head.querySelector('meta[name="controlrod-chat"]')?.remove());

async function mount(enabled = true, marked = true, model = "first") {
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
    http.get("*/chat/threads/t", () => HttpResponse.json({ turns: [] })),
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
  return probe;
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
