import { expect, test } from "vitest";
import { chosen, destination, isPrivate, type Seat } from "./seats.js";

test("an unavailable local choice never defaults to a signed-in cloud provider", () => {
  const cloud: Seat = { id: "chatgpt", name: "ChatGPT", by: "OpenAI", web: true, ready: true, place: "cloud" };
  const local: Seat = { id: "local", name: "Local", by: "Mac", web: false, ready: false, place: "local" };
  const choice = { web: false, challenge: false, chat: "local" };
  expect(chosen("chat", choice, [cloud, local])).toEqual([]);
  expect(chosen("chat", choice, [cloud])).toEqual([]);
  expect(chosen("chat", choice, [cloud, { ...local, ready: true }])[0]?.id).toBe("local");
});

test("the line beside Send says when private answers above are left out", () => {
  const cloud: Seat = { id: "chatgpt", name: "ChatGPT", by: "OpenAI", web: true, ready: true, place: "cloud" };
  const local: Seat = { id: "local", name: "On this computer", by: "This computer", web: false, ready: true, place: "local" };
  expect(isPrivate({ model: "On this computer" }, [cloud, local])).toBe(true);
  expect(isPrivate({ model: "ChatGPT", lookup: true }, [cloud, local])).toBe(true);
  expect(isPrivate({ model: "ChatGPT, On this computer" }, [cloud, local])).toBe(false);
  expect(destination("chat", [cloud], false, true)).toBe("Goes to OpenAI on your plan, without the private answers above");
  expect(destination("chat", [local], false, true)).toBe("Stays on this computer");
});

test("the research preview distinguishes an outside reader, a self-check and search alone", () => {
  const lead: Seat = { id: "claude", name: "Claude", by: "Anthropic", web: true, ready: true, place: "cloud" };
  const search = { ...lead, id: "gemini", name: "Gemini", by: "Google" };
  const other = { ...lead, id: "chatgpt", name: "ChatGPT", by: "OpenAI" };
  expect(destination("deep", [lead, search], true)).toContain("Claude will check its own report");
  expect(destination("deep", [lead, other], true)).toContain("ChatGPT will check Claude");
  expect(destination("deep", [search, { ...other, by: search.by }], true)).toContain("same-provider review by ChatGPT");
  expect(destination("deep", [search], true)).toContain("search results only");
});
