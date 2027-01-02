/** Files in Chat: dropped, pasted and chosen, read in the browser, and shown with the question. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { json, mockApi, noPlaces } from "./mock-api.js";

const at = (name: string) => fileURLToPath(new URL("fixtures/chat/" + name, import.meta.url));
const seat = (id: string, name: string, by: string, pictures: boolean) =>
  ({ id, name, by, place: "cloud", ready: true, web: true, ...(pictures ? { pictures: true } : {}) });
type Sent = { question: string; seats?: string[]; depth?: string; sources?: { title: string; text: string }[]; pictures?: { title: string; type: string; data: string }[] };

const NAMES: Record<string, string> = { claude: "Claude", chatgpt: "ChatGPT", gemini: "Gemini" };
const as = (s: Sent) => ({ model: (s.seats ?? []).map(id => NAMES[id]).join(", "), depth: s.depth === "council" ? "council" : "quick", ...(s.depth === "council" ? { seats: s.seats, replies: [] } : {}) });

async function open(page: Page) {
  const sent: Sent[] = [];
  await mockApi(page);
  await page.route("**/*", async route => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    return route.fulfill({ response, body: (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">') });
  });
  await page.route("**/chat/**", route => {
    const req = route.request();
    if (req.resourceType() === "document") return route.fallback();
    const path = new URL(req.url()).pathname;
    if (path.endsWith("/place")) return route.fulfill(noPlaces);
    const done = sent.length ? [{
      turnId: "a", parentTurnId: null, question: sent[0]!.question, ...as(sent[0]!), reason: "", state: "completed", seq: 2, answer: "A red square.", citations: [],
      files: [
        ...(sent[0]!.sources ?? []).map((s, i) => ({ id: "s" + i, title: s.title, kind: "text", type: "text/plain", size: s.text.length })),
        ...(sent[0]!.pictures ?? []).map((p, i) => ({ id: "p" + i, title: p.title, kind: "image", type: p.type, size: 10 })),
      ],
    }] : [];
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "Claude", challenge: true, cost: "subscription",
      seats: [seat("claude", "Claude", "Anthropic", true), seat("chatgpt", "ChatGPT", "OpenAI", true), { ...seat("gemini", "Gemini", "Google", false), room: 120_000 }] }));
    if (path === "/chat/threads") return route.fulfill(json({ id: "t", threads: [] }));
    if (path === "/chat/threads/t") return route.fulfill(json({ id: "t", turns: done, proposals: [] }));
    if (path === "/chat/threads/t/turns") { sent.push(req.postDataJSON() as Sent); return route.fulfill(json({ turnId: "a" })); }
    if (path === "/chat/turns/a/events") return route.fulfill({ contentType: "text/event-stream",
      body: [{ seq: 1, kind: "delta", text: "A red square." }, { seq: 2, kind: "finished", text: "", state: "completed" }].map(e => "data: " + JSON.stringify({ ...e, turnId: "a" }) + "\n\n").join("") });
    if (path.startsWith("/chat/files/p")) return route.fulfill({ contentType: "application/octet-stream", body: readFileSync(at("screen.png")) });
    if (path.startsWith("/chat/files/s")) return route.fulfill({ contentType: "application/octet-stream", body: sent[0]!.sources![Number(path.at(-1))]!.text });
    throw new Error("Unexpected Chat request " + path);
  });
  await page.goto("/chat");
  return sent;
}
const choose = (page: Page, ...names: string[]) => page.getByLabel("Choose files").setInputFiles(names.map(at));
const shot = (page: Page, name: string) => page.screenshot({ animations: "disabled", path: test.info().outputPath(name + ".png") });

test("a PDF, a Word file and a workbook are read here and sent as text, with the drawn page as a picture", async ({ page }) => {
  const sent = await open(page);
  await choose(page, "report.pdf", "basis.docx", "flows.xlsx");
  const attached = page.getByRole("list", { name: "Attached", exact: true });
  await expect(attached.getByRole("listitem")).toHaveCount(4);
  await page.getByRole("textbox", { name: "Message" }).fill("What matters here?");
  await shot(page, "composer");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("A red square.", { exact: true })).toBeVisible();
  const [pdf, word, sheet] = sent[0]!.sources!;
  expect(pdf!.text).toContain("[Page 1]\nHeat balance report.");
  expect(pdf!.text).toContain("[Page 2, attached as a picture]");
  expect(sent[0]!.pictures!.map(p => p.title)).toEqual(["report.pdf, page 2"]);
  expect(word!.text).toBe("# Pump basis\nThe relief valve opens before the casing limit.\n- First check\n| Item | Value |\n| Tag | P-101 |");
  expect(sheet!.text).toBe("[Sheet: Flows]\nA1: Tag | B1: Date | C1: Flow\nA2: P-101 | B2: 2026-03-04 | C2: 12.5\nA3: P-102 | B3: 2026-03-05 | C3: 7.5\nC4: 20 (=SUM(C2:C3))\n\n[Sheet: Notes, hidden]\nA1: Checked & agreed");
  await expect(attached).toHaveCount(0);
  await page.getByRole("button", { name: "Open basis.docx" }).click();
  await expect(page.locator(".chat-panel")).toContainText("The relief valve opens");
});

test("a pasted screenshot is shown, sent at a readable size and comes back when the question is asked again", async ({ page }) => {
  const sent = await open(page);
  const input = page.getByRole("textbox", { name: "Message" });
  const data = readFileSync(at("screen.png")).toString("base64");
  await input.evaluate((el, b64) => {
    const clip = new DataTransfer();
    clip.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], "image.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clip, bubbles: true, cancelable: true }));
  }, data);
  await expect(page.getByRole("img", { name: "Screenshot 1.png" })).toBeVisible();
  await input.fill("What is this?");
  await input.press("Enter");
  await expect(page.getByText("A red square.", { exact: true })).toBeVisible();
  const bytes = Buffer.from(sent[0]!.pictures![0]!.data, "base64");
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([2000, 1000]);
  await expect(page.getByRole("list", { name: "Attached to this question" }).getByRole("img")).toBeVisible();
  await shot(page, "answered");
  await page.getByRole("button", { name: "Edit or retry" }).click();
  await expect(page.getByRole("list", { name: "Attached", exact: true }).getByRole("img")).toBeVisible();
  await expect(input).toHaveValue("What is this?");
  const scan = await new AxeBuilder({ page }).include(".chat-page").analyze();
  expect(scan.violations.filter(v => v.impact === "critical" || v.impact === "serious").map(v => v.id)).toEqual([]);
});

test("a dropped picture names the assistant that cannot see it, and nothing is sent", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const sent = await open(page);
  await page.getByText("Claude", { exact: true }).first().click();
  await page.getByRole("button", { name: /^Gemini/ }).click();
  const drop = await page.evaluateHandle(b64 => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], "plant.png", { type: "image/png" }));
    return data;
  }, readFileSync(at("screen.png")).toString("base64"));
  // The whole window takes a file, not only the conversation.
  await page.locator("body").dispatchEvent("drop", { dataTransfer: drop });
  await expect(page.getByRole("img", { name: "plant.png" })).toBeVisible();
  await page.getByRole("textbox", { name: "Message" }).fill("What is this?");
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  await expect(page.getByText(/Gemini cannot see pictures here/)).toBeVisible();
  expect(sent).toHaveLength(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "phone");
  await page.getByRole("button", { name: "Remove plant.png" }).click();
  await expect(page.getByText("Goes to Google")).toBeVisible();
});

test("a long paste becomes an attachment, and a file nobody can read says what to do", async ({ page }) => {
  const sent = await open(page);
  const input = page.getByRole("textbox", { name: "Message" });
  await input.evaluate(el => {
    const clip = new DataTransfer();
    clip.setData("text/plain", "pump trip at 04:12\n".repeat(600));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clip, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole("button", { name: "Pasted text 1.txt", exact: true })).toBeVisible();
  await page.getByLabel("Choose files").setInputFiles({ name: "model.bin", mimeType: "application/octet-stream", buffer: Buffer.from([0, 255, 254, 1]) });
  await expect(page.getByText(/model.bin is not a kind of file Chat can read/)).toBeVisible();
  await input.fill("Why did it trip?");
  await input.press("Enter");
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.sources![0]!.text).toHaveLength(11400);
});

test("a page with a labelled drawing or a picture goes along as a picture, and a ruled table does not", async ({ page }) => {
  const sent = await open(page);
  await choose(page, "drawings.pdf");
  const attached = page.getByRole("list", { name: "Attached", exact: true });
  await expect(attached.getByRole("listitem")).toHaveCount(3);
  await page.getByRole("button", { name: "Remove drawings.pdf, page 3" }).click();
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  await page.getByRole("button", { name: "Send" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.question).toBe("What matters in this?");
  expect(sent[0]!.pictures!.map(p => p.title)).toEqual(["drawings.pdf, page 2"]);
  const text = sent[0]!.sources![0]!.text;
  expect(text).toContain("[Page 1]\n");
  expect(text).toMatch(/\[Page 2, attached as a picture\]\n[^[]*P-101 FEED PUMP/);
  expect(text).toContain("[Page 3, with a drawing or picture that was not attached]");
});

test("drawings that did not fit are named, and so are files past the limit, once", async ({ page }) => {
  await open(page);
  await choose(page, "drawings.pdf", "screen.png", "screen.png", "screen.png", "screen.png", "screen.png", "screen.png", "screen.png");
  const said = page.locator(".chat-bottom [role=status]");
  await expect(said).toContainText("screen.png was not added. A question can carry 6 files and 6 pictures.");
  await expect(said).toContainText("drawings.pdf: pages 2, 3 go as text only.");
  await shot(page, "limits");
});

test("Council with Gemini and a picture offers the assistants that can see it, and a follow-up stays with them", async ({ page }) => {
  const sent = await open(page);
  await page.getByRole("button", { name: "Council", exact: true }).click();
  await choose(page, "screen.png");
  await expect(page.getByText("Gemini cannot see pictures here.")).toBeVisible();
  await shot(page, "offer");
  await page.getByRole("button", { name: "Ask Claude and ChatGPT" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill("What is this?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.seats).toEqual(["claude", "chatgpt"]);
  await expect(page.getByText("A red square.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Council", exact: true }).click();
  await expect(page.getByText("Claude and ChatGPT", { exact: true })).toBeVisible();
  // Gemini comes back when it is picked, with word of what it will miss, and in a new chat.
  await page.getByText("Claude and ChatGPT", { exact: true }).click();
  await page.getByRole("checkbox", { name: /Gemini/ }).check();
  await expect(page.getByText("Claude, ChatGPT, and Gemini will not get everything attached earlier in this chat.")).toBeVisible();
  await page.getByRole("textbox", { name: "Message" }).fill("Why?");
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  await page.getByRole("button", { name: "+ New chat" }).first().click();
  await page.getByRole("button", { name: "Council", exact: true }).click();
  await expect(page.getByText("Claude, ChatGPT, and Gemini", { exact: true })).toBeVisible();
});

test("a text longer than Gemini reads offers one that reads it whole", async ({ page }) => {
  const sent = await open(page);
  await page.getByText("Claude", { exact: true }).first().click();
  await page.getByRole("button", { name: /^Gemini/ }).click();
  await page.getByLabel("Choose files").setInputFiles({ name: "log.txt", mimeType: "text/plain", buffer: Buffer.from("pump trip at 04:12\n".repeat(8000)) });
  await expect(page.getByText("Gemini reads about 60 pages at a time. This is about 76.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  await page.getByRole("button", { name: "Ask Claude", exact: true }).click();
  await page.getByRole("textbox", { name: "Message" }).fill("Why?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.seats).toEqual(["claude"]);
});

test("a page printed from a browser is text, however it is laid out, until something is drawn on it", async ({ page, context }) => {
  const row = (n: number) => `<tr>${"<td>FV-30" + n + "</td><td>open</td><td>12.5</td>"}</tr>`;
  const print = await context.newPage();
  await print.setContent(`<style>section{break-after:page} td{border:1px solid #000;padding:4px} .box{border:1px solid #333;border-radius:9px;padding:9px;margin:9px} .fill{background:#eee;border-radius:20px;padding:6px} .line{border-bottom:1px solid #000;width:200px;height:30px}</style>
    <section><h1>Findings</h1><ul>${"<li>The pump trips when the header pressure falls</li>".repeat(14)}</ul></section>
    <section>${'<div class="box">The relief valve opens before the casing limit</div><p><span class="fill">Checked</span></p>'.repeat(5)}</section>
    <section><table>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(row).join("")}</table></section>
    <section><p>Prepared by</p><div class="line"></div><p>Checked by</p><div class="line"></div><p>Approved on the date written here</p><div class="line"></div></section>
    <section><h1>Contents</h1><p><a href="#a">1 Scope and purpose of this report</a> 3</p><p><a href="#b">2 Method and the data that was used</a> 5</p></section>
    <section><p>Figure 1. Loop A with the relief valve and its tank, seen from the north side</p><svg width="400" height="300" fill="none" stroke="#000"><circle cx="80" cy="90" r="40"/><path d="M120 90H260M250 80L260 90L250 100M180 70L210 110V70L180 110Z"/><rect x="260" y="50" width="90" height="90"/></svg></section>`);
  const buffer = await print.pdf();
  await print.close();
  const sent = await open(page);
  await page.getByLabel("Choose files").setInputFiles({ name: "printed.pdf", mimeType: "application/pdf", buffer });
  await expect(page.getByRole("button", { name: "printed.pdf", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Send" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.pictures!.map(p => p.title)).toEqual(["printed.pdf, page 6"]);
});
