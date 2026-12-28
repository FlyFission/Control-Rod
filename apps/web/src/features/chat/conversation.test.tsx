import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, RouterProvider, createRootRoute, createRoute, createRouter, createMemoryHistory } from "@tanstack/react-router";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { Chat } from "../../pages/Chat.js";
import { ChatSession } from "./session.js";

afterEach(() => document.head.querySelector('meta[name="controlrod-chat"]')?.remove());

async function mount(enabled = true, marked = true, model = "first", turns: unknown[] = [], threadId = "t", providers?: string[]) {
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
      return HttpResponse.json(providers
        ? { enabled, cost: "subscription", model, providers, challenger: providers[1], challenge: providers.length > 1 }
        : { enabled, cost: "local", model, challenger: "other", challenge: !!model });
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

const providers = ["codex", "claude", "opencode-go/example"];
async function subscription(turns: unknown[] = [], pool = providers) {
  const sent = vi.fn();
  server.use(http.post("*/chat/threads/t/turns", async ({ request }) => {
    sent(await request.json());
    return HttpResponse.json({ message: "Declined", code: "conflict" }, { status: 409 });
  }));
  const { qc } = await mount(true, true, pool[0], turns, "t", pool);
  const input = await screen.findByRole("textbox", { name: "Message" });
  const ask = (value: string) => {
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: "Enter" });
  };
  return { sent, input, ask, qc };
}

it("reviews a named provider before every subscription send, including after a refusal", async () => {
  const { sent, ask, input } = await subscription();
  fireEvent.click(screen.getByRole("button", { name: /^Provider · / }));
  fireEvent.click(screen.getByRole("button", { name: /^opencode-go/ }));
  ask("A public example");
  const panel = within(screen.getByRole("region", { name: "Review subscription send" }));
  expect(panel.getByText("A public example")).toBeDefined();
  expect(panel.getByText(/quota.*charges/i)).toBeDefined();
  expect(panel.getByText(/public or sample/i)).toBeDefined();
  expect(panel.getByRole("button", { name: /Confirm.*opencode-go/ })).toBeDefined();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(sent).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: /Confirm.*opencode-go/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  expect(sent).toHaveBeenCalledWith(expect.objectContaining({ destinations: ["opencode-go/example"], question: "A public example" }));
  expect(sent.mock.calls[0]?.[0]).not.toHaveProperty("seat");
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.getByRole("button", { name: /Confirm.*opencode-go/ })).toBeDefined();
  expect(sent).toHaveBeenCalledTimes(1);
});

it("confirms Council in selection order and blocks a single remaining provider", async () => {
  const { sent, ask } = await subscription();
  fireEvent.click(screen.getByRole("button", { name: /Depth · Auto/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Council.*providers/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Provider · / }));
  const toggle = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
  toggle(/^ChatGPT plan/);
  ask("A public question");
  expect(screen.queryByRole("button", { name: /Confirm/ })).toBeNull();
  expect(sent).not.toHaveBeenCalled();
  toggle(/^opencode-go/);
  toggle(/^ChatGPT plan/);
  toggle(/^Done/);
  ask("A public question");
  expect(sent).not.toHaveBeenCalled();
  const review = within(screen.getByRole("region", { name: "Review subscription send" }));
  expect(review.getByText(/No chat history.*formal/i)).toBeDefined();
  fireEvent.click(review.getByRole("button", { name: /Confirm.*claude, opencode-go\/example, ChatGPT plan \(codex\)/ }));
  await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
  expect(sent.mock.calls[0]?.[0]).toEqual({
    requestKey: expect.any(String), destinations: ["claude", "opencode-go/example", "codex"],
    question: "A public question", depth: "council", parentTurnId: null,
  });
});

const external = { ...original, model: "codex", destinations: ["codex"] };

it("challenges with a different subscription provider and only the original evidence, despite a TSV draft", async () => {
  const { sent, input } = await subscription([external]);
  fireEvent.change(input, { target: { value: "Unsent draft" } });
  fireEvent.click(screen.getByRole("button", { name: /Sources/ }));
  fireEvent.change(screen.getByLabelText("Source title"), { target: { value: "private.tsv" } });
  fireEvent.change(screen.getByLabelText("Paste or review text"), { target: { value: "Data" } });
  fireEvent.click(screen.getByRole("button", { name: "Attach text" }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  fireEvent.click(screen.getByRole("button", { name: "Second opinion" }));
  const panel = within(screen.getByRole("region", { name: "Second opinion" }));
  expect(panel.getByText(passage.quote)).toBeDefined();
  expect(panel.queryByText("private.tsv")).toBeNull();
  expect(panel.queryByRole("option", { name: /codex/ })).toBeNull();
  fireEvent.change(panel.getByRole("combobox", { name: /Provider/ }), { target: { value: "opencode-go/example" } });
  expect(sent).not.toHaveBeenCalled();
  fireEvent.click(panel.getByRole("button", { name: /Confirm.*opencode-go/ }));
  await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
  expect(sent.mock.calls[0]?.[0]).toEqual({
    requestKey: expect.any(String), destinations: ["opencode-go/example"], question: original.question, depth: "auto", challengeOf: "base", parentTurnId: null,
  });
});

it("does not imply that stored subscription answers ran locally after switching installations", async () => {
  await mount(true, true, "codex", [external, { ...opinion, model: "claude", destinations: ["claude"] }]);
  fireEvent.click(await screen.findByRole("button", { name: "Compare answers" }));
  const panel = within(screen.getByRole("region", { name: "Compare answers" }));
  expect(panel.queryByText(/local runtime/i)).toBeNull();
  expect(panel.getByText(/subscription/i)).toBeDefined();
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: /Why/ }));
  expect(within(screen.getByRole("region", { name: "About this answer" })).getByText("Subscription · claude")).toBeDefined();
});

it("previews only consecutive Quick history from this provider and invalidates review on edit", async () => {
  const base = { ...external, depth: "quick", citations: [] };
  const { ask, input, sent } = await subscription([
    { ...base, question: "Older conversation" },
    { ...base, turnId: "middle", parentTurnId: "base", destinations: undefined, question: "Local conversation" },
    { ...base, turnId: "head", parentTurnId: "middle", question: "Recent conversation", answer: "Public reply" },
  ]);
  ask("Next?");
  const review = within(screen.getByRole("region", { name: "Review subscription send" }));
  expect(review.getByText("Recent conversation")).toBeDefined();
  expect(review.getByText("Public reply")).toBeDefined();
  expect(review.queryByText("Older conversation")).toBeNull();
  expect(review.queryByText("Local conversation")).toBeNull();
  fireEvent.change(input, { target: { value: "Revise this" } });
  expect(screen.queryByRole("button", { name: /Confirm/ })).toBeNull();
  expect(sent).not.toHaveBeenCalled();
});

it("keeps direct TSV lookups on the server without provider consent or destinations", async () => {
  const { ask, sent } = await subscription();
  fireEvent.click(screen.getByRole("button", { name: /Sources/ }));
  fireEvent.change(screen.getByLabelText("Source title"), { target: { value: "example.tsv" } });
  fireEvent.change(screen.getByLabelText("Paste or review text"), { target: { value: "key\tname\nA\tAmber" } });
  fireEvent.click(screen.getByRole("button", { name: "Attach text" }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  ask("A name");
  await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
  expect(sent.mock.calls[0]?.[0]).not.toHaveProperty("destinations");
  expect(sent.mock.calls[0]?.[0]).not.toHaveProperty("seat");
});

it.each([
  [["codex", "codex"]],
  [["codex", "agy"]],
  [["opencode-go/foo", "opencode-go/bar"]],
])("rejects an ambiguous or unapproved provider list (%j)", async pool => {
  const { ask, sent } = await subscription([], pool);
  ask("A public question");
  expect(screen.queryByRole("button", { name: /Confirm/ })).toBeNull();
  expect(screen.getByText(/No subscription provider/)).toBeDefined();
  expect(sent).not.toHaveBeenCalled();
});

it("withdraws an open confirmation after the available destinations change", async () => {
  const pool = ["codex", "claude", "opencode-go/example"];
  const { ask, sent, qc } = await subscription([], pool);
  ask("Public example");
  expect(screen.getByRole("button", { name: /Confirm.*codex/ })).toBeDefined();
  pool.pop();
  await qc.invalidateQueries();
  await waitFor(() => expect(screen.queryByRole("button", { name: /Confirm/ })).toBeNull());
  expect(sent).not.toHaveBeenCalled();
});

it("reviews attached text and never includes earlier messages with it", async () => {
  const { ask, sent } = await subscription([{ ...external, depth: "quick", citations: [] }]);
  fireEvent.click(screen.getByRole("button", { name: /Sources/ }));
  expect(screen.getByText(/selected subscription provider/i)).toBeDefined();
  fireEvent.change(screen.getByLabelText("Paste or review text"), { target: { value: "Public notes" } });
  fireEvent.click(screen.getByRole("button", { name: "Attach text" }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  ask("Which notes?");
  const panel = within(screen.getByRole("region", { name: "Review subscription send" }));
  expect(panel.getByText("Public notes")).toBeDefined();
  expect(panel.queryByText(external.question)).toBeNull();
  expect(panel.getByText(/No chat history/)).toBeDefined();
  expect(sent).not.toHaveBeenCalled();
});
