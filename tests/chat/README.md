# Chat evidence development checks

These synthetic examples exercise retrieval, exact citation joins and local document extraction. No live provider, customer data or external index is involved. They are development examples used during implementation. They do not measure held-out answer quality, enforce production authorization or qualify a release.

Run from the repository root after installing the locked workspace dependencies.

```sh
pnpm -C services/api exec vitest run test/chat-evidence.test.ts
node tests/chat/retrieval.mjs
python tests/chat/documents.py
```

The first command covers a changed frequency with a valid quotation, incomplete observations, historical results, wrong spans and digests, same-line copies, adjacent exceptions, denied reads, revision changes, unsupported quantities and an optional read-only text export. The second command uses Node's built-in TypeScript stripping and the repository's PostgreSQL 17 package on Linux. Pass `--text-only` to omit the database. The third command is a separate optional lab check with the local tools listed below. It creates temporary synthetic PDFs and removes them at exit. No new shipping dependency or document upload route is required.

## Retrieval

Each row of `fixtures/retrieval.json` supplies a question, expected passage and an optional case-sensitive identifier. The lookup receives only the question and the permitted corpus. For PostgreSQL a separate member owns an extra row containing every question. The query scopes the relation before ranking it. The in-memory function receives the selected rows directly, so testing actual multi-tenant authorization still requires the API integration suite.

Observed on Debian 13 x86-64, Node 24.24.0 and PostgreSQL 17.10. The corpus SHA-256 was `4e9fee93ec1c69f119d0e1aef758630fc1acc36437dfcd583ff16267b9ca6a49`.

| Development lookup | Correct first | Correct within five | Exact first | Denied IDs | First / repeat batch, ms |
|---|---:|---:|---:|---:|---:|
| Attached text | 20/20 | 20/20 | 10/10 | 0 | 30.550 / 23.072 |
| Exact tokens and PostgreSQL text search | 19/20 | 20/20 | 10/10 | 0 | 376.979 / 645.169 |

PostgreSQL ranked the archived build above browser pairing on question 18. Both runs showed that error. The initial boolean exact-match SQL also confused the two Ubuntu versions. Counting matching tokens fixed that development case. The test checks for denied IDs and exact-ID misses. A correct passage may still be insufficient to answer the question.

PostgreSQL ran in disposable single-user mode because the environment refused socket creation. Its timings include backend startup on both passes. Node peak memory reached 67,028 KiB across this run and excludes the PostgreSQL child. These measurements do not support a latency or memory comparison between engines. QMD was unavailable. No index selection or production performance claim follows from this small corpus.

## Document fidelity

ReportLab 4.4.10 generates two pages and Poppler pdftoppm 26.05.0 renders the same pages at 200 dpi for an image-only copy. A row counts only when the label, duration and unit appear on one line on the correct page. The second row also requires a marker for a page-specific exception. Any missed check calls for abstention.

| Tool and input | Headers | Rows with units | Exception text | Result |
|---|---:|---:|---:|---|
| pypdf 6.21.4, text | 0/2 | 0/2 | 1/1 | Abstain |
| pdftotext 25.03.0 with layout, text | 2/2 | 2/2 | 1/1 | Intact |
| pypdf, scan | 0/2 | 0/2 | 0/1 | Abstain |
| pdftotext with layout, scan | 0/2 | 0/2 | 0/1 | Abstain |
| Tesseract 5.5.0, scan images | 2/2 | 1/2 | 1/1 | Abstain |

MarkItDown, Docling and PageIndex were absent. No candidate was installed or selected. Offline packaging, licensing, parser isolation, hostile input and additional layouts remain open. The results concern two synthetic pages only.

## Boundaries

The text ranker searches whole lines of at most 2,048 UTF-16 code units and preserves one-based line addresses. It can keep an immediately following explicit exception with its clause. Multi-line interpretation and arbitrary footnote association remain unsupported. An exact quote records provenance alone. Numeric claims remain unconfirmed. Edited claims generally abstain, with a narrow check for frequency substitutions. The library supplies no human review state.

The optional `text-export/v1` reader requires an independent project scope, pinned raw-byte digest and host-supplied read callback. It accepts only explicit text rows, grants no outbound permissions and performs no network or filesystem discovery. Forgetting removes a handle from the in-memory reader. Revoking persisted derivatives, withdrawing already copied text, active session invalidation and wiring this private adapter to production routes remain separate work.

Run `node --test tests/chat/research.test.mjs` for the disconnected public-query consent experiment. Its hardcoded catalog and opaque document IDs cannot retrieve URLs. This exercises expiry, one-use approval, disclosure boundaries, refusal and caps against fixtures only. The application has no public search transport.

## Optional local model qualification

The default report makes **zero** requests. The fixture suite passes a fake HTTP transport to the actual Chat adapter and never contacts a server. No database, build, weights or new package is needed. Run from the repository root with the supported Node version.

```sh
node tests/chat/qualify.mjs
node --test tests/chat/qualify.test.mjs
```

The lab loads the checkout's TypeScript adapter directly with Node's module hooks, so a stale compiled API cannot change the result. Node may print an experimental TypeScript transformation warning. The lab checks the exact serialized metadata and chat requests before opening a socket. It admits only POST requests to the loopback controller at `127.0.0.1:11434`, with one metadata check followed by at most one streaming request per probe. No tools, pull operation, redirect, discovery, fallback or automatic retry is admitted.

Only opt in with a trusted, already running, isolated Ollama installation and preinstalled local weights. Replace the example tags with your installed tags. The second tag is optional and must be distinct. Each invocation is a separate run.

```sh
node tests/chat/qualify.mjs --live primary-tag
node tests/chat/qualify.mjs --live primary-tag secondary-tag
```

The harness sends a synthetic quarterly inspection question, repeats it to request cancellation at the first useful fragment, then optionally sends a fresh copy of the same frozen evidence to the second tag. A failed cancellation prevents that final request. Each probe has a 30-second deadline, a 4,096-token generation request and a 65,536-character answer cap. The maximum is three generations and six HTTP requests. Only tags, digests, counts, timings and coarse outcomes are printed. The report omits prompts and raw model output.

A pass requires multiple fragments and the literal frequency and citation markers for each completed answer. The abort probe requires the adapter to surface cancellation without yielding more content. Missing markers or a single fragment are inconclusive. An omitted secondary remains untested. Failures, unsupported options and inconclusive runs exit nonzero. The default no-argument status is `not-run` and exits zero.

This measures the adapter boundary only. It cannot confirm service-side compute stopped, prove process-level network isolation, identify weights behind an alias, measure actual token cost, certify factual support or demonstrate browser first paint. The checkout environment had no Ollama executable or standard local model directory. Only the disconnected fixture tests and default no-call report were run here.
