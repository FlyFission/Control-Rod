import { expect, test } from "@playwright/test";
import { connectedStream, mockApi } from "./mock-api.js";

test("a card shortcut copies no private context and opens the current card on a phone", async ({ page, baseURL }) => {
  const writes: string[] = [];
  const host = "https://workspace.example";
  // Serve the local test build on a simulated HTTPS host. No external traffic or real clipboard.
  await page.route(host + "/**", async route => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: new URL(url.pathname, baseURL).href });
    await route.fulfill({ response });
  });
  await mockApi(page);
  await connectedStream(page);
  page.on("request", request => {
    if (request.method() === "POST") writes.push(new URL(request.url()).pathname);
  });
  let copied = "";
  await page.exposeFunction("copyForTest", (text: string) => { copied = text; });
  await page.addInitScript(() => {
    const writeText = (window as unknown as { copyForTest: (text: string) => void }).copyForTest;
    Object.defineProperty(navigator, "clipboard", { value: { writeText } });
  });
  await page.goto(host + "/packages/WP-0007?private=discard#criteria");
  await page.getByText("About this card", { exact: true }).click();
  await page.getByRole("button", { name: "Copy link for another device" }).click();
  await expect(page.getByText(/Link copied/)).toBeVisible();
  expect(copied).toMatch(/^https:\/\/workspace\.example\/packages\/WP-0007#resume-1-\d{13}$/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("about:blank");
  await page.goto(copied);
  await expect(page.getByText(/Showing version 2/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pump skid P-101 datasheet" })).toBeVisible();
  await page.getByRole("tab", { name: "Evidence" }).click();
  await expect(page.getByRole("tabpanel")).toBeVisible();
  expect(writes).toEqual([]);
});
