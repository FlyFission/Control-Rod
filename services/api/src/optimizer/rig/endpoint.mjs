// Probe only the requested service. No OS proxy, credentials, redirects, DNS
// lookups, shell commands, or automatic retries to a different destination.
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { listPeers, tailnetIPv4 } from "./inventory.mjs";

export function local(port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Choose a port between 1024 and 65535.");
  return { kind: "local", port };
}

export function selectPeer(peers, name) {
  const p = peers.find(peer => peer.name === name);
  if (!p || p.online !== true || !p.id || !p.dns || !tailnetIPv4(p.ip) ||
      peers.filter(peer => peer.name.toLowerCase() === name.toLowerCase() ||
        peer.id === p.id || peer.ip === p.ip || peer.dns === p.dns).length !== 1)
    throw Error("Choose one online Tailscale device with MagicDNS.");
  return { kind: "peer", name, id: p.id, dns: p.dns, ip: p.ip };
}

// Re-check identity even between GET /models and POST. The peer may have
// gone away or its name may have been reassigned while the user was reading.
export async function connection(target, discover = listPeers) {
  if (target.kind === "local") return { hostname: "127.0.0.1", port: local(target.port).port };
  if (target.kind !== "peer") throw Error("Unknown destination.");
  const current = selectPeer(await discover(), target.name);
  if (current.id !== target.id || current.ip !== target.ip || current.dns !== target.dns)
    throw Error("Device changed. Select it again.");
  return { hostname: current.ip, port: 443, servername: current.dns, rejectUnauthorized: true };
}

// Server data may be displayed or saved as a Chat default. Follow the Chat
// pilot's embed exclusion and discard non-chat labels and sensitive-looking IDs.
// These are hints, not proof of capability or where the service runs.
export function chatCandidate(model) {
  const id = model?.id;
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9._:/+-]{0,159}$/i.test(id) ||
      /embed|rerank|whisper|(?:^|[/:._-])(?:tts|stt|asr|cloud|transcription)(?:[/:._-]|$)/i.test(id) ||
      /(?:^|\/)(?:[a-z]|https?|file|ftp|data|ssh|s3|gs):|:\//i.test(id) ||
      /(?:^|[/:])(?:sk[-_]|rk[-_]|gh[opusr]_|github_pat_|hf_|tskey-|xox[baprs]-|AIza|AKIA|ASIA[A-Z0-9]|eyJ[a-z0-9_-]+\.)/i.test(id)) return false;
  if (id.split("/").some(part => !part || part === "." || part === "..")) return false;
  return ![model.type, model.model_type, model.object].some(kind =>
    typeof kind === "string" && /embed|rerank|speech|transcription|^tts$|^asr$/i.test(kind));
}

export function endpoint(target, reauthorize) {
  async function call(body, signal) {
    const options = await connection(target);
    if (reauthorize) await reauthorize();
    signal?.throwIfAborted();
    const client = options.servername ? https : http;
    return new Promise((resolve, reject) => {
      const headers = { "Content-Type": "application/json", "Accept-Encoding": "identity" };
      if (options.servername) headers.Host = options.servername;
      const request = client.request({
        ...options, signal, headers, agent: false,
        method: body ? "POST" : "GET", path: body ? "/v1/chat/completions" : "/v1/models",
      }, res => {
        if (res.statusCode !== 200) {
          res.destroy();
          return reject(Error("Model service refused the request."));
        }
        resolve(new Response(Readable.toWeb(res), { headers: { "Content-Type": res.headers["content-type"] ?? "" } }));
      });
      request.on("error", reject);
      request.end(body ? JSON.stringify(body) : undefined);
    });
  }
  return {
    async models(signal) {
      try {
        const limit = AbortSignal.timeout(8000);
        const res = await call(null, signal ? AbortSignal.any([signal, limit]) : limit);
        let bytes = 0;
        const chunks = [];
        for await (const chunk of res.body) {
          bytes += chunk.length;
          if (bytes > 262144) throw Error();
          chunks.push(chunk);
        }
        const { data } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const ids = data.filter(chatCandidate).map(m => m.id);
        return [...new Set(ids)].sort();
      } catch {
        throw Error("Could not list models. Check the server, device permission and /v1/models. No fallback was used.");
      }
    },
    post: call,
  };
}
