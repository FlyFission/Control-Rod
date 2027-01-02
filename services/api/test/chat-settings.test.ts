import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { chatSettings, firstModel } from "../src/chat/settings.js";

let home: string;
let server: Server | undefined;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "chat-settings-")); });
afterEach(() => { rmSync(home, { recursive: true }); server?.close(); server = undefined; vi.restoreAllMocks(); });
const save = (value: string) => writeFileSync(join(home, "chat.json"), value);

test("Chat is on with nothing configured, and one setting switches it off", () => {
  expect(chatSettings(home, {})).toMatchObject({ model: "", challenger: "" });
  for (const off of ["0", "off", "false"]) expect(chatSettings(home, { CONTROLROD_CHAT: off })).toBeUndefined();
  save('{"enabled":false}');
  expect(chatSettings(home, {})).toBeUndefined();
  expect(chatSettings(home, { CONTROLROD_CHAT: "1" })).toBeDefined();
});

test("choices come from chat.json, and the environment wins", () => {
  save('{"model":"saved","challenger":"second","server":"http://127.0.0.1:8000"}');
  expect(chatSettings(home, {})).toMatchObject({ model: "saved", challenger: "second" });
  expect(chatSettings(home, { CONTROLROD_CHAT_MODEL: "env" })).toMatchObject({ model: "env", challenger: "second" });
});

test("a broken file or an address on another computer is reported and never stops startup", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  save("{nope");
  expect(chatSettings(home, {})).toBeUndefined();
  save('{"server":"http://192.168.1.9:8000"}');
  expect(chatSettings(home, {})).toBeDefined();
  expect(error).toHaveBeenCalledTimes(2);
});

test("without a chosen model, the first installed one that can chat is used", async () => {
  server = createServer((req, res) => {
    res.end(JSON.stringify(req.url === "/v1/models"
      ? { data: [{ id: "text-embed-1" }, { id: "Qwen" }] }
      : { models: [{ name: "big:cloud", remote_host: "https://example.com" }, { name: "nomic-embed-text" }, { name: "qwen3:8b" }] }));
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  expect(await firstModel("http://127.0.0.1:" + port)).toBe("Qwen");
  expect(await firstModel("", port)).toBe("qwen3:8b");
});

test("a second local model has its own place at the table, so two can still be compared without a cloud assistant", async () => {
  const table = (env: NodeJS.ProcessEnv) => chatSettings(home, env)!.seats!.filter((s) => s.place === "local");
  const pair = table({ CONTROLROD_CHAT_MODEL: "one", CONTROLROD_CHAT_CHALLENGER: "two" });
  expect(pair.map((s) => [s.id, s.name])).toEqual([["local", "On this computer"], ["local-2", "Second local model"]]);
  expect(await Promise.all(pair.map((s) => s.status()))).toEqual([{ ready: true, model: "one" }, { ready: true, model: "two" }]);
  expect(table({ CONTROLROD_CHAT_MODEL: "one", CONTROLROD_CHAT_CHALLENGER: "one:latest" })).toHaveLength(1);
  save(JSON.stringify({ seats: { local: { model: "two" } } }));
  const same = table({ CONTROLROD_CHAT_MODEL: "one", CONTROLROD_CHAT_CHALLENGER: "two" });
  expect((await same[1]!.status()).ready).toBe(false);
});

test("invalid seat switches never restore cloud defaults", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const seats of [null, [], { chatgpt: "false" }, { claude: 0 }]) {
    save(JSON.stringify({ seats }));
    expect(chatSettings(home, {})).toBeUndefined();
  }
});

test("a model on this computer takes pictures only when the owner says it can see", () => {
  const sees = () => chatSettings(home, {})!.seats!.filter((s) => s.pictures).map((s) => s.id);
  expect(sees()).toEqual(["chatgpt", "claude"]);
  writeFileSync(join(home, "chat.json"), JSON.stringify({ pictures: true, model: "a", challenger: "b" }));
  expect(sees()).toEqual(["chatgpt", "claude", "local", "local-2"]);
});
