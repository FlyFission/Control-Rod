// `controlrod key add` and `controlrod sign` against a stand-in for the running app and for ssh-keygen.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CardError } from "../lib/cards.mjs";
import { absoluteKeyPath, addKey, credentialIdOf, sendBack, keyChoiceFile, pickPublicKey, privatePathOf, signWaiting, sshKeygenSign } from "../lib/security-key.mjs";

const SK = "sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29t me@laptop";
const dirs = () => ({ home: mkdtempSync(join(tmpdir(), "cr-home-")), sshDir: mkdtempSync(join(tmpdir(), "cr-ssh-")) });
const fakeSign = (seen) => (pub, ns, msg) => {
  seen.push({ pub, ns, msg });
  return `-----BEGIN SSH SIGNATURE-----\nsig-of-${msg}\n-----END SSH SIGNATURE-----\n`;
};
const quiet = () => {};

test("finds the one security key in ~/.ssh, and refuses a plain key or none", () => {
  const { home, sshDir } = dirs();
  assert.throws(() => pickPublicKey({ home, sshDir }), /No security key found/);
  writeFileSync(join(sshDir, "id_ed25519_sk.pub"), SK);
  assert.equal(pickPublicKey({ home, sshDir }).pub, join(sshDir, "id_ed25519_sk.pub"));
  writeFileSync(join(sshDir, "id_ecdsa_sk.pub"), SK);
  assert.throws(() => pickPublicKey({ home, sshDir }), /More than one security key/);
  const plain = join(sshDir, "id_ed25519.pub");
  writeFileSync(plain, "ssh-ed25519 AAAAC3Nza me");
  assert.throws(() => pickPublicKey({ home, sshDir, named: plain }), /not a security key/);
  assert.equal(privatePathOf("/k/id_ed25519_sk.pub"), "/k/id_ed25519_sk");
});

test("key add signs the app's challenge with the key, sends the public key, and remembers the key", async () => {
  const { home, sshDir } = dirs();
  writeFileSync(join(sshDir, "id_ed25519_sk.pub"), SK);
  const calls = [];
  const call = async (method, path, body) => {
    calls.push({ method, path, body });
    if (path === "/auth/cli/ssh-keys/options") return { challenge: "c1", namespace: "controlrod-decision-v1" };
    return { fingerprint: "SHA256:abc" };
  };
  const seen = [];
  const orig = console.log;
  console.log = quiet;
  try {
    await addKey(call, { home, sshDir, sign: fakeSign(seen) });
  } finally {
    console.log = orig;
  }
  assert.deepEqual(seen, [{ pub: join(sshDir, "id_ed25519_sk.pub"), ns: "controlrod-decision-v1", msg: "c1" }]);
  assert.deepEqual(calls[1].body, { public_key: SK, challenge: "c1", signature: "-----BEGIN SSH SIGNATURE-----\nsig-of-c1\n-----END SSH SIGNATURE-----\n" });
  assert.equal(readFileSync(keyChoiceFile(home), "utf8").trim(), join(sshDir, "id_ed25519_sk.pub"));
});

test("sign signs the one waiting step, lists several, and says when none waits", async () => {
  const { home, sshDir } = dirs();
  writeFileSync(join(sshDir, "id_ed25519_sk.pub"), SK);
  let requests = [];
  const posted = [];
  const call = async (method, path, body) => {
    if (method === "GET") return { namespace: "controlrod-decision-v1", requests };
    posted.push(body);
    return { what: "x" };
  };
  const lines = [];
  const say = (l) => lines.push(l);
  assert.equal(await signWaiting(call, { home, sshDir, sign: fakeSign([]), say }), null);
  assert.match(lines.at(-1), /Nothing is waiting/);

  requests = [{ challenge: "a", what: 'release "One" (revision 0)', answered: false }, { challenge: "done", what: "old", answered: true }];
  const seen = [];
  await signWaiting(call, { home, sshDir, sign: fakeSign(seen), say });
  assert.deepEqual(seen.map((s) => s.msg), ["a"]);
  assert.equal(posted[0].challenge, "a");
  assert.ok(lines.some((l) => l.includes('release "One"')));

  requests = [{ challenge: "a", what: "first", answered: false }, { challenge: "b", what: "second", answered: false }];
  assert.equal(await signWaiting(call, { home, sshDir, sign: fakeSign([]), say }), null);
  assert.ok(lines.includes("  2. second"));
  const picked = await signWaiting(call, { home, sshDir, pick: "2", sign: fakeSign([]), say });
  assert.equal(picked.challenge, "b");
  await assert.rejects(signWaiting(call, { home, sshDir, pick: "3", sign: fakeSign([]), say }), CardError);
});

test("ssh-keygen is run with Control Rod's namespace and the private key handle", () => {
  const runs = [];
  const run = (cmd, args, opts) => {
    runs.push({ cmd, args, input: opts.input });
    return { status: 0, stdout: "-----BEGIN SSH SIGNATURE-----\nx\n-----END SSH SIGNATURE-----\n" };
  };
  sshKeygenSign("/k/id_ed25519_sk.pub", "controlrod-decision-v1", "chal", run);
  assert.deepEqual(runs, [{ cmd: "ssh-keygen", args: ["-Y", "sign", "-n", "controlrod-decision-v1", "-f", "/k/id_ed25519_sk"], input: "chal" }]);
  assert.throws(() => sshKeygenSign("/k/a.pub", "n", "m", () => ({ error: new Error("ENOENT") })), /ssh-keygen was not found/);
  assert.throws(() => sshKeygenSign("/k/a.pub", "n", "m", () => ({ status: 1, stdout: "" })), /did not sign/);
});

test("a key named by a relative or ~ path is remembered as an absolute path", () => {
  assert.equal(absoluteKeyPath("id_ed25519_sk.pub", "/home/me/.ssh", "/home/me"), "/home/me/.ssh/id_ed25519_sk.pub");
  assert.equal(absoluteKeyPath("~/.ssh/k.pub", "/tmp", "/home/me"), "/home/me/.ssh/k.pub");
  assert.equal(absoluteKeyPath("/abs/k.pub", "/tmp", "/home/me"), "/abs/k.pub");
});

/** An app that takes a press, or refuses it with `needs` and then takes a signature. */
function returnApp(needs) {
  const calls = [];
  const call = async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === "GET") return { package: { id: "P-1", revision: 3, title: "Fix\u001b[2J the login" }, subject_digest: { algorithm: "sha256", value: "ab" } };
    if (path.endsWith("/options")) return { options: { challenge: "CH4LL" }, namespace: "controlrod-decision-v1", subject_digest: { algorithm: "sha256", value: "ab" } };
    if (needs && !body.assertion) throw new CardError("refused", { status: 403, code: needs });
    return {};
  };
  return { call, calls };
}

test("send-back takes a press where the app does: no key, no signature (#494)", async () => {
  const { home, sshDir } = dirs();
  const { call, calls } = returnApp();
  const opts = { home, sshDir, say: quiet, sign: () => assert.fail("nothing to sign") };
  await assert.rejects(sendBack(call, "P-1", "  ", opts), /Say what to change/);
  assert.equal(calls.length, 0);
  assert.equal(await sendBack(call, "P-1", " Keep the label ", opts), "Sent back with your note.");
  assert.deepEqual(calls[1], { method: "POST", path: "/packages/P-1/decisions", body: { kind: "return", package_revision: 3, reason: "Keep the label", expected_subject_digest: { algorithm: "sha256", value: "ab" } } });
  // Any other refusal is said as it is, and never answered with a signature.
  const stale = returnApp("stale");
  await assert.rejects(sendBack(stale.call, "P-1", "x", opts), /refused/);
  assert.equal(stale.calls.length, 2);
});

test("send-back signs with the key only when the app asks for a signature", async () => {
  const { home, sshDir } = dirs();
  const { call, calls } = returnApp("unsigned");
  const seen = [];
  const said = [];
  const opts = { home, sshDir, sign: fakeSign(seen), say: (s) => said.push(s) };
  await assert.rejects(sendBack(call, "P-1", "Keep the label", opts), /nothing was sent[\s\S]*controlrod open[\s\S]*No security key found/);
  writeFileSync(join(sshDir, "id_ed25519_sk.pub"), SK);
  calls.length = 0;
  assert.match(await sendBack(call, "P-1", "Keep the label", opts), /signed with your security key/);
  assert.deepEqual(seen.map((s) => [s.ns, s.msg]), [["controlrod-decision-v1", "CH4LL"]]);
  const sent = calls.at(-1).body;
  assert.deepEqual([sent.kind, sent.package_revision, sent.reason, sent.expected_subject_digest.value], ["return", 3, "Keep the label", "ab"]);
  assert.equal(sent.assertion.id, credentialIdOf(SK));
  assert.match(sent.assertion.id, /^ssh:SHA256:[A-Za-z0-9+/]{43}$/);
  assert.deepEqual(JSON.parse(Buffer.from(sent.assertion.response.clientDataJSON, "base64url").toString()), { type: "controlrod.sshsig", challenge: "CH4LL" });
  assert.match(Buffer.from(sent.assertion.response.signature, "base64url").toString(), /sig-of-CH4LL/);
  assert.equal(said[0].includes("\u001b"), false);
  await assert.rejects(sendBack(call, "P-1", "x", { ...opts, sign: () => { throw new CardError("ssh-keygen did not sign."); } }), /did not sign/);
});
