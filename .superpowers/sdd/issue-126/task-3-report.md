# Task 3 report: decision document

Added docs/plan/2026-12-orchestration-decision.md (summary, gap and options with cost/trust surface, building blocks cited, options, recommendation, three states, measurement (not measured), proposed ADR text in section 8, relation to ADR 0024 and the ADR proposed for #128). Linked from docs/README.md. No file under docs/adr/, no code.

Checks: check_public_claims.py passed; check_register.py: 2 pre-existing problems only (brief.ts, schema.d.ts); citation script: 20 path:line citations, all within file length; the key ones (work.ts 1088, 2082, 3780, 4337, figures.ts 216/386, kernel.ts 30) were read by hand.

Concerns: citation script checks line existence only; ADR number left as NNNN for the owner; ADR 0025 exists twice on main. Option ranges in the gap table (trust surface "likely") are judgment, not tested.
