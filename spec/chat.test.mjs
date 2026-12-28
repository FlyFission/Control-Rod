// Run from the repository root with node --test spec/chat.test.mjs.
// Use the API's existing validator and production encoders. No model or database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadValidator } from "../services/api/src/schemas.ts";
import { test } from "node:test";
import { retrieveEvidence } from "../services/api/src/chat/evidence.ts";
import { readTable } from "../services/api/src/chat/revision.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const { paths, components } = JSON.parse(read("generated/openapi/openapi.json"));
const ajv = loadValidator();

test("the generated method, URL and path parameters match each live Chat route", () => {
  const routes = read("../services/api/src/chat/routes.ts");
  const app = read("../services/api/src/app.ts");
  assert.match(app, /chatRoutes\([^)]+\),\s*\{\s*prefix:\s*["']\/chat["']/);
  const expected = [...routes.matchAll(/app\.(get|post|delete|patch|put)\(\s*["']([^"']+)["']/g)]
    .map(([, method, path]) => method + " /chat" + path.replace(/:(\w+)/g, "{$1}"));
  const generated = [];
  for (const [url, methods] of Object.entries(paths)) {
    if (!url.startsWith("/chat/")) continue;
    for (const [method, op] of Object.entries(methods)) {
      generated.push(method + " " + url);
      const params = op.parameters.filter(p => p.in === "path" && p.required).map(p => p.name);
      assert.deepEqual(params, [...url.matchAll(/\{(\w+)\}/g)].map(m => m[1]));
    }
  }
  assert.deepEqual(generated.sort(), expected.sort());
});

test("browser-only pairing, one-time exchange and Chat device grants are distinct", () => {
  const devices = paths["/chat/devices"];
  const exchange = paths["/chat/devices/exchange"].post;
  const lifetime = op => op.responses[200].content["application/json"].schema.properties.expiresIn.enum;
  assert.deepEqual(devices.post.security, [{ ChatBrowser: [] }]);
  assert.deepEqual(devices.delete.security, [{ ChatBrowser: [] }]);
  assert.deepEqual(exchange.security, [{ ChatPairingCode: [] }]);
  assert.deepEqual(paths["/chat/threads"].get.security, [{ ChatBrowser: [] }, { ChatDevice: [] }]);
  assert.deepEqual(lifetime(devices.post), [120]);
  assert.deepEqual(lifetime(exchange), [600]);
  assert.equal(exchange.requestBody.required, true);
  assert.equal(ajv.validate("ChatExchange.json", {}), true);
  assert.equal(ajv.validate("ChatExchange.json", { token: "not-a-body-field" }), false);
});

test("submission has a typed 202 receipt and a closed, bounded request", () => {
  const post = paths["/chat/threads/{id}/turns"].post;
  assert.equal(post.requestBody.content["application/json"].schema.$ref, "#/components/schemas/Chat.ChatStart");
  assert.equal(post.responses[202].content["application/json"].schema.$ref, "#/components/schemas/Chat.ChatAttempt");
  const q = { question: "What is required?", requestKey: "retry_1", parentTurnId: null };
  const source = { title: "Policy", text: "Inspection is required quarterly." };
  const accepts = value => ajv.validate("ChatStart.json", value);
  assert.ok(accepts({ ...q, sources: [source] }));
  assert.ok(accepts({ ...q, challengeOf: "previous" }));
  for (const bad of [{ actor: "other" }, { depth: "invented" }, { requestKey: "bad key" },
    { sources: Array(7).fill(source) }, { sources: [{ ...source, path: "unexpected" }] }]) {
    assert.equal(accepts({ ...q, ...bad }), false);
  }
});

test("solo model selection accepts only named seats and stays out of persisted turns", () => {
  const input = { question: "Hello", requestKey: "new_turn" };
  const accepts = seat => ajv.validate("ChatStart.json", { ...input, seat });
  assert.ok(accepts("primary"));
  assert.ok(accepts("challenger"));
  assert.ok(ajv.validate("ChatStart.json", input));
  for (const seat of [null, "", "remote", "third", 1]) assert.equal(accepts(seat), false);
  assert.deepEqual(components.schemas["Chat.ChatStart"].properties.seat.enum, ["primary", "challenger"]);
  assert.ok(!Object.hasOwn(components.schemas["Chat.ChatTurn"].properties, "seat"));
});

test("cursor replay carries typed source, text and terminal frames with real citation formats", () => {
  const events = paths["/chat/turns/{id}/events"].get;
  assert.ok(events.responses[200].content["text/event-stream"]);
  assert.equal(events.parameters.find(p => p.name === "after").schema.minimum, 0);
  assert.ok(components.schemas["Chat.ChatFrame"]);
  const source = { id: "selected", title: "Policy", revision: "A", text: "Inspect quarterly." };
  const passage = retrieveEvidence("inspect", [source])[0];
  const cell = readTable({ ...source, text: "Asset\tInterval\nPump\tquarterly" }, () => true)[0];
  const frame = { turnId: "turn", seq: 1, text: "Inspection" };
  const accepts = data => ajv.validate("ChatFrame.json", { ...frame, ...data });
  for (const citation of [passage, cell]) {
    assert.ok(accepts({ kind: "source", citation }), ajv.errorsText());
    assert.equal(accepts({ kind: "source", citation: { ...citation, locator: "elsewhere" } }), false);
  }
  assert.ok(accepts({ kind: "stage" }));
  assert.ok(accepts({ kind: "delta" }));
  assert.ok(accepts({ kind: "finished", state: "interrupted" }));
  for (const invalid of [{ kind: "source" }, { kind: "delta", seq: 0 }, { kind: "unknown" },
    { kind: "finished", state: "running" }, { kind: "finished" }]) assert.equal(accepts(invalid), false);
  const turn = { turnId: "turn", seq: 1, answer: "Partial", citations: [passage], parentTurnId: null,
    question: "When?", model: "fixture", depth: "grounded", state: "interrupted", reason: "Selected passages" };
  assert.ok(ajv.validate("ChatTurn.json", turn), ajv.errorsText());
  assert.equal(ajv.validate("ChatTurn.json", { ...turn, events: [] }), false);
});
