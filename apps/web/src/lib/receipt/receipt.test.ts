import { describe, expect, it } from "vitest";
import type { Decision, PackageProof, PackageView, RunEgressEvent } from "../../api/types.js";
import { view } from "../../test/fixtures.js";
import type { EgressRead } from "../egress.js";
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
const conn = (host: string, decision: "allowed" | "refused") => ({
  host, port: 443, decision, bytes_sent: 10, bytes_received: 20, started_at: "2026-11-30T09:11:00Z", end: decision === "refused" ? "refused" : "completed",
});
const egress = new Map<string, EgressRead>([
  ["RUN-0007", { package: "WP-0001", role: "author", coverage: "only-proxy-honouring-programs", lane: "internal", package_lane: "internal", not_itemised: 0,
    connections: [conn("api.anthropic.com", "allowed"), conn("telemetry.example.com", "refused")] } as RunEgressEvent],
]);
const proof = { ok: true } as unknown as PackageProof;

describe("receipt model", () => {
  it("renders a full sample receipt", async () => {
    const html = renderReceiptHtml(buildReceiptModel({ view: accepted(), proof, egress }), ALL);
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

  const left = (html: string) => /<section id="egress">(.*?)<\/section>/s.exec(html)![1]!;

  it("says what left the machine from the runs' records, with the limits of the record and of the receipt", () => {
    const block = left(renderReceiptHtml(buildReceiptModel({ view: accepted(), egress }), ALL));
    expect(block).toContain("Data lane internal, 1 run recorded. Connected to: api.anthropic.com (1 connection). Refused: 1 connection. Refused hosts: telemetry.example.com (1 connection).");
    expect(block).toContain("It is not everything that left the machine.");
    expect(block).toContain("This covers the runs on revision 2 only.");
  });

  it("says not recorded, never nothing, when the filter was off or no record was read", () => {
    const off = new Map<string, EgressRead>([["RUN-0007", { ...(egress.get("RUN-0007") as RunEgressEvent), coverage: "filter-off", connections: [] }]]);
    for (const input of [{ view: accepted(), egress: off }, { view: accepted(), egress: new Map() }]) {
      const block = left(renderReceiptHtml(buildReceiptModel(input), ALL));
      expect(block).toContain("Not recorded for 1 of 1 run");
      expect(block).toContain("This does not mean nothing left the machine.");
      expect(block).not.toContain("no host");
    }
    expect(left(renderReceiptHtml(buildReceiptModel({ view: accepted() }), ALL))).toContain("Not recorded on this receipt. It was made without reading the runs&#39; egress records.");
  });

  it("shows outside authoring honestly as not recorded yet", () => {
    const html = renderReceiptHtml(buildReceiptModel({ view: accepted() }), ALL);
    expect(html).toContain("Authored outside Control Rod");
  });

  it("says it can be verified offline only when the proof is available", () => {
    const with_ = renderReceiptHtml(buildReceiptModel({ view: accepted(), proof }), []);
    const without = renderReceiptHtml(buildReceiptModel({ view: accepted() }), []);
    expect(with_).toContain("controlrod verify");
    expect(with_).not.toContain("docs/auditing.md");
    expect(with_).toContain("The owner can show you how");
    expect(without).not.toContain("`");
    expect(without).toContain(
      "This receipt was made without the package&#39;s inclusion proof, so it cannot be checked on its own. Ask the owner for this package&#39;s proof bundle; controlrod verify checks it offline.",
    );
  });

  it("states its limits in the boundary wording", () => {
    const html = renderReceiptHtml(buildReceiptModel({ view: accepted() }), []);
    expect(html).toContain("not a quality assurance record by itself");
    expect(html).toContain("not issued for construction");
  });

  it("spells out issued for construction", () => {
    const html = renderReceiptHtml(buildReceiptModel({ view: accepted() }), []);
    expect(html).toContain("A licensed person issues it for construction through the customer&#39;s document control.");
    expect(html).not.toMatch(/\bIFC\b/);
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

describe("same bytes on every machine", () => {
  const paths = ["zeta.md", "ärende.md", "B.md", "a.md", "Z.md", "é.md"];
  const outs = paths.map((p) => ({ path: p, digest: D("f") }));

  it("orders output paths by code unit, not by locale", () => {
    const model = buildReceiptModel({ view: accepted({ outputs: outs }) });
    expect(model.digests.outputs.map((o) => o.path)).toEqual(["B.md", "Z.md", "a.md", "zeta.md", "ärende.md", "é.md"]);
  });

  it("orders author runs by code unit when picking the latest", () => {
    const run = (id: string, queued_at: string) => ({ ...accepted().runs[0]!, id, queued_at });
    const v = accepted({ runs: [run("RUN-b", "2026-11-30T09:10:00Z"), run("RUN-B", "2026-11-30T09:10:00Z"), run("RUN-a", "2026-11-30T09:10:00Z")] });
    expect(buildReceiptModel({ view: v }).author.run?.runId).toBe("RUN-b");
  });

  it("does not use locale APIs anywhere in the receipt code", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["model.ts", "render.ts", "fields.ts", "../../features/board/AcceptanceReceipt.tsx"]) {
      const src = readFileSync(new URL(f, import.meta.url), "utf8");
      expect(src, f).not.toMatch(/localeCompare|toLocale|Intl\./);
    }
  });

  it("does not read a time without a zone as local time", () => {
    const html = (t: string) => renderReceiptHtml(buildReceiptModel({ view: accepted({ decisions: [decision({ decided_at: t })] }) }), []);
    expect(html("2026-11-30T14:05:09")).toContain("2026-11-30T14:05:09 (recorded without a time zone)");
    expect(html("2026-11-30T14:05:09")).not.toContain("2026-11-30T14:05:09.000Z");
    expect(html("2026-11-30T14:05:09+02:00")).toContain("2026-11-30T12:05:09.000Z");
    expect(html("2026-11-30T14:05:09Z")).toContain("2026-11-30T14:05:09.000Z");
  });
});

describe("trimmed receipt says so", () => {
  const model = () => buildReceiptModel({ view: accepted(), proof });
  const LINE = "The owner left these parts of the record off this receipt: Who or what checked it; What the check found.";

  it("names the removed blocks by label, in fields order", () => {
    const html = renderReceiptHtml(model(), ALL.filter((x) => x !== "findings" && x !== "checker"));
    expect(html).toContain(`<p>${LINE}</p>`);
    expect(html.indexOf(LINE)).toBeGreaterThan(html.indexOf('<section id="limits">'));
    expect(html.indexOf(LINE)).toBeLessThan(html.indexOf("To verify offline"));
  });

  it("is absent when nothing is removed", () => {
    expect(renderReceiptHtml(model(), ALL)).not.toContain("left these parts");
  });
});

describe("digest block", () => {
  const html = (v: PackageView) => renderReceiptHtml(buildReceiptModel({ view: v }), ALL);

  it("shows one line when the two digests are equal", () => {
    const out = html(accepted({ subject_digest: D("c") }));
    expect(out).not.toContain("Package revision");
    expect(out).toContain("Digest of the package revision, its output and its check record");
    expect(out.split(D("c").value).length - 1).toBe(1);
    expect(out).not.toContain("differ");
  });

  it("shows both and says so when they differ, without refusing", () => {
    const out = html(accepted({ subject_digest: D("a") }));
    expect(out).toContain(D("a").value);
    expect(out).toContain(D("c").value);
    expect(out).toContain("These two digests differ. The signer&#39;s digest is the one the decision is bound to.");
  });
});

describe("agent-written fields are escaped", () => {
  const hostile = `<script>alert("x")</script> & 'q' "d"`;
  const escaped = "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39; &quot;d&quot;";

  it("escapes a hostile output path and hostile finding text", () => {
    const v = accepted({ outputs: [{ path: `<script>x</script>/a"&.md`, digest: D("e") }] });
    const pc = { ...v.pre_check!, findings: [{ id: "F1", severity: "minor" as const, text: hostile, resolution: hostile }] };
    const html = renderReceiptHtml(buildReceiptModel({ view: { ...v, pre_check: pc } }), ALL);
    expect(html).not.toContain("<script");
    expect(html).toContain("Output &lt;script&gt;x&lt;/script&gt;/a&quot;&amp;.md");
    expect(html).toContain(`minor: ${escaped} Resolution: ${escaped}`);
  });
});

describe("the check must belong to the accepted revision", () => {
  it("omits the checker block, findings and attestation when the pre-check is for another revision", () => {
    const v = accepted();
    const stale = { ...v.pre_check!, package_revision: 1 };
    const model = buildReceiptModel({ view: { ...v, pre_check: stale } });
    expect(model.checker).toBeNull();
    expect(model.findings).toEqual([]);
    expect(model.attestation.checker).toBeNull();
    expect(model.digests.preCheckOutput).toBeNull();
    expect(model.limits.some((l) => l.includes("No check on revision 2 was found"))).toBe(true);
    const out = renderReceiptHtml(model, ALL);
    expect(out).not.toContain("Hold point 4 has no owner.");
    expect(out).not.toContain("site-checker");
  });

  it("keeps the checker block and adds no limit when the pre-check matches", () => {
    const model = buildReceiptModel({ view: accepted() });
    expect(model.checker).not.toBeNull();
    expect(model.limits.some((l) => l.includes("No check on revision"))).toBe(false);
  });
});

describe("acceptance wording", () => {
  it("says the acceptance was recorded, not signed, since no signature is checked here", () => {
    const out = renderReceiptHtml(buildReceiptModel({ view: accepted() }), ALL);
    expect(out).toContain("<dt>Recorded as accepted by</dt>");
    expect(out).not.toContain("Signed by");
  });
});
