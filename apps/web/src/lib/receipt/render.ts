// Renders the receipt as one self-contained static HTML document: inline CSS, no scripts, no images,
// no web fonts, no outside URLs. Same model and same included fields give the same bytes.
import { REMOVABLE_FIELDS, REMOVABLE_FIELD_IDS } from "./fields.js";
import type { ReceiptModel, ReceiptRuntime } from "./model.js";

const NOT_RECORDED = "Not recorded";

const CSS = `
body { font-family: system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; color: #000; background: #fff; line-height: 1.45; max-width: 46rem; margin: 2rem auto; padding: 0 1.25rem; font-size: 11pt; }
h1 { font-size: 1.6rem; margin: 0 0 0.25rem; }
h2 { font-size: 1.1rem; margin: 1.5rem 0 0.4rem; border-bottom: 1px solid #000; padding-bottom: 0.15rem; }
p, ul, ol, dl { margin: 0.35rem 0; }
dt { font-weight: 600; }
dd { margin: 0 0 0.35rem 0; }
code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.9em; word-break: break-all; }
.meta { margin: 0; }
section { break-inside: avoid; }
@page { margin: 18mm; }
@media print { body { margin: 0; max-width: none; padding: 0; font-size: 10.5pt; } a { color: #000; } }
`;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const e = escapeHtml;

const HAS_ZONE = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

/**
 * A recorded time as ISO 8601 UTC. A value that does not parse is shown as recorded. A value with a time
 * but no Z or offset is never guessed (new Date would read it as local time): it is shown as recorded and labelled.
 */
function isoUtc(s: string): string {
  const t = new Date(s);
  if (Number.isNaN(t.getTime())) return s;
  if (!/T\d{2}:\d{2}/.test(s) || !HAS_ZONE.test(s)) return `${s} (recorded without a time zone)`;
  return t.toISOString();
}

const runtimeText = (r: ReceiptRuntime): string => `${r.model} via ${r.provider} (${r.kind})`;
const list = (items: readonly string[]): string => `<ul>${items.map((i) => `<li>${e(i)}</li>`).join("")}</ul>`;
const dl = (rows: readonly (readonly [string, string])[]): string =>
  `<dl>${rows.map(([k, v]) => `<dt>${e(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
const block = (id: string, heading: string, body: string): string => `<section id="${id}"><h2>${e(heading)}</h2>${body}</section>`;
const yesNo = (v: boolean | null, yes: string, no: string): string => (v === null ? NOT_RECORDED : v ? yes : no);

export function renderReceiptHtml(model: ReceiptModel, includedFieldIds: readonly string[]): string {
  // Unknown ids are ignored; the always-present blocks do not depend on this list.
  const on = new Set(includedFieldIds.filter((id) => REMOVABLE_FIELD_IDS.includes(id)));
  const a = model.acceptance;
  const parts: string[] = [];

  parts.push(
    `<header><h1>${e(model.title)}</h1><p class="meta">Acceptance receipt. Package ${e(model.packageId)}, revision ${model.revision}, project ${e(model.project)}.</p></header>`,
  );

  // What was asked.
  if (on.has("request")) {
    const rows: [string, string][] = [["Objective", e(model.request.objective)]];
    rows.push(["Deliverables", model.request.deliverables.length > 0 ? list(model.request.deliverables) : NOT_RECORDED]);
    if (model.request.exclusions.length > 0) rows.push(["Not included", list(model.request.exclusions)]);
    parts.push(block("request", "What was asked", dl(rows)));
  }
  if (on.has("criteria")) {
    parts.push(
      block(
        "criteria",
        "Acceptance criteria",
        model.criteria.length > 0 ? `<ol>${model.criteria.map((c) => `<li>${e(c)}</li>`).join("")}</ol>` : `<p>${NOT_RECORDED}</p>`,
      ),
    );
  }

  // What was accepted, by whom and when. Always present.
  const accepted = a.kind === "accept-with-findings" ? "Accepted with findings" : "Accepted";
  const acceptRows: [string, string][] = [
    ["Decision", `${accepted}, revision ${model.revision}`],
    ["Recorded as accepted by", e(a.signerId)],
    ["Time", e(isoUtc(a.decidedAt))],
  ];
  if (a.underPolicy) {
    acceptRows.push([
      "How it was signed",
      e(
        `Under the owner's signing policy ${a.underPolicy.id} version ${a.underPolicy.version}, signed by ${a.underPolicy.signedBy} at ${isoUtc(a.underPolicy.signedAt)}. The decision did not use a passkey of its own.`,
      ),
    ]);
  }
  if (a.reason !== null) acceptRows.push(["Reason given", e(a.reason)]);
  parts.push(block("acceptance", "What was accepted", dl(acceptRows)));

  // Who or what did the work.
  if (on.has("author")) {
    const r = model.author.run;
    const rows: [string, string][] = [
      ["Control Rod run", r ? `${e(runtimeText(r.runtime))}, round ${r.round}, run ${e(r.runId)}` : NOT_RECORDED],
    ];
    if (r?.reportedModel) rows.push(["Model the runtime reported", e(r.reportedModel)]);
    rows.push(["Sandbox", r?.sandbox ? e(r.sandbox) : NOT_RECORDED]);
    rows.push([
      "Authored outside Control Rod",
      model.author.authoredOutside ? e(model.author.authoredOutside.description) : "Not recorded yet",
    ]);
    parts.push(block("author", "Who or what did the work", dl(rows)));
  }

  // Who or what checked it, and what it found.
  if (on.has("checker")) {
    const c = model.checker;
    const body = c
      ? dl([
          ["Result", e(c.outcome)],
          ["Method", e(c.method)],
          ["Checker", e(c.verifier)],
          ["Checker runtime", c.runtime ? e(runtimeText(c.runtime)) : NOT_RECORDED],
          [
            "Independence from the author",
            c.independence === null ? NOT_RECORDED : e(c.independence === "independent" ? "Different runtime" : "Same runtime") + (c.ownerOverride ? e(", with an owner override") : ""),
          ],
        ])
      : `<p>${NOT_RECORDED}</p>`;
    parts.push(block("checker", "Who or what checked it", body));
  }
  if (on.has("findings")) {
    const body =
      model.checker === null
        ? `<p>${NOT_RECORDED}</p>`
        : model.findings.length === 0
          ? "<p>No findings recorded.</p>"
          : `<ul>${model.findings
              .map((f) => `<li>${e(f.severity)}: ${e(f.text)}${f.resolution !== null ? ` Resolution: ${e(f.resolution)}` : ""}</li>`)
              .join("")}</ul>`;
    parts.push(block("findings", "What the check found", body));
  }

  if (on.has("attestation")) {
    const t = model.attestation;
    const rows: [string, string][] = [
      ["Author run", e(yesNo(t.authorRun, "Attestation verified", "Attestation not verified"))],
    ];
    if (t.authorReason !== null) rows.push(["Reason", e(t.authorReason)]);
    rows.push(["Checker", e(yesNo(t.checker, "Attestation verified", "Attestation not verified"))]);
    parts.push(block("attestation", "Attestation status", dl(rows)));
  }

  if (on.has("egress")) {
    parts.push(
      block(
        "egress",
        "What left the machine",
        (model.egress?.lines ?? ["Not recorded on this receipt. It was made without reading the runs' egress records."]).map((l) => `<p>${e(l)}</p>`).join(""),
      ),
    );
  }

  // Limits: always present.
  const left = REMOVABLE_FIELDS.filter((f) => !on.has(f.id)).map((f) => f.label);
  const trimmed = left.length > 0 ? `<p>${e(`The owner left these parts of the record off this receipt: ${left.join("; ")}.`)}</p>` : "";
  parts.push(block("limits", "Limits of this receipt", `${list(model.limits)}${trimmed}<p>${e(model.verification.note)}</p>`));

  // Digests last.
  if (on.has("digests")) {
    const d = model.digests;
    const label = "Digest of the package revision, its output and its check record";
    const rows: [string, string][] =
      d.subject === d.decisionSubject
        ? [[label, `<code>${e(d.subject)}</code>`]]
        : [
            [`${label}, as the package stands now`, `<code>${e(d.subject)}</code>`],
            [`${label}, as the signer signed it`, `<code>${e(d.decisionSubject)}</code>`],
            ["Note", e("These two digests differ. The signer's digest is the one the decision is bound to.")],
          ];
    if (d.preCheckOutput !== null) rows.push(["Checked output", `<code>${e(d.preCheckOutput)}</code>`]);
    for (const o of d.outputs) rows.push([`Output ${o.path}`, `<code>${e(o.digest)}</code>`]);
    parts.push(block("digests", "Digests", dl(rows)));
  }

  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>${e(`Acceptance receipt: ${model.title}`)}</title>\n<style>${CSS}</style>\n</head>\n<body>\n${parts.join("\n")}\n</body>\n</html>\n`;
}
