import { expect, test } from "vitest";
import { chosen, destination, isPrivate, loadChoice, type Seat } from "./seats.js";

test("only absent Council preferences use defaults, while duplicate seats cannot satisfy quorum", () => {
  const seats: Seat[] = ["a", "b", "c", "d", "e"].map(id => ({ id, name: id, by: id, place: "cloud", ready: true, web: true }));
  const read = (council?: unknown) => {
    localStorage.setItem("cr.chat-choice", JSON.stringify({ council, chat: "local", web: false }));
    return chosen("council", loadChoice(), seats).map(s => s.id);
  };
  try {
    expect(read()).toEqual(["a", "b", "c", "d"]);
    expect(read([])).toEqual([]);
    expect(read("invalid")).toEqual([]);
    expect(read(["a", "a", "missing", null])).toEqual(["a"]);
    expect(read(["a", "a", "missing", "d", "b", "e"])).toEqual(["a", "d", "b"]);
    expect(loadChoice()).toMatchObject({ chat: "local", web: false, council: ["a", "missing", "d", "b"] });
  } finally {
    localStorage.removeItem("cr.chat-choice");
  }
});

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
  expect(destination("deep", [lead, search], true)).toContain("Claude (self-check)");
  expect(destination("deep", [lead, other], true)).toContain("Planned reviewer for Claude’s report: ChatGPT (different provider)");
  expect(destination("deep", [search, { ...other, by: search.by }], true)).toContain("ChatGPT (same provider)");
  expect(destination("deep", [search], true)).toContain("Gemini (self-check, search results only)");
  expect(destination("deep", [lead, search, other], true)).toContain("ChatGPT (different provider)");
  const selected = chosen("deep", { deep: ["claude", "chatgpt"], web: true, challenge: false }, [lead, { ...other, ready: false }]);
  expect(destination("deep", selected, true)).toContain("Claude (self-check)");
  expect(destination("deep", selected, true)).not.toContain("ChatGPT");
  const unavailable = chosen("deep", { deep: ["chatgpt"], web: true, challenge: false }, [lead, { ...other, ready: false }]);
  expect(destination("deep", unavailable, true)).toBe("");
});
