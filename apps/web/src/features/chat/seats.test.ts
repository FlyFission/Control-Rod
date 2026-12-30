import { expect, test } from "vitest";
import { chosen, type Seat } from "./seats.js";

test("an unavailable local choice never defaults to a signed-in cloud provider", () => {
  const cloud: Seat = { id: "chatgpt", name: "ChatGPT", by: "OpenAI", web: true, ready: true, place: "cloud" };
  const local: Seat = { id: "local", name: "Local", by: "Mac", web: false, ready: false, place: "local" };
  const choice = { web: false, challenge: false, chat: "local" };
  expect(chosen("chat", choice, [cloud, local])).toEqual([]);
  expect(chosen("chat", choice, [cloud])).toEqual([]);
  expect(chosen("chat", choice, [cloud, { ...local, ready: true }])[0]?.id).toBe("local");
});
