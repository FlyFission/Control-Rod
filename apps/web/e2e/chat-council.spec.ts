/** Chat with several assistants: who is asked, answers side by side, and a cited research report. */
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { connectedStream, json, mockApi, noPlaces } from "./mock-api.js";

const seats = [
  { id: "chatgpt", name: "ChatGPT", by: "OpenAI", model: "GPT-6", place: "cloud", ready: true, web: true },
  { id: "claude", name: "Claude", by: "Anthropic", model: "Sonnet", place: "cloud", ready: true, web: true },
  { id: "gemini", name: "Gemini", by: "Google", model: "gemini-4", place: "cloud", ready: true, web: true },
  { id: "local", name: "On this computer", by: "This computer", place: "local", ready: false, note: "Start a model server on this computer.", web: false },
];
const words = "A hosted service handles spam, delivery and backups. Running your own server gives control, and it costs steady attention that a small firm rarely has.\n\n- Deliverability is the main risk\n- Backups need testing\n\nSee [the guide](https://example.org/guide).";
const council = {
  turnId: "c", parentTurnId: null, question: "Should a two-person firm run its own email server?", depth: "council", reason: "Council", state: "completed", seq: 9,
  model: "ChatGPT, Claude, Gemini", seats: ["chatgpt", "claude", "gemini"], web: true, citations: [],
  answer: "**All three say no.** A hosted service fits a two-person firm better.\n\n**Where they differ**\n\nClaude allows an exception for firms with strict data rules.\n\n*Combined by ChatGPT.*",
  links: [{ url: "https://example.org/guide", title: "Mail guide" }],
  replies: [
    { seat: "chatgpt", name: "ChatGPT", state: "answered", text: words, challenge: "- Cost claim **Holds**" },
    { seat: "claude", name: "Claude", state: "answered", text: words + "\n\n" + words },
    { seat: "gemini", name: "Gemini", state: "failed", text: "", reason: "Gemini has reached its plan limit for now. Try again later or ask another assistant." },
  ],
};
const deep = {
  ...council, turnId: "d", parentTurnId: null, depth: "deep", question: "What changed in NQA-1 in 2022?", reason: "Deep research", model: "ChatGPT, Claude",
  answer: "The 2022 edition [reorganised the subparts](https://example.org/nqa) and kept the 18 requirements.\n\n## What this does not cover\n\nState rules.\n\n*Written by ChatGPT from the notes below. Main claims checked by Claude (Anthropic), a different provider.*",
  replies: [
    { seat: "track-1", name: "Edition changes · ChatGPT", state: "answered", text: "- Finding [page](https://example.org/nqa)" },
    { seat: "track-2", name: "Evidence against · Claude", state: "answered", text: "- None found" },
    { seat: "check", name: "Claim check · Claude", state: "answered", text: "- **Confirmed**" },
  ],
};

async function open(page: Page, turns: unknown[], path = "/chat/t", events = "") {
  await mockApi(page);
  await page.route("**/*", async route => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    const body = (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">');
    return route.fulfill({ response, body });
  });
  await page.route("**/chat/**", route => {
    if (route.request().resourceType() === "document") return route.fallback();
    const at = new URL(route.request().url()).pathname;
    if (at.endsWith("/place")) return route.fulfill(noPlaces);
    if (at === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "ChatGPT", challenge: true, cost: "subscription", seats }));
    if (at === "/chat/threads") return route.fulfill(json({ threads: [{ id: "t", title: (turns[0] as { question?: string } | undefined)?.question ?? council.question }, { id: "u", title: "Explain a pinch point" }] }));
    if (at === "/chat/threads/t") return route.fulfill(json({ id: "t", turns, proposals: [] }));
    if (at === "/chat/turns/c/events") return route.fulfill({ contentType: "text/event-stream", body: events });
    throw new Error("Unexpected Chat request " + at);
  });
  await page.goto(path);
}
const clean = async (page: Page) => {
  const scan = await new AxeBuilder({ page }).analyze();
  expect(scan.violations.filter(v => v.impact === "critical" || v.impact === "serious").map(v => v.id + " " + v.nodes[0]?.html)).toEqual([]);
};
const shot = (page: Page, name: string) => page.screenshot({ animations: "disabled", path: test.info().outputPath(name + ".png") });

test("a new chat shows who answers, where the question goes and what each way of answering does", async ({ page }) => {
  await open(page, [], "/chat");
  await expect(page.getByText("Goes to OpenAI on your plan · can search the web")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: "Explain a pinch point", exact: true })).toBeVisible();
  await shot(page, "new-chat");
  await clean(page);
  await page.getByRole("button", { name: "Council", exact: true }).click();
  await page.getByRole("button", { name: /^Assistant · ChatGPT, Claude, and Gemini/ }).click();
  await page.getByRole("checkbox", { name: /Gemini/ }).uncheck();
  await page.getByRole("checkbox", { name: /Second round/ }).check();
  await expect(page.getByRole("checkbox", { name: /On this computer/ })).toBeDisabled();
  await shot(page, "council-menu");
  await clean(page);
  await expect(page.getByText(/Goes to OpenAI and Anthropic on your plans/)).toBeVisible();
});

for (const width of [1440, 390]) test("Deep research names the planned reviewer at " + width, async ({ page }) => {
  await page.setViewportSize({ width, height: 880 });
  await open(page, [], "/chat");
  await page.getByRole("button", { name: "Deep research", exact: true }).click();
  await expect(page.getByText(/Planned reviewer for Claude’s report: ChatGPT/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await shot(page, "deep-" + width);
  await clean(page);
});

test("council answers stand side by side, and stack on a phone", async ({ page }) => {
  await open(page, [council]);
  const one = page.getByRole("article", { name: "ChatGPT" });
  const two = page.getByRole("article", { name: "Claude" });
  await expect(one).toBeVisible();
  await expect(page.getByText("Gemini has reached its plan limit")).toBeVisible();
  await shot(page, "council");
  await clean(page);
  expect((await one.boundingBox())!.y).toBe((await two.boundingBox())!.y);
  // It opens on the question and the combined answer, in the same column as the message box.
  await expect(page.getByText("All three say no.")).toBeInViewport();
  const words = (await page.getByText("All three say no.").boundingBox())!.x;
  expect(Math.abs(words - (await page.locator(".chat-compose").boundingBox())!.x)).toBeLessThan(4);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => (await two.boundingBox())!.y > (await one.boundingBox())!.y).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "council-phone");
  await clean(page);
});

test("a research report opens with the answer, with its notes and pages folded beneath", async ({ page }) => {
  await open(page, [deep]);
  const link = page.getByRole("link", { name: "reorganised the subparts" });
  await expect(link).toHaveAttribute("rel", /noreferrer/);
  await expect(page.getByText(/Main claims checked by Claude/)).toBeVisible();
  await page.getByText("Claim check · Claude").click();
  await expect(page.getByText("Confirmed")).toBeVisible();
  await page.getByText("1 web page").click();
  await expect(page.getByRole("link", { name: "Mail guide" })).toBeVisible();
  await shot(page, "deep");
  await clean(page);
});

test("a running council says what each one does, and leaves room to ask something else", async ({ page }) => {
  const live = { ...council, state: "running", answer: "", links: [], seq: 1, replies: [
    { seat: "chatgpt", name: "ChatGPT", state: "running", text: "" },
    { seat: "claude", name: "Claude", state: "running", text: "" }] };
  // A fulfilled route ends at EOF, which puts the reader into reconnect.
  // Keep these synthetic stage frames on an open stream for the live banner.
  await page.addInitScript(() => {
    const request = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await request(input, init);
      if (new URL(response.url).pathname !== "/chat/turns/c/events") return response;
      const frames = await response.arrayBuffer();
      return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array(frames)); },
      }), { headers: response.headers });
    };
  });
  await open(page, [live], "/chat/t", [
    { kind: "stage", text: "Each assistant is answering on its own" },
    { kind: "stage", seat: "claude", text: "Reading a page" },
  ].map((e, i) => "data: " + JSON.stringify({ ...e, turnId: "c", seq: i + 2 }) + "\n\n").join(""));
  await expect(page.getByRole("article", { name: "Claude" }).getByRole("status")).toHaveText("Reading a page");
  await expect(page.getByRole("article", { name: "ChatGPT" }).getByRole("status")).toHaveText("Thinking");
  await expect(page.getByText(/^Goes to/)).toHaveCount(0);
  await page.getByRole("button", { name: "+ New chat" }).first().click();
  await expect(page.getByText("Another chat is still being answered")).toBeVisible();
  await expect(page.getByText(/^Goes to OpenAI/)).toBeVisible();
  await page.getByRole("textbox", { name: "Message" }).fill("Something small");
  await expect(page.getByRole("button", { name: "Send ↑" })).toBeEnabled();
});

test("the first council in a new chat stays on its question while the answers arrive", async ({ page }) => {
  const long = Array.from({ length: 60 }, (_, i) => "Point " + (i + 1) + " of the combined answer.").join("\n\n");
  const events = [
    { kind: "reply", seat: "chatgpt", text: "ChatGPT", state: "running" }, { kind: "delta", seat: "chatgpt", text: words },
    { kind: "reply", seat: "claude", text: "Claude", state: "running" }, { kind: "delta", seat: "claude", text: words },
    { kind: "delta", text: long }, { kind: "finished", text: "Done", state: "completed" },
  ].map((e, i) => "data: " + JSON.stringify({ ...e, turnId: "c", seq: i + 1 }) + "\n\n").join("");
  const turns: unknown[] = [];
  await open(page, turns, "/chat", events);
  await page.route("**/chat/threads", route => route.request().method() === "POST" ? route.fulfill(json({ id: "t" })) : route.fallback());
  await page.route("**/chat/threads/t/turns", route => {
    turns.push({ ...council, seq: 6, answer: long });
    return route.fulfill({ ...json({ turnId: "c" }), status: 202 });
  });
  await page.getByRole("button", { name: "Council", exact: true }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(council.question);
  await page.getByRole("button", { name: "Send ↑" }).click();
  await expect(page.getByText("Point 60 of")).toBeAttached();
  await expect(page.getByRole("button", { name: "Write a brief" })).toBeAttached();
  await expect(page.getByText("Point 1 of")).toBeInViewport();
});

for (const width of [1440, 390]) test("resume a conversation and its review task at " + width, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(() => localStorage.setItem("cr.mode", "capital-projects"));
  await connectedStream(page);
  const question = "What still needs checking on the P-101 datasheet?";
  const reply = "Compare the submitted pump curve with the duty point and confirm the seal specification.";
  await open(page, [{ ...council, question, model: "Claude, ChatGPT", seats: ["claude", "chatgpt"], answer: "Review the **pump curve** before sign-off. The seal specification is still open.",
    links: [], replies: [{ seat: "claude", name: "Claude", state: "answered", text: reply },
      { seat: "chatgpt", name: "ChatGPT", state: "answered", text: "Confirm the operating range against the design basis. Record the source of the duty point." }] }]);
  const draft = page.getByRole("textbox", { name: "Message", exact: true });
  await draft.fill("Keep this draft while I check the change");
  await page.getByText("Open task", { exact: false }).first().click();
  await page.getByRole("searchbox", { name: "Find a task" }).fill("0007");
  await page.getByRole("button", { name: /Pump skid P-101 datasheet/ }).first().click();
  await expect(page.getByRole("link", { name: /Open the full case/ })).toBeVisible();
  await shot(page, "task");
  await page.keyboard.press("Escape");
  await expect(draft).toHaveValue("Keep this draft while I check the change");
  await page.goto("/chat");
  const resume = page.getByRole("region", { name: "Continue working" });
  await expect(resume.getByRole("link", { name: /WP-0007/ })).toBeVisible();
  await shot(page, "resume");
  await resume.getByRole("button", { name: /Continue chat/ }).click();
  const link = page.getByRole("link", { name: /WP-0007 · Needs approval/ });
  await expect(link).toBeVisible();
  await expect(draft).toHaveValue("");
  await expect(page.getByRole("region", { name: "Messages" })).toBeVisible();
  await page.getByText("Change task", { exact: false }).first().click();
  await page.getByRole("button", { name: "Remove shortcut" }).click();
  await page.reload();
  await expect(page.getByText("Open task", { exact: false }).first()).toBeVisible();
  await expect(link).toHaveCount(0);
});

for (const width of [1440, 390]) test("choose model defaults without losing offline members at " + width, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(() => {
    if (!localStorage.getItem("cr.chat-choice")) localStorage.setItem("cr.chat-choice",
      JSON.stringify({ council: ["claude", "offline", "chatgpt"], challenge: true, web: false }));
  });
  await open(page, [], "/chat");
  const edit = async () => {
    await page.getByRole("button", { name: /^Assistant ·/ }).click();
    await page.getByRole("button", { name: "Model defaults" }).click();
  };
  await edit();
  const panel = page.locator(".model-defaults");
  const gemini = panel.getByRole("button", { name: /^Gemini/ });
  const chat = panel.getByRole("button", { name: "Assign to Chat" });
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("cr.chat-choice")!));
  await expect(panel.getByRole("button", { name: /^On this computer/ })).toBeDisabled();
  await gemini.click();
  await chat.click();
  await panel.getByRole("button", { name: "Cancel" }).click();
  expect((await saved()).chat).toBeUndefined();
  await edit();
  if (width === 1440) await gemini.dragTo(chat);
  else {
    await gemini.click();
    await chat.click();
  }
  await expect(panel.getByRole("status")).toHaveText("Gemini selected for Chat.");
  await panel.getByRole("button", { name: /^ChatGPT/ }).press("Enter");
  await panel.getByRole("button", { name: "Assign to Council" }).press("Enter");
  await gemini.click();
  await panel.getByRole("button", { name: "Assign to Deep research" }).click();
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await shot(page, "models-" + width);
  await panel.getByRole("button", { name: "Save defaults" }).click();
  expect(await saved()).toEqual({ chat: "gemini", council: ["chatgpt", "claude", "offline"], deep: ["gemini", "claude", "chatgpt"], challenge: true, web: false });
  await page.reload();
  await expect(page.getByRole("button", { name: "Assistant · Gemini" })).toBeVisible();
});
