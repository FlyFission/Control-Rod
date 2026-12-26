"""Counts the rows of the findings table in 04-findings.md by severity, confidence and effort."""
import re, collections
t = open("docs/research/architecture-audit-2026-12/04-findings.md", encoding="utf-8").read()
sec = t.split("## Findings")[1].split("## No action")[0]
sev, conf, eff, rows = collections.Counter(), collections.Counter(), collections.Counter(), 0
for l in sec.splitlines():
    if re.match(r"^\| F-\d+ \|", l):
        cells = [c.strip() for c in l.strip().strip("|").split(" | ")]
        rows += 1; sev[cells[3]] += 1; conf[cells[4]] += 1; eff[cells[5]] += 1
print("rows:", rows)
for name, c in (("severity", sev), ("confidence", conf), ("effort", eff)):
    print(name + ":", ", ".join(f"{k} {v}" for k, v in sorted(c.items())))
