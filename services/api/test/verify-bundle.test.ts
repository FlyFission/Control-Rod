import { readFileSync } from "node:fs";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { describe, expect, it } from "vitest";
import { type EventRecord, eventDigest } from "../src/events.js";
import { digest } from "../src/kernel.js";
import { type InclusionBundle, keyDigest, sealChallenge, sealSubject } from "../src/seals.js";
import { loadValidator } from "../src/schemas.js";
import { CONNECTION_FIELDS, EGRESS_FIELDS, EGRESS_REQUIRED, egressShapeProblem } from "../src/verify-egress.js";
import { parseVerifyCliArgs, verifyBundleText } from "../src/verify-bundle.js";

/** The offline bundle check behind `pnpm cr verify` (docs/auditing.md). The sealed case is in seals.test.ts. */
type Json = Record<string, any>;

function chain(specs: { type: string; subject: string; data?: Json }[]): EventRecord[] {
  const out: EventRecord[] = [];
  for (const [i, s] of specs.entries()) {
    const prev = out.at(-1)?.digest;
    const rest = { seq: i + 1, at: `2026-11-21T00:00:0${i}.000Z`, type: s.type, subject: s.subject, actor: { kind: "system" as const, id: "test" }, ...(s.data ? { data: s.data } : {}), ...(prev ? { prev } : {}) };
    out.push({ ...rest, digest: { algorithm: "sha256", value: eventDigest(rest) } });
  }
  return out;
}

const segment = chain([
  { type: "package.created", subject: "WP-1" },
  { type: "run.queued", subject: "R-1", data: { package: "WP-1" } },
  { type: "package.created", subject: "WP-2" },
]);
const bundle = {
  package_id: "WP-1", segment, seal: null,
  head: { seq: 3, digest: segment[2]!.digest.value },
  witnessed: false, statement: "Local chain, not witnessed",
};

// Hand-written receipts below are standalone summaries (binding marker, no bundle claims).
const SA = "### Control Rod check summary (standalone, unaccepted)\n- **Accepted by:** not accepted in Control Rod (standalone check)\n";

/** A package accepted on revision A, used by the sealed cases below. */
const diffA = "1".repeat(64);
const diffB = "2".repeat(64);
const headA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const headB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

const mkSpecs = (withHead: boolean) => [
  { type: "package.created", subject: "PR-42" },
  { type: "run.started", subject: "R-1", actor: { kind: "agent" as const, id: "author-claude" }, data: { package: "PR-42", role: "author", round: 1 } },
  {
    type: "run.succeeded",
    subject: "R-1",
    actor: { kind: "agent" as const, id: "author-claude" },
    data: { package: "PR-42", role: "author", round: 1, ...(withHead ? { head_sha: headA } : {}), outputs: [{ name: "diff.patch", sha256: diffA }] },
  },
  {
    type: "package.pre-checked",
    subject: "PR-42",
    actor: { kind: "agent" as const, id: "checker-codex" },
    data: { revision: 1, round: 1, outcome: "pass", findings: 0, shared_runtime: false },
  },
  {
    type: "decision.accept",
    subject: "PR-42",
    actor: { kind: "human" as const, id: "mem_owner" },
    data: { revision: 1, decision: "D-revA", subject_digest: { algorithm: "sha256", value: "3".repeat(64) } },
  },
];
/** A sealed inclusion proof over these events, signed with a fresh P-256 key; returns the key's SHA-256 too. */
const buildKeyed = (specs: ReturnType<typeof mkSpecs>): { bundle: InclusionBundle; key: string } => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const cose = Buffer.from(
    isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x, "base64url")],
        [-3, Buffer.from(jwk.y, "base64url")],
      ]),
    ),
  );
  const chainWithActors = (): EventRecord[] => {
    const out: EventRecord[] = [];
    for (const [i, s] of specs.entries()) {
      const prev = out.at(-1)?.digest;
      const rest = {
        seq: i + 1,
        at: `2026-11-22T00:00:0${i}.000Z`,
        type: s.type,
        subject: s.subject,
        actor: s.actor ?? { kind: "system" as const, id: "test" },
        ...(s.data ? { data: s.data } : {}),
        ...(prev ? { prev } : {}),
      };
      out.push({ ...rest, digest: { algorithm: "sha256", value: eventDigest(rest) } });
    }
    return out;
  };
  const baseEvents = chainWithActors();
  const head = baseEvents[baseEvents.length - 1]!;
  const sealedAt = new Date().toISOString();
  const subjectDigest = sealSubject("mem_owner", "org_test", { head_seq: head.seq, head_digest: head.digest.value, purpose: "PR bundle", sealed_at: sealedAt });
  const nonce = "0123456789abcdef0123456789abcdef";
  const clientData = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: sealChallenge(subjectDigest, nonce), origin: "http://localhost:7300" }));
  const rpHash = createHash("sha256").update("localhost").digest();
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(1);
  const authData = Buffer.concat([rpHash, Buffer.from([0x05]), counter]);
  const signature = sign("sha256", Buffer.concat([authData, createHash("sha256").update(clientData).digest()]), privateKey);
  const seal = {
    id: "seal_revA",
    org_id: "org_test",
    payload: { head_seq: head.seq, head_digest: head.digest, org_id: "org_test", sealed_at: sealedAt, signer_id: "mem_owner", purpose: "PR bundle" },
    subject_digest: { algorithm: "sha256", value: subjectDigest },
    nonce,
    assertion: {
      credential_id: Buffer.from(randomBytes(16)).toString("base64url"),
      authenticator_data: authData.toString("base64url"),
      client_data_json: clientData.toString("base64url"),
      signature: signature.toString("base64url"),
    },
  };
  const lastPrev = head.digest;
  const sealRecRest = {
    seq: head.seq + 1,
    at: "2026-11-22T00:00:10.000Z",
    type: "chain.sealed",
    subject: seal.id,
    actor: { kind: "human" as const, id: "mem_owner" },
    data: { head_seq: head.seq, head_digest: head.digest.value, purpose: "PR bundle", seal_digest: digest(seal), key_digest: keyDigest(cose) },
    prev: lastPrev,
  };
  const segment: EventRecord[] = [...baseEvents, { ...sealRecRest, digest: { algorithm: "sha256", value: eventDigest(sealRecRest) } }];
  const proofA: InclusionBundle = {
    package_id: "PR-42",
    segment,
    seal,
    seal_evidence: { public_key: cose.toString("base64url"), rp_id: "localhost", origins: ["http://localhost:7300"] },
    witnessed: false,
    statement: "Local chain, not witnessed",
  };
  return { bundle: proofA, key: keyDigest(cose) };
};
const build = (specs: ReturnType<typeof mkSpecs>): InclusionBundle => buildKeyed(specs).bundle;

describe("pnpm cr verify", () => {
  it("passes an untouched unsealed bundle and says nothing authenticates it", async () => {
    const r = await verifyBundleText(JSON.stringify(bundle));
    expect(r.code).toBe(0);
    expect(r.lines[0]).toBe("OK    WP-1: 2 entries (1, 2) recompute and link through the chain from entry 1 to entry 3.");
    expect(r.lines.join("\n")).toContain("No seal covers these entries");
    expect(r.lines.join("\n")).toContain("Local chain, not witnessed");
  });

  it("accepts the whole proof response as well as the bundle the Records page downloads", async () => {
    expect((await verifyBundleText(JSON.stringify({ ok: true, chain: {}, check: {}, bundle }))).code).toBe(0);
  });

  it("fails an edited entry, a missing entry and a cut tail, naming the problem", async () => {
    const edited = structuredClone(bundle) as Json;
    edited.segment[1].data = { package: "WP-2" };
    expect(await verifyBundleText(JSON.stringify(edited))).toEqual({ code: 1, lines: ["FAIL  WP-1: event 2 does not match its digest."] });
    const missing = structuredClone(bundle) as Json;
    missing.segment.splice(1, 1);
    expect((await verifyBundleText(JSON.stringify(missing))).lines[0]).toBe("FAIL  WP-1: event 2 is missing from the segment.");
    const cut = structuredClone(bundle) as Json;
    cut.segment.pop();
    expect((await verifyBundleText(JSON.stringify(cut))).lines[0]).toBe("FAIL  WP-1: the segment does not end at the head the bundle states.");
  });

  it("refuses a file that is not a bundle", async () => {
    expect((await verifyBundleText("not json")).code).toBe(2);
    expect((await verifyBundleText(JSON.stringify({ hello: "world" }))).code).toBe(2);
  });

  it("checks an audit export for a time window, deriving its entries from their recorded times", async () => {
    const window = { ...bundle, package_id: undefined, window: { from: "2026-11-21T00:00:01Z", to: "2026-11-21T00:00:03Z" } };
    delete (window as Json).package_id;
    const ok = await verifyBundleText(JSON.stringify(window));
    expect(ok.code).toBe(0);
    expect(ok.lines[0]).toBe("OK    window 2026-11-21T00:00:01Z to 2026-11-21T00:00:03Z: 2 entries (2, 3) recompute and link through the chain from entry 1 to entry 3.");
    const empty = structuredClone(window) as Json;
    empty.window = { from: "2027-01-01T00:00:00Z", to: "2027-02-01T00:00:00Z" };
    expect((await verifyBundleText(JSON.stringify(empty))).lines[0]).toBe("FAIL  window 2027-01-01T00:00:00Z to 2027-02-01T00:00:00Z: the segment records nothing inside the window.");
    const backwards = structuredClone(window) as Json;
    backwards.window = { from: "2026-11-21T00:00:03Z", to: "2026-11-21T00:00:01Z" };
    expect((await verifyBundleText(JSON.stringify(backwards))).lines[0]).toContain("the window is not valid: from must be before to");
    // Finer than a millisecond would be truncated and select the wrong events, so it is refused.
    const fine = structuredClone(window) as Json;
    fine.window = { from: "2026-11-21T00:00:00.0005Z", to: "2026-11-21T00:00:00.0015Z" };
    expect((await verifyBundleText(JSON.stringify(fine))).lines[0]).toContain("at most millisecond precision");
    const edited = structuredClone(window) as Json;
    edited.segment[2].at = "2026-11-21T00:00:02.500Z";
    expect((await verifyBundleText(JSON.stringify(edited))).lines[0]).toContain("event 3 does not match its digest");
  });

  it("limits a standalone match to recorded work even if the criteria change under the same diff", async () => {
    const proof = JSON.stringify(build(mkSpecs(true)));
    for (const criteria of ["1".repeat(64), "2".repeat(64)]) {
      const metadata = { standalone: true, package_id: "PR-42", revision: 1, head_sha: headA, diff_sha256: diffA, criteria_sha256: criteria, outcome: "pass" };
      const receiptText = `<!-- controlrod-check-binding: ${JSON.stringify(metadata)} -->\n${SA}`;
      const result = await verifyBundleText(proof, { receiptText });
      expect(result.code, result.lines.join("\n")).toBe(0);
      expect(result.lines.join("\n")).toContain("This offline check does not read the current issue or base branch.");
      expect(result.lines.join("\n")).toContain("The standalone check's criteria, checker and verdict are outside this acceptance.");
    }
  });

  it("rejects a proof accepted on revision A when verified against an Action receipt for revision B", async () => {
    const proofA = build(mkSpecs(true));
    const proofNoHead = build(mkSpecs(false));
    const segment = proofA.segment;

    const receiptA = `<!-- controlrod-pr-receipt:v1 -->\n<!-- controlrod-check-binding: {"standalone":true,"package_id":"PR-42","revision":1,"head_sha":"${headA}","diff_sha256":"${diffA}","outcome":"pass"} -->\n${SA}`;
    const receiptB = `<!-- controlrod-pr-receipt:v1 -->\n<!-- controlrod-check-binding: {"standalone":true,"package_id":"PR-42","revision":2,"head_sha":"${headB}","diff_sha256":"${diffB}","outcome":"pass"} -->\n${SA}`;
    const receiptSameRevNewDiff = `<!-- controlrod-pr-receipt:v1 -->\n<!-- controlrod-check-binding: {"standalone":true,"package_id":"PR-42","head_sha":"${headB}","diff_sha256":"${diffB}","outcome":"pass"} -->\n${SA}`;

    // Matching revision A receipt passes.
    const okA = await verifyBundleText(JSON.stringify(proofA), { receiptText: receiptA });
    expect(okA.code, okA.lines.join("\n")).toBe(0);
    expect(okA.lines.join("\n")).toContain("Acceptance link holds");

    // Standalone check without receipt still sees valid internal chain for A,
    // while checking against revision B or diff B fails offline detection.
    const badB = await verifyBundleText(JSON.stringify(proofA), { receiptText: receiptB });
    expect(badB.code).toBe(1);
    expect(badB.lines[0]).toContain("revision 1, not expected revision 2");

    const badDiff = await verifyBundleText(JSON.stringify(proofA), { receiptText: receiptSameRevNewDiff });
    expect(badDiff.code).toBe(1);
    expect(badDiff.lines[0]).toContain("do not cover receipt diff");

    // Finding 1: a receipt without a valid diff digest cannot be verified.
    const noDiff = `<!-- controlrod-check-binding: {"standalone":true,"package_id":"PR-42","revision":1,"head_sha":"${headA}"} -->\n${SA}`;
    const noDiffR = await verifyBundleText(JSON.stringify(proofA), { receiptText: noDiff });
    expect(noDiffR.code).toBe(1);
    expect(noDiffR.lines[0]).toContain("no valid diff digest");
    const badDigest = `<!-- controlrod-check-binding: {"standalone":true,"package_id":"PR-42","revision":1,"diff_sha256":"not-a-digest"} -->\n${SA}`;
    expect((await verifyBundleText(JSON.stringify(proofA), { receiptText: badDigest })).code).toBe(1);
    expect((await verifyBundleText(JSON.stringify(proofA), { expectedRevision: 1 })).code).toBe(1);

    // Revision 0 is a real revision: a receipt for revision 0 must not verify against revision 1.
    const rev0 = `<!-- controlrod-check-binding: {"standalone":true,"package_id":"PR-42","revision":0,"diff_sha256":"${diffA}"} -->\n${SA}`;
    const rev0R = await verifyBundleText(JSON.stringify(proofA), { receiptText: rev0 });
    expect(rev0R.code).toBe(1);
    expect(rev0R.lines[0]).toContain("not expected revision 0");
    expect(parseVerifyCliArgs(["--revision", "0", "p.json"]).error).toBeUndefined();
    expect(parseVerifyCliArgs(["--revision", "-1", "p.json"]).error).toBeDefined();

    // A recorded head commit that differs still fails.
    const wrongHead = `<!-- controlrod-check-binding: {"standalone":true,"package_id":"PR-42","revision":1,"head_sha":"${headB}","diff_sha256":"${diffA}"} -->\n${SA}`;
    const wrongHeadR = await verifyBundleText(JSON.stringify(proofA), { receiptText: wrongHead });
    expect(wrongHeadR.code).toBe(1);
    expect(wrongHeadR.lines[0]).toContain("does not match head commit");
    expect(okA.lines.join("\n")).toContain(`head ${headA}`);

    // A bundle that records no head commit verifies the rest and says it is not head-bound.
    const headNone = await verifyBundleText(JSON.stringify(proofNoHead), { receiptText: receiptA });
    expect(headNone.code, headNone.lines.join("\n")).toBe(0);
    expect(headNone.lines.join("\n")).toContain("not head-bound");
    expect(headNone.lines.join("\n")).not.toContain(`head ${headA}`);

    // A receipt for another package cannot verify against this bundle's acceptance.
    const otherPkg = `<!-- controlrod-check-binding: {"standalone":true,"package_id":"PR-99","revision":1,"head_sha":"${headA}","diff_sha256":"${diffA}"} -->\n${SA}`;
    const otherPkgR = await verifyBundleText(JSON.stringify(proofA), { receiptText: otherPkg });
    expect(otherPkgR.code).toBe(1);
    expect(otherPkgR.lines[0]).toContain("not this bundle's package");
    const noPkg = `<!-- controlrod-check-binding: {"standalone":true,"revision":1,"diff_sha256":"${diffA}"} -->\n${SA}`;
    expect((await verifyBundleText(JSON.stringify(proofA), { receiptText: noPkg })).code).toBe(1);

    // Unsealed bundle cannot claim acceptance against any receipt.
    const unsealedA = { ...proofA, seal: null, seal_evidence: undefined, head: { seq: segment.length, digest: segment.at(-1)!.digest.value } };
    const badUnsealed = await verifyBundleText(JSON.stringify(unsealedA), { receiptText: receiptA });
    expect(badUnsealed.code).toBe(1);
    expect(badUnsealed.lines[0]).toContain("unsealed");
  });
});

describe("pnpm cr verify --trusted-key", () => {
  it("passes when the seal's key is the trusted key, and says so", async () => {
    const { bundle: sealed, key } = buildKeyed(mkSpecs(true));
    const r = await verifyBundleText(JSON.stringify(sealed), { trustedKeys: [{ digest: key }] });
    expect(r.code, r.lines.join("\n")).toBe(0);
    expect(r.lines.join("\n")).toContain(`That key is the trusted key you gave (SHA-256 ${key}), so the seal was made with it by signer mem_owner.`);
    expect(r.lines.join("\n")).not.toContain("Still to confirm outside this file");
    const bySigner = await verifyBundleText(JSON.stringify(sealed), { trustedKeys: [{ digest: key, signer: "mem_owner" }] });
    expect(bySigner.code).toBe(0);
  });

  it("without it, names the bundle's key and says its owner is still to confirm", async () => {
    const { bundle: sealed, key } = buildKeyed(mkSpecs(true));
    const r = await verifyBundleText(JSON.stringify(sealed));
    expect(r.code).toBe(0);
    expect(r.lines.join("\n")).toContain(`Still to confirm outside this file: that the key belongs to signer mem_owner. Its SHA-256 is ${key}`);
  });

  it("fails clearly when the bundle carries another key, even one that checks", async () => {
    // A forger re-seals the same events with a key of their own: everything inside the file holds.
    const { bundle: forged } = buildKeyed(mkSpecs(true));
    const { key: trusted } = buildKeyed(mkSpecs(true));
    expect((await verifyBundleText(JSON.stringify(forged))).code).toBe(0);
    const r = await verifyBundleText(JSON.stringify(forged), { trustedKeys: [{ digest: trusted }] });
    expect(r.code).toBe(1);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatch(/^FAIL  PR-42: the seal's key \(SHA-256 [0-9a-f]{64}\) is not the trusted key you gave \([0-9a-f]{64}\), so this file was not sealed with that key\.$/);
  });

  it("fails when the key was given for another signer", async () => {
    const { bundle: sealed, key } = buildKeyed(mkSpecs(true));
    const r = await verifyBundleText(JSON.stringify(sealed), { trustedKeys: [{ digest: key, signer: "mem_other" }] });
    expect(r.code).toBe(1);
    expect(r.lines[0]).toContain("you gave it for signer mem_other, and this seal names signer mem_owner");
  });

  it("fails an unsealed bundle, which has no key to check", async () => {
    const r = await verifyBundleText(JSON.stringify(bundle), { trustedKeys: [{ digest: "a".repeat(64) }] });
    expect(r).toEqual({ code: 1, lines: ["FAIL  WP-1: no seal covers these entries, so there is no key to check against the trusted key you gave."] });
  });

  it("still checks a receipt as it was made when a trusted key is given", async () => {
    const { bundle: sealed, key } = buildKeyed(mkSpecs(true));
    const receipt = `<!-- controlrod-pr-receipt:v1 -->\n<!-- controlrod-check-binding: {"standalone":true,"package_id":"PR-42","revision":1,"head_sha":"${headA}","diff_sha256":"${diffA}","outcome":"pass"} -->\n${SA}`;
    const r = await verifyBundleText(JSON.stringify(sealed), { receiptText: receipt, trustedKeys: [{ digest: key }] });
    expect(r.code, r.lines.join("\n")).toBe(0);
    expect(r.lines.join("\n")).toContain("Acceptance link holds");
  });

  it("reads the option, upper or lower case, with or without a signer, and refuses anything else", () => {
    const d = "AB".repeat(32);
    expect(parseVerifyCliArgs(["--trusted-key", d, "p.json"])).toEqual({ files: ["p.json"], opts: { trustedKeys: [{ digest: d.toLowerCase() }] } });
    expect(parseVerifyCliArgs(["--trusted-key", `mem_owner=${d}`, "--trusted-key", "c".repeat(64), "p.json"]).opts.trustedKeys).toEqual([
      { digest: d.toLowerCase(), signer: "mem_owner" },
      { digest: "c".repeat(64) },
    ]);
    for (const bad of [[], ["abc"], ["=" + d], [`a b=${d}`], ["g".repeat(64)]]) {
      expect(parseVerifyCliArgs(["--trusted-key", ...bad]).error).toMatch(/--trusted-key requires/);
    }
  });
});

describe("pnpm cr verify: egress records", () => {
  const conn = (host: string, extra: Json = {}) => ({ host, port: 443, decision: "allowed", bytes_sent: 1, bytes_received: 2, started_at: "2026-11-21T00:00:00.000Z", end: "completed", ...extra });
  const egress = (extra: Json = {}): Json => ({ package: "WP-1", role: "author", coverage: "only-proxy-honouring-programs", lane: "internal", not_itemised: 0,
    connections: [conn("a.example.com"), conn("b.example.com", { decision: "refused", end: "refused" }), conn("c.example.com")], ...extra });
  const withEgress = (data: Json, more: Json[] = []) => {
    const seg = chain([{ type: "package.created", subject: "WP-1" }, { type: "run.queued", subject: "R-1", data: { package: "WP-1" } },
      { type: "run.egress", subject: "R-1", data }, ...more.map((d) => ({ type: "run.egress", subject: "R-1", data: d }))]);
    return { package_id: "WP-1", segment: seg, seal: null, head: { seq: seg.length, digest: seg.at(-1)!.digest.value }, witnessed: false, statement: "Local chain, not witnessed" };
  };
  const run = (b: unknown) => verifyBundleText(JSON.stringify(b));

  it("passes a good record and prints one line with the counts and the coverage wording", async () => {
    const r = await run(withEgress(egress({ not_itemised: 4 })));
    expect(r.code).toBe(0);
    const line = r.lines.find((l) => l.includes('Egress of run "R-1"'))!;
    expect(line).toContain("2 allowed, 1 refused, 4 not itemised; lane internal; covers only programs that honour the proxy settings, so it is not every byte that left the machine.");
  });

  it("names both lanes when they differ, and reads as not recorded, never as zero, when the filter was off", async () => {
    expect((await run(withEgress(egress({ package_lane: "restricted" })))).lines.join("\n")).toContain("lane internal (daemon), package lane restricted;");
    expect((await run(withEgress(egress({ package_lane: "internal" })))).lines.join("\n")).toContain("; lane internal;");
    const off = await run(withEgress(egress({ coverage: "filter-off", connections: [] })));
    expect(off.code).toBe(0);
    expect(off.lines.join("\n")).toContain('Egress of run "R-1": not recorded, because the filter was off and nothing was watched; lane internal. This does not show that nothing left the machine.');
    expect(off.lines.join("\n")).not.toMatch(/0 allowed|0 refused/);
  });

  it("passes a checker run's record and says it is one", async () => {
    const r = await run(withEgress(egress({ role: "pre-check" })));
    expect(r.code).toBe(0);
    expect(r.lines.join("\n")).toContain('Egress of checker run "R-1": 2 allowed, 1 refused; lane internal;');
  });

  it("prints no egress line for a run that never started", async () => {
    const r = await verifyBundleText(JSON.stringify(bundle));
    expect(r.code).toBe(0);
    expect(r.lines.join("\n")).not.toContain("Egress");
  });

  const proofOf = (specs: { type: string; subject: string; data?: Json }[]) => {
    const seg = chain([{ type: "package.created", subject: "WP-1" }, ...specs]);
    return { package_id: "WP-1", segment: seg, seal: null, head: { seq: seg.length, digest: seg.at(-1)!.digest.value }, witnessed: false, statement: "Local chain, not witnessed" };
  };
  const ev = (type: string, subject: string, role: string) => ({ type, subject, data: { package: "WP-1", role, round: 1 } });
  const NOT_NOTHING = "This does not show that nothing left the machine.";

  it("says not recorded for every run that started and has no record, and does not fail the bundle", async () => {
    const r = await run(proofOf([
      ev("run.started", "R-1", "author"), ev("run.failed", "R-1", "author"),
      ev("run.started", "R-2", "pre-check"), ev("run.succeeded", "R-2", "pre-check"),
      ev("run.started", "R-3", "intake"), ev("run.succeeded", "R-3", "intake"),
      ev("run.started", "R-4", "author"),
    ]));
    expect(r.code).toBe(0);
    const lines = r.lines.filter((l) => l.includes("Egress of"));
    expect(lines).toEqual([
      `      Egress of run "R-1": not recorded, and the chain does not say why. ${NOT_NOTHING}`,
      `      Egress of checker run "R-2": not recorded, and the chain does not say why. ${NOT_NOTHING}`,
      `      Egress of run "R-3": not recorded, because only author and checker runs have a record. ${NOT_NOTHING}`,
      `      Egress of run "R-4": not recorded, and this file does not show the run ending. ${NOT_NOTHING}`,
    ]);
  });

  it("does not say not recorded for a run that has a record", async () => {
    const r = await run(proofOf([ev("run.started", "R-1", "author"), { type: "run.egress", subject: "R-1", data: egress() }, ev("run.succeeded", "R-1", "author")]));
    expect(r.code).toBe(0);
    expect(r.lines.filter((l) => l.includes("Egress of"))).toHaveLength(1);
    expect(r.lines.join("\n")).not.toContain("not recorded");
  });

  it("in a window export, points to a record the window leaves out instead of calling it missing", async () => {
    // chain() gives entry n the second n-1, so this window holds the run's last entry only.
    const seg = chain([{ type: "package.created", subject: "WP-1" }, ev("run.started", "R-1", "author"), { type: "run.egress", subject: "R-1", data: egress() }, ev("run.succeeded", "R-1", "author")]);
    const r = await run({ window: { from: "2026-11-21T00:00:03.000Z", to: "2026-11-21T00:00:04.000Z" }, segment: seg, seal: null, head: { seq: 4, digest: seg[3]!.digest.value }, witnessed: false, statement: "Local chain, not witnessed" });
    expect(r.code).toBe(0);
    expect(r.lines.filter((l) => l.includes("Egress of"))).toEqual(['      Egress of run "R-1": its record is entry 3, outside this window.']);
  });

  it("prints a run id and a role from the file safely when the run has no record", async () => {
    const id = "R-1\n\u001b[2JOK  fake";
    const r = await run(proofOf([ev("run.started", id, "x\nOK  fake"), ev("run.failed", id, "author")]));
    expect(r.code).toBe(0);
    expect(r.lines.filter((l) => l.includes("Egress of"))).toHaveLength(1);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the point is that none gets through
    for (const l of r.lines) expect(l).not.toMatch(/[\x00-\x1f\x7f-\uffff]/);
  });

  it("fails a record edited after it was chained", async () => {
    const b = withEgress(egress());
    (b.segment[2]!.data as Json).connections[0].host = "evil.example.com";
    const r = await run(b);
    expect(r.code).toBe(1);
    expect(r.lines[0]).toContain("FAIL");
  });

  it("fails a record outside the contract, naming the run and the field", async () => {
    const extra = await run(withEgress(egress({ body: "secret" })));
    expect(extra.code).toBe(1);
    expect(extra.lines[0]).toContain('egress record of run "R-1"');
    expect(extra.lines[0]).toContain('field "body"');
    const inConn = await run(withEgress(egress({ connections: [conn("a.example.com", { path: "/v1/secret?token=1" })] })));
    expect(inConn.code).toBe(1);
    expect(inConn.lines[0]).toContain('connection 1 carries a field "path"');
    for (const bad of [egress({ coverage: "everything" }), egress({ lane: "secret" }), egress({ not_itemised: -1 }), egress({ connections: "none" }),
      egress({ connections: [conn("Has Space")] }), egress({ connections: [conn("a.example.com", { port: 70000 })] }), egress({ connections: [conn("a.example.com", { end: "vanished" })] }),
      egress({ role: "checker" }), { ...egress(), connections: undefined }]) {
      expect((await run(withEgress(bad))).code, JSON.stringify(bad)).toBe(1);
    }
  });

  it("fails a second record for the same run", async () => {
    const r = await run(withEgress(egress(), [egress()]));
    expect(r.code).toBe(1);
    expect(r.lines[0]).toContain("more than one egress record");
  });

  it("knows every field the generated schema defines, so the two cannot drift", () => {
    const dir = new URL("../../../spec/generated/json-schema/", import.meta.url);
    const load = (n: string): any => JSON.parse(readFileSync(new URL(n, dir), "utf8"));
    const event = load("RunEgressEvent.json");
    expect(Object.keys(event.properties).sort()).toEqual([...EGRESS_FIELDS].sort());
    expect([...event.required].sort()).toEqual([...EGRESS_REQUIRED].sort());
    expect(Object.keys(load("EgressConnection.json").properties).sort()).toEqual([...CONNECTION_FIELDS].sort());
    expect(load("EgressConnection.json").required.sort()).toEqual([...CONNECTION_FIELDS].sort());
    // Values too: the enums the hand check lists.
    const names = (p: any) => p.anyOf.map((x: any) => x.const).sort();
    expect(names(event.properties.role)).toEqual(["author", "pre-check"]);
    expect(names(event.properties.coverage)).toEqual(["filter-off", "only-proxy-honouring-programs"]);
    expect(names(load("EgressConnection.json").properties.end)).toEqual(["completed", "error", "filter_stopped", "idle_timeout", "refused", "upstream_failed"]);
    expect(names(load("EgressConnection.json").properties.decision)).toEqual(["allowed", "refused"]);
    expect([...load("DataLane.json").enum].sort()).toEqual(["client-confidential", "internal", "proprietary", "public", "restricted"]);
  });

  it("prints nothing a bundle supplies raw: a forged line, an escape sequence or a newline stays inside one quoted, plain-ASCII message", async () => {
    const forged = await run(withEgress(egress({ "body\nOK  fake": "x" })));
    expect(forged.code).toBe(1);
    expect(forged.lines).toHaveLength(1);
    expect(forged.lines[0]).toContain("FAIL");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the point is that none gets through
    expect(forged.lines.join("")).not.toMatch(/[\x00-\x1f\x7f-\uffff]/);
    const id = "R-1\n\u001b[2JOK  fake";
    const seg = chain([{ type: "package.created", subject: "WP-1" }, { type: "run.queued", subject: id, data: { package: "WP-1" } }, { type: "run.egress", subject: id, data: egress() }]);
    const b = { package_id: "WP-1", segment: seg, seal: null, head: { seq: 3, digest: seg[2]!.digest.value }, witnessed: false, statement: "Local chain, not witnessed" };
    const ok = await run(b);
    expect(ok.code).toBe(0);
    for (const l of ok.lines) expect(l).not.toMatch(/[\x00-\x1f\x7f-\uffff]/);
    expect(ok.lines.filter((l) => l.includes("Egress of run"))).toHaveLength(1);
    expect(ok.lines).toHaveLength(4);
    const bad = await run({ ...b, segment: chain([{ type: "package.created", subject: "WP-1" }, { type: "run.queued", subject: id, data: { package: "WP-1" } }, { type: "run.egress", subject: id, data: egress({ coverage: "x" }) }]) });
    expect(bad.code).toBe(1);
    expect(bad.lines).toHaveLength(1);
    expect(bad.lines[0]).not.toMatch(/[\x00-\x1f\x7f-\uffff]/);
  });

  it("applies the API's cross-checks: refused if and only if the end is refused, and filter-off lists nothing", async () => {
    expect((await run(withEgress(egress({ connections: [conn("a.example.com", { decision: "refused" })] })))).code).toBe(1);
    expect((await run(withEgress(egress({ connections: [conn("a.example.com", { end: "refused" })] })))).code).toBe(1);
    expect((await run(withEgress(egress({ coverage: "filter-off", connections: [conn("a.example.com")] })))).code).toBe(1);
    expect((await run(withEgress(egress({ coverage: "filter-off", connections: [], not_itemised: 1 })))).code).toBe(1);
  });

  it("fails an egress entry with no run named", async () => {
    for (const subject of ["", undefined, 7]) {
      const seg = chain([{ type: "package.created", subject: "WP-1" }, { type: "run.egress", subject: "x", data: egress() }]);
      (seg[1] as any).subject = subject;
      const r = await run({ package_id: "WP-1", segment: seg, seal: null, head: { seq: 2, digest: seg[1]!.digest.value }, witnessed: false, statement: "Local chain, not witnessed" });
      expect(r.code).toBe(1);
    }
  });

  it("agrees with the generated schema, checked by ajv, on accepting or refusing every record in a table", () => {
    const check = loadValidator().getSchema("RunEgressEvent.json")!;
    const cx = (e: Json) => egress({ connections: [conn("a.example.com", e)] });
    const table: [string, Json][] = [
      ["good", egress()], ["filter-off empty", egress({ coverage: "filter-off", connections: [] })],
      ["host at 253", cx({ host: "a".repeat(253) })], ["host at 254", cx({ host: "a".repeat(254) })], ["host empty", cx({ host: "" })],
      ["host uppercase", cx({ host: "A.example.com" })], ["host with space", cx({ host: "a b" })], ["host truncated mark", cx({ host: "a.example...[truncated]" })],
      ["ipv6", cx({ host: "fe80::1%25eth0" })], ["host with slash", cx({ host: "a/b" })],
      ["port 0", cx({ port: 0 })], ["port 65535", cx({ port: 65535 })], ["port 65536", cx({ port: 65536 })], ["port -1", cx({ port: -1 })], ["port 1.5", cx({ port: 1.5 })],
      ["bytes at max", cx({ bytes_sent: Number.MAX_SAFE_INTEGER })], ["bytes over max", cx({ bytes_received: Number.MAX_SAFE_INTEGER + 2 })], ["bytes negative", cx({ bytes_sent: -1 })],
      ["1000 connections", egress({ connections: Array.from({ length: 1000 }, () => conn("a.example.com")) })],
      ["1001 connections", egress({ connections: Array.from({ length: 1001 }, () => conn("a.example.com")) })],
      ["role pre-check", egress({ role: "pre-check" })], ["role checker", egress({ role: "checker" })], ["role intake", egress({ role: "intake" })], ["no role", egress({ role: undefined })], ["no package", egress({ package: undefined })],
      ["package_lane ok", egress({ package_lane: "restricted" })], ["package_lane bad", egress({ package_lane: "secret" })],
      ["not_itemised at max", egress({ not_itemised: Number.MAX_SAFE_INTEGER })], ["not_itemised over", egress({ not_itemised: Number.MAX_SAFE_INTEGER + 2 })],
      ["started ok", cx({ started_at: "2026-11-21T00:00:00Z" })], ["started offset", cx({ started_at: "2026-11-21T00:00:00.123+05:30" })],
      ["started date only", cx({ started_at: "2026-11-21" })], ["started free text", cx({ started_at: "yesterday" })], ["started month 13", cx({ started_at: "2026-13-01T00:00:00Z" })],
      ["started feb 30", cx({ started_at: "2026-02-30T00:00:00Z" })], ["started hour 24", cx({ started_at: "2026-11-21T24:00:00Z" })], ["started no zone", cx({ started_at: "2026-11-21T00:00:00" })],
      ["started number", cx({ started_at: 5 })], ["extra field", egress({ body: "x" })], ["extra connection field", cx({ path: "/x" })],
    ];
    for (const [name, rec] of table) {
      const schemaAccepts = check(rec) as boolean;
      // The cross-checks the contract cannot say are the verifier's own and are tested above; the table avoids them.
      expect(egressShapeProblem(rec) === null, name).toBe(schemaAccepts);
    }
  });
});
