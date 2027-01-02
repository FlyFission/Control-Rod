import { expect, test, type Page } from "@playwright/test";
import { json, mockApi, noPlaces } from "./mock-api.js";

for (const state of ["running", "interrupted"] as const) {
  test(`neutral restart restores a ${state} turn without repeating the send`, async ({ context, page }) => {
    const writes: string[] = [];
    const cursors: string[] = [];
    const turn = { turnId: "one", parentTurnId: null, question: "Check the private reading", answer: "Measured",
      model: "local", depth: "quick", seq: 4, citations: [], state };
    async function connect(window: Page, restarted: boolean) {
      await mockApi(window);
      await window.route("**/*", async route => {
        const req = route.request();
        if (req.resourceType() === "document") {
          const response = await route.fetch();
          const body = (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">');
          return route.fulfill({ response, body });
        }
        const url = new URL(req.url());
        if (url.pathname.endsWith("/place")) return route.fulfill(noPlaces);
        if (!url.pathname.startsWith("/chat/")) return route.fallback();
        if (req.method() !== "GET") writes.push(url.pathname);
        switch (url.pathname) {
          case "/chat/capabilities": return route.fulfill(json({ enabled: true, model: "local", challenge: false }));
          case "/chat/threads": return route.fulfill(json({ id: "t", threads: [] }));
          case "/chat/threads/t": return route.fulfill(json({ id: "t", turns: restarted ? [turn] : [], proposals: [] }));
          case "/chat/threads/t/turns": return route.fulfill(json({ turnId: turn.turnId }));
          case "/chat/turns/one/events": {
            if (!restarted) return route.fulfill({ contentType: "text/event-stream", body: "" });
            cursors.push(url.search);
            const frames = [{ seq: 5, kind: "delta", text: " precisely." }, { seq: 6, kind: "finished", text: "", state: "completed" }];
            Object.assign(turn, { state: "completed", seq: 6, answer: "Measured precisely." });
            return route.fulfill({ contentType: "text/event-stream", body: frames.map(e =>
              "data: " + JSON.stringify({ ...e, turnId: turn.turnId }) + "\n\n").join("") });
          }
          default: throw new Error("Unexpected Chat request " + url.pathname);
        }
      });
    }

    await connect(page, false);
    await page.goto("/chat");
    const input = page.getByRole("textbox", { name: "Message" });
    await input.fill(turn.question);
    await input.press("Enter");
    await expect.poll(() => page.evaluate(() => localStorage.getItem('cr.resume:["ben","software",""]'))).toBe("t");
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(turn.question);
    await page.close();

    const next = await context.newPage();
    await connect(next, true);
    await next.goto("/?launch=1");
    await expect(next).toHaveURL(/\/chat\/t$/);
    await expect(next.getByText(turn.question).last()).toBeVisible();
    await expect(next.getByText(state === "running" ? "Measured precisely." : "Interrupted · Partial answer")).toBeVisible();
    expect(cursors).toEqual(state === "running" ? ["?after=4"] : []);
    expect(writes).toEqual(["/chat/threads", "/chat/threads/t/turns"]);
  });
}
