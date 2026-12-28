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
