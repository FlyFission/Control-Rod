// This module replaces only the local adapter's node:http import in the lab.
// No request is possible outside an explicitly scoped, single-generation probe.
import { AsyncLocalStorage } from "node:async_hooks";

const probes = new AsyncLocalStorage();
export const probe = (scope, run) => probes.run(scope, run);

export function request(options, reply) {
  const scope = probes.getStore();
  if (
    !scope ||
    options.hostname !== "127.0.0.1" ||
    options.port !== 11434 ||
    options.method !== "POST" ||
    options.agent !== false ||
    options.signal !== scope.signal ||
    options.path !== ["/api/show", "/api/chat"][scope.sent] ||
    Object.keys(options).some(
      (k) => !["hostname", "port", "method", "path", "agent", "signal", "headers"].includes(k),
    ) ||
    JSON.stringify(options.headers) !== '{"Content-Type":"application/json"}'
  )
    throw Error("transport refused");

  // Check the fully serialized body before the socket is opened. Reject any
  // additional field, including tools, raw histories, authorization and URLs.
  const expected =
    scope.sent === 0
      ? { model: scope.model }
      : {
          model: scope.model,
          messages: scope.messages,
          stream: true,
          think: false,
          options: { num_predict: 8192, num_ctx: 16384 },
        };
  let reject;
  return {
    on(event, callback) {
      if (event !== "error") throw Error("unexpected event");
      reject = callback;
    },
    end(body) {
      if (!reject || body !== JSON.stringify(expected)) throw Error("payload refused");
      scope.signal.throwIfAborted();
      scope.sent++;
      scope.transport(options, reply).on("error", reject).end(body);
    },
  };
}
