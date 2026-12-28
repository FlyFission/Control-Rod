// https://developers.openai.com/siwc/token-sharing-open-source
// A single owner per private host directory. Only registration identifiers
// persist. Restarting always requires a new interactive authorization.
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { isAbsolute, join } from "node:path";
import { isatty } from "node:tty";

const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const registration = "dynamic_agent_client";
const random = () => randomBytes(32).toString("base64url");
type Fields = Record<string, unknown>;

function invalid(): never {
  throw new Error("ChatGPT sign-in failed. Check the registration and plan permissions, then restart.");
}

function fields(input: unknown): Fields {
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid();
  return input as Fields;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,256}$/.test(value) && value !== registration;
}

async function readPrivate(path: string): Promise<Fields | undefined> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((error) => {
    if (error.code !== "ENOENT") invalid();
  });
  if (!file) return;
  try {
    const st = await file.stat();
    if (
      !st.isFile() ||
      st.nlink !== 1 ||
      st.uid !== process.getuid?.() ||
      (st.mode & 0o777) !== 0o600 ||
      st.size > 4096
    )
      invalid();
    return fields(JSON.parse(await file.readFile("utf8")));
  } finally {
    await file.close();
  }
}

// Publish a complete record without overwriting another process's binding.
async function saveOnce(path: string, record: Fields) {
  const temporary = path + "." + randomUUID();
  await writeFile(temporary, JSON.stringify(record), { flag: "wx", mode: 0o600 });
  try {
    await link(temporary, path);
  } finally {
    await unlink(temporary);
  }
}

async function registrationFor(home: string) {
  if (!isAbsolute(home) || !process.getuid) invalid();
  const root = await lstat(home);
  if (!root.isDirectory() || root.uid !== process.getuid() || root.mode & 0o022) invalid();
  const dir = join(home, "chatgpt");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const st = await lstat(dir);
  if (!st.isDirectory() || st.uid !== process.getuid() || (st.mode & 0o777) !== 0o700) invalid();
  const path = join(dir, "account.json");
  const hostPath = join(dir, "host.json");
  const record = await readPrivate(hostPath);
  const account = await readPrivate(path);
  const host = record ? record.host : "urn:uuid:" + randomUUID();
  if (
    typeof host !== "string" ||
    !/^urn:uuid:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(host)
  )
    invalid();
  if (!account) {
    if (!record) await saveOnce(hostPath, { host });
    return { host, path, client: registration, subject: undefined };
  }
  if (
    !record ||
    account.host !== host ||
    account.issuer !== issuer ||
    !identifier(account.client) ||
    typeof account.subject !== "string" ||
    !account.subject
  )
    invalid();
  return { host, path, client: account.client, subject: account.subject };
}

type Callback = { client: string; code: string; redirect_uri: string };

function authorize(host: string, registered: string, nonce: string, verifier: string): Promise<Callback> {
  const state = random();
  return new Promise<Callback>((resolve, reject) => {
    let redirect_uri: string;
    let used = false;
    const server = createServer({ maxHeaderSize: 16384 }, (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Security-Policy", "default-src 'none'");
      if (
        used ||
        req.method !== "GET" ||
        req.headers.host !== new URL(redirect_uri).host ||
        !req.url?.startsWith("/auth/callback?")
      ) {
        res.writeHead(404).end();
        return;
      }
      const query = new URLSearchParams(req.url.slice(req.url.indexOf("?") + 1));
      if (query.getAll("state").length !== 1 || query.get("state") !== state) {
        res.writeHead(400).end();
        return;
      }
      used = true;
      const code = query.get("code");
      const client = query.get("client_id") ?? registered;
      if (
        query.has("error") ||
        !code ||
        code.length > 4096 ||
        query.getAll("code").length !== 1 ||
        !identifier(client) ||
        query.getAll("client_id").length > 1 ||
        (registered !== registration && client !== registered)
      ) {
        res.writeHead(400).end("Sign-in declined.");
        finish();
        return;
      }
      res.end("Return to Control Rod to check sign-in.");
      finish({ code, client, redirect_uri });
    });
    const timer = setTimeout(() => finish(), 180_000);
    function finish(result?: Callback) {
      used = true;
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      if (result) resolve(result);
      else reject(new Error("Authorization incomplete"));
    }
    server.once("error", () => finish());
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return finish();
      redirect_uri = "http://127.0.0.1:" + address.port + "/auth/callback";
      const params = new URLSearchParams({
        client_id: registered,
        ext_agent_host_id: host,
        scope,
        state,
        nonce,
        redirect_uri,
        resource,
        response_type: "code",
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      });
      if (registered === registration) params.set("agent_name_hint", "Control Rod");
      process.stderr.write(
        "Continue with ChatGPT in your browser. Keep this link private.\n" +
          issuer +
          "/api/accounts/authorize?" +
          params +
          "\n",
      );
    });
  });
}

async function fromIssuer(path: string, body?: URLSearchParams) {
  const response = await fetch(issuer + path, {
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    ...(body ? { method: "POST", body } : {}),
  });
  if (response.status !== 200 || !response.body) invalid();
  let size = 0;
  const chunks: Uint8Array[] = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 256 * 1024) invalid();
    chunks.push(chunk);
  }
  return fields(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}

async function verifiedSubject(jwt: unknown, client: string, nonce: string, refreshing: boolean) {
  if (typeof jwt !== "string" || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(jwt)) invalid();
  const [header, payload, signature] = jwt.split(".") as [string, string, string];
  const decode = (s: string) => fields(JSON.parse(Buffer.from(s, "base64url").toString("utf8")));
  const { alg, kid, crit } = decode(header);
  if (alg !== "RS256" || typeof kid !== "string" || !kid || crit !== undefined) invalid();
  const { keys } = await fromIssuer("/.well-known/jwks.json");
  if (!Array.isArray(keys)) invalid();
  const matching = keys.map(fields).filter((k) => k.kid === kid);
  const key = matching[0];
  if (
    !key ||
    matching.length !== 1 ||
    key.kty !== "RSA" ||
    (key.use !== undefined && key.use !== "sig") ||
    (key.alg !== undefined && key.alg !== "RS256") ||
    typeof key.n !== "string" ||
    typeof key.e !== "string"
  )
    invalid();
  const publicKey = createPublicKey({ key: { kty: "RSA", n: key.n, e: key.e }, format: "jwk" });
  if (
    (publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
    !verify("RSA-SHA256", Buffer.from(header + "." + payload), publicKey, Buffer.from(signature, "base64url"))
  )
    invalid();
  const claims = decode(payload);
  const audience = Array.isArray(claims.aud) && claims.aud.length === 1 ? claims.aud[0] : claims.aud;
  const now = Date.now() / 1000;
  if (
    claims.iss !== issuer ||
    audience !== client ||
    (claims.azp !== undefined && claims.azp !== client) ||
    typeof claims.exp !== "number" ||
    !Number.isSafeInteger(claims.exp) ||
    claims.exp <= now ||
    (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf > now)) ||
    ((!refreshing || claims.nonce !== undefined) && claims.nonce !== nonce) ||
    typeof claims.sub !== "string" ||
    !/^[!-~]{1,255}$/.test(claims.sub)
  )
    invalid();
  return claims.sub;
}

async function exchange(client: string, nonce: string, grant: Record<string, string>, expected?: string) {
  const started = Date.now();
  const data = await fromIssuer(
    "/api/accounts/oauth/token",
    new URLSearchParams({ client_id: client, resource, ...grant }),
  );
  const scopes = typeof data.scope === "string" ? data.scope.split(" ") : [];
  const token = (v: unknown): v is string => typeof v === "string" && /^[!-~]{1,32768}$/.test(v);
  if (
    !["openid", "offline_access", "resource.invoke", "chatgpt.tokens.use.direct"].every((s) => scopes.includes(s)) ||
    typeof data.token_type !== "string" ||
    data.token_type.toLowerCase() !== "bearer" ||
    !token(data.access_token) ||
    !token(data.refresh_token) ||
    typeof data.expires_in !== "number" ||
    !Number.isSafeInteger(data.expires_in) ||
    data.expires_in <= 0 ||
    data.expires_in > 3600
  )
    invalid();
  const refreshing = grant.grant_type === "refresh_token";
  const subject =
    refreshing && data.id_token === undefined
      ? expected
      : await verifiedSubject(data.id_token, client, nonce, refreshing);
  if (!subject || (expected !== undefined && subject !== expected)) invalid();
  if (refreshing && data.refresh_token === grant.refresh_token) invalid();
  const expires = started + data.expires_in * 1000;
  if (expires <= Date.now()) invalid();
  const earliest = typeof data.earliest_refresh_at === "number" ? data.earliest_refresh_at * 1000 : 0;
  return {
    subject,
    access: data.access_token,
    refresh: data.refresh_token,
    expires,
    renewAt: Math.min(expires, Math.max(earliest, expires - Math.min(60_000, data.expires_in * 100))),
  };
}

// Consume the rotating refresh token once, even on an ambiguous failure.
// Concurrent requests share the same renewal. A failure requires new OAuth.
function bearer(client: string, nonce: string, session: Awaited<ReturnType<typeof exchange>> | undefined) {
  let renewing: Promise<string> | undefined;
  return async () => {
    if (renewing) return renewing;
    if (!session) invalid();
    if (Date.now() < session.renewAt) return session.access;
    const { subject, refresh } = session;
    session = undefined;
    renewing = exchange(client, nonce, { grant_type: "refresh_token", refresh_token: refresh }, subject)
      .then((next) => {
        session = next;
        return next.access;
      })
      .catch(invalid)
      .finally(() => {
        renewing = undefined;
      });
    return renewing;
  };
}

export async function signInWithChatGPT(home: string): Promise<() => Promise<string>> {
  if (!isatty(0) || !isatty(2)) throw new Error("ChatGPT sign-in requires an interactive terminal.");
  try {
    const saved = await registrationFor(home);
    const nonce = random(),
      code_verifier = random();
    const { client, code, redirect_uri } = await authorize(saved.host, saved.client, nonce, code_verifier);
    const initial = await exchange(
      client,
      nonce,
      { grant_type: "authorization_code", code, code_verifier, redirect_uri },
      saved.subject,
    );
    if (!saved.subject) {
      await saveOnce(saved.path, { host: saved.host, issuer, client, subject: initial.subject });
      process.stderr.write("Eligible requests use your ChatGPT plan. Manage usage in ChatGPT settings.\n");
    }
    return bearer(client, nonce, initial);
  } catch {
    // Never surface issuer bodies, filesystem details, the code or any token.
    invalid();
  }
}
