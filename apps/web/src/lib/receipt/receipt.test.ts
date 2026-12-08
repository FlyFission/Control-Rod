import { describe, expect, it } from "vitest";
import type { Decision, PackageProof, PackageView } from "../../api/types.js";
import { view } from "../../test/fixtures.js";
import { REMOVABLE_FIELDS, REMOVABLE_FIELD_IDS } from "./fields.js";
import { ReceiptRefused, buildReceiptModel } from "./model.js";
import { renderReceiptHtml } from "./render.js";

const D = (c: string) => ({ algorithm: "sha256" as const, value: c.repeat(64) });

const decision = (over: Partial<Decision> = {}): Decision => ({
  schema_version: "0.1.0",
  id: "DEC-0003",
  package_id: "WP-0001",
  package_revision: 2,
  kind: "accept",
  actor: { kind: "human", id: "mem_ada" },
  subject_digest: D("c"),
  assertion: { credential_id: "cred", authenticator_data: "ad", client_data_json: "cd", signature: "sig" },
  decided_at: "2026-11-30T14:05:09Z",
  ...over,
});

function accepted(over: Partial<PackageView> = {}): PackageView {
  return view(
    {
      decisions: [
        decision({ id: "DEC-0001", kind: "release", package_revision: 2, decided_at: "2026-11-30T09:00:00Z" }),
        decision(),
      ],
      subject_digest: D("a"),
      outputs: [
        { path: "scope-of-work.pdf", digest: D("e") },
        { path: "notes.md", digest: D("d") },
      ],
      runs: [
        {
          schema_version: "0.1.0",
          id: "RUN-0007",
          package_id: "WP-0001",
          package_revision: 2,
          role: "author",
          agent_baseline: "site-author",
          runtime: { kind: "subscription", provider: "anthropic", model: "claude-sonnet" },
          round: 1,
          status: "succeeded",
          queued_at: "2026-11-30T09:10:00Z",
          attestation_verified: true,
          trace: { sandbox: "native-cli:sbx-1@v3", reported_model: "claude-sonnet-4" },
        } as never,
      ],
      pre_check: {
        schema_version: "0.1.0",
        package_id: "WP-0001",
        package_revision: 2,
        output: { path: "scope-of-work.pdf", digest: D("e") },
        method: "agent-pre-check",
        verifier: "site-checker",
        evidence: [],
        findings: [{ id: "F1", severity: "minor", text: "Hold point 4 has no owner.", resolution: "Owner added." }],
        outcome: "pass",
        independence: {
          runtime: "independent",
          author_runtime: { kind: "subscription", provider: "anthropic", model: "claude-sonnet" },
          checker_runtime: { kind: "subscription", provider: "openai", model: "gpt-5" },
        },
        attestation_verified: true,
      },
      ...over,
    },
    { status: "accepted", revision: 2 },
  );
}

const ALL = REMOVABLE_FIELD_IDS;
const proof = { ok: true } as unknown as PackageProof;

describe("receipt model", () => {
  it("renders a full sample receipt", async () => {
    const html = renderReceiptHtml(buildReceiptModel({ view: accepted(), proof }), ALL);
    await expect(html).toMatchFileSnapshot("./__snapshots__/full-receipt.html");
  });

  it("is deterministic and ignores input key order", () => {
    const v = accepted();
    const a = renderReceiptHtml(buildReceiptModel({ view: v, proof }), ALL);
    expect(renderReceiptHtml(buildReceiptModel({ view: v, proof }), ALL)).toBe(a);
    const reorder = (x: unknown): unknown =>
      Array.isArray(x)
        ? x.map(reorder)
        : x && typeof x === "object"
          ? Object.fromEntries(Object.entries(x).reverse().map(([k, val]) => [k, reorder(val)]))
          : x;
    const b = renderReceiptHtml(buildReceiptModel({ view: reorder(v) as PackageView, proof }), [...ALL].reverse());
    expect(b).toBe(a);
  });

  it("shows egress and outside authoring honestly as not recorded yet", () => {
    const html = renderReceiptHtml(buildReceiptModel({ view: accepted() }), ALL);
    expect(html).toContain("Not recorded yet. Control Rod does not produce this summary yet.");
    expect(html).toContain("Authored outside Control Rod");
  });

  it("says it can be verified offline only when the proof is available", () => {
    const with_ = renderReceiptHtml(buildReceiptModel({ view: accepted(), proof }), []);
    const without = renderReceiptHtml(buildReceiptModel({ view: accepted() }), []);
    expect(with_).toContain("pnpm cr verify");
    expect(with_).toContain("docs/auditing.md");
    expect(without).not.toContain("pnpm cr verify");
    expect(without).toContain("cannot be verified offline from this page");
  });

  it("states its limits in the boundary wording", () => {
    const html = renderReceiptHtml(buildReceiptModel({ view: accepted() }), []);
    expect(html).toContain("not a quality assurance record by itself");
    expect(html).toContain("not issued for construction");
  });

  it("says a policy-signed acceptance did not use a passkey of its own", () => {
    const v = accepted({
      decisions: [
        decision({
          signing_policy: { id: "pol-1", version: 2, preset: "balanced", steps: {} as never, signed_by: "mem_owner", signed_at: "2026-11-01T00:00:00Z", subject_digest: "x" },
        }),
      ],
    });
    expect(renderReceiptHtml(buildReceiptModel({ view: v }), [])).toContain("did not use a passkey of its own");
  });
});

describe("refusal", () => {
  const refused = (v: PackageView) => () => buildReceiptModel({ view: v });

  it("refuses work that is released but undecided", () => {
    const v = view({ decisions: [decision({ kind: "release" })] }, { status: "released", revision: 2 });
    expect(refused(v)).toThrow(ReceiptRefused);
    expect(refused(v)).toThrow(/released, not accepted/);
  });

  it("refuses work that was sent back", () => {
    const v = view({ decisions: [decision({ kind: "return", reason: "Redo section 2" })] }, { status: "in-work", revision: 2 });
    expect(refused(v)).toThrow(ReceiptRefused);
  });

  it("refuses when the status says accepted but a later decision returned it", () => {
    const v = accepted({
      decisions: [decision(), decision({ id: "DEC-0004", kind: "return", decided_at: "2026-12-01T08:00:00Z" })],
    });
    expect(refused(v)).toThrow(/latest decision.*"return"/);
  });

  it("breaks equal decision times by decision id, whatever order they arrive in", () => {
    const accept = decision({ id: "DEC-0004", decided_at: "2026-12-01T08:00:00Z" });
    const back = decision({ id: "DEC-0005", kind: "return", decided_at: "2026-12-01T08:00:00Z" });
    expect(refused(accepted({ decisions: [accept, back] }))).toThrow(/latest decision.*"return"/);
    expect(refused(accepted({ decisions: [back, accept] }))).toThrow(/latest decision.*"return"/);
    const later = decision({ id: "DEC-0006", decided_at: "2026-12-01T08:00:00Z" });
    expect(() => buildReceiptModel({ view: accepted({ decisions: [later, back] }) })).not.toThrow();
  });

  it("breaks unparseable decision times by decision id too, and ranks them before real times", () => {
    const a = decision({ id: "DEC-0004", kind: "return", decided_at: "not a time" });
    const b = decision({ id: "DEC-0005", decided_at: "also not a time" });
    expect(buildReceiptModel({ view: accepted({ decisions: [b, a] }) }).acceptance.kind).toBe("accept");
    expect(buildReceiptModel({ view: accepted({ decisions: [a, b] }) }).acceptance.kind).toBe("accept");
    const real = decision({ id: "DEC-0001", kind: "return", decided_at: "2026-11-01T00:00:00Z" });
    expect(refused(accepted({ decisions: [b, real] }))).toThrow(/latest decision.*"return"/);
  });

  it("ignores decisions from other revisions", () => {
    const v = accepted({ decisions: [decision({ package_revision: 1 })] });
    expect(refused(v)).toThrow(/No decision is recorded for revision 2/);
  });

  it("refuses an acceptance that was not made by a person", () => {
    const v = accepted({ decisions: [decision({ actor: { kind: "agent", id: "agent-1" } })] });
    expect(refused(v)).toThrow(/not made by a person/);
  });

  it("carries the plain reason on the error", () => {
    try {
      buildReceiptModel({ view: view({}, { status: "draft" }) });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ReceiptRefused);
      expect((err as ReceiptRefused).reason).toContain("draft");
    }
  });
});

describe("removable fields", () => {
  const model = () => buildReceiptModel({ view: accepted(), proof });
  const ids = (html: string) => [...html.matchAll(/<section id="([a-z]+)">/g)].map((m) => m[1]);

  it("lists every content block except the always-present ones", () => {
    expect(REMOVABLE_FIELDS.every((f) => f.label.length > 0)).toBe(true);
    expect(ids(renderReceiptHtml(model(), ALL))).toEqual([
      "request", "criteria", "acceptance", "author", "checker", "findings", "attestation", "egress", "limits", "digests",
    ]);
    expect(REMOVABLE_FIELD_IDS).not.toContain("acceptance");
    expect(REMOVABLE_FIELD_IDS).not.toContain("limits");
  });

  it("removing one field removes its block and nothing else", () => {
    for (const id of ALL) {
      const rest = ALL.filter((x) => x !== id);
      expect(ids(renderReceiptHtml(model(), rest))).toEqual(ids(renderReceiptHtml(model(), ALL)).filter((x) => x !== id));
    }
  });

  it("keeps the title, acceptance statement and limits when every field is removed", () => {
    const html = renderReceiptHtml(model(), []);
    expect(ids(html)).toEqual(["acceptance", "limits"]);
    expect(html).toContain("<h1>Pump replacement scope of work, P-101</h1>");
    expect(html).not.toContain("<code>");
  });
});

describe("safe output", () => {
  const hostile = `<script>alert("x")</script> & 'q' "d"`;
  const html = renderReceiptHtml(
    buildReceiptModel({ view: { ...accepted(), package: { ...accepted().package, objective: hostile, title: hostile } } }),
    ALL,
  );

  it("escapes hostile strings", () => {
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39; &quot;d&quot;");
  });

  it("has no scripts, images, links or outside URLs", () => {
    const clean = renderReceiptHtml(buildReceiptModel({ view: accepted(), proof }), ALL);
    for (const h of [clean, html]) {
      expect(h).not.toMatch(/https?:\/\//);
      expect(h).not.toMatch(/<script/i);
      expect(h).not.toMatch(/<img/i);
      expect(h).not.toMatch(/<link/i);
    }
  });
});
