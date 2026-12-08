"""Checks the links between the findings table and the other documents. Run from the repo root.
1. Every finding id (F-nn) used in 05 and 06 exists in 04.
2. Every finding id in 04 is used in 06 (so no finding is left out of the roadmap).
3. Every item heading in 02 (D-, U-, X-, E-, W-) and every row of 03 is linked from 04
   (evidence column or the No action table).
4. The file names the README lists exist.
5. 04, 05 and 06 hold no internal slug token (like `some_slug`) in prose outside code spans, links and paths."""
import re, sys, os
D = "docs/research/architecture-audit-2026-12/"
rd = lambda f: open(D + f, encoding="utf-8").read()
t04, t05, t06, t02, t03, readme = (rd(f) for f in ["04-findings.md", "05-keep-simplify-replace-remove.md", "06-target-and-roadmap.md", "02-inventory.md", "03-threat-model-recheck.md", "README.md"])
ids04 = set(re.findall(r"^\| (F-\d+) \|", t04, re.M))
fails = []
for name, t in (("05", t05), ("06", t06)):
    used = set(re.findall(r"\bF-\d+\b", t))
    missing = sorted(used - ids04)
    print(f"{name}: finding ids used: {len(used)}; not in 04: {missing}")
    if missing: fails.append(f"{name} uses ids not in 04: {missing}")
used06 = set(re.findall(r"\bF-\d+\b", t06))
left = sorted(ids04 - used06)
print(f"04: finding ids: {len(ids04)}; not used in 06: {left}")
if left: fails.append(f"findings missing from 06: {left}")
items02 = re.findall(r"^### ([DUXEW]-\d+)\.", t02, re.M)
rows03 = re.findall(r"^### (Row \d+)\.", t03, re.M)
links = t04
miss = [i for i in items02 if not re.search(r"\[02 " + re.escape(i) + r"\]", links)]
missr = [r for r in rows03 if not re.search(r"\[03 " + re.escape(r) + r"\]", links)]
print(f"02: items: {len(items02)}; not linked from 04: {miss}")
print(f"03: rows: {len(rows03)}; not linked from 04: {missr}")
if miss or missr: fails.append(f"unlinked evidence: {miss} {missr}")
listed = re.findall(r"^\| `([^`]+)` \|", readme, re.M)
absent = [f for f in listed if f.endswith((".md", ".txt", ".py")) and not os.path.exists(D + f)]
print(f"README: files listed: {len(listed)}; missing on disk: {absent}")
if absent: fails.append(f"README lists missing files: {absent}")
def prose(text):
    text = re.sub(r"`[^`]*`", "", text)
    text = re.sub(r"\]\([^)]*\)", "]", text)
    return text
for name, tx in (("04", t04), ("05", t05), ("06", t06)):
    slugs = sorted(set(re.findall(r"\b[a-z]+_[a-z_]+\b", prose(tx))))
    print(f"{name}: slug tokens in prose: {slugs}")
    if slugs: fails.append(f"{name} has slug tokens: {slugs}")
print("RESULT:", "FAIL " + "; ".join(fails) if fails else "ok")
sys.exit(1 if fails else 0)
