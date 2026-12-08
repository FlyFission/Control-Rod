"""Checks every path:line and path:line-line citation in the audit folder against the pinned commit.
Run from the repo root:  python3 docs/research/architecture-audit-2026-12/inputs/check-citations.py
A citation is `path:N` or `path:N-M`. A bare `:N` or `:N-M` in a backtick span uses the last path
seen on the same text line. Paths that are not files at the pinned commit are listed, not failed,
when they are known non-repository names (see SKIP)."""
import re, subprocess, sys, glob, os
PIN = "f0e238ba"
FOLDER = "docs/research/architecture-audit-2026-12/"
cache = {}
def nlines(path):
    if path not in cache:
        r = subprocess.run(["git", "show", f"{PIN}:{path}"], capture_output=True)
        if r.returncode != 0: cache[path] = None
        else:
            b = r.stdout
            cache[path] = b.count(b"\n") + (0 if b.endswith(b"\n") or not b else 1)
    return cache[path]
PATH = r"[A-Za-z0-9_@.\-]+(?:/[A-Za-z0-9_@.\-]+)*\.[A-Za-z0-9]+"
full = re.compile(r"(?<![A-Za-z0-9_/.\-])(?:" + PIN + r":)?(" + PATH + r"):(\d+)(?:-(\d+))?(?![\d])")
short = re.compile(r"`:(\d+)(?:-(\d+))?`")
files = sorted(glob.glob(FOLDER + "*.md") + glob.glob(FOLDER + "inputs/*.txt"))
total = bad = unresolved = 0
problems = []
for f in files:
    for ln, text in enumerate(open(f, encoding="utf-8").read().splitlines(), 1):
        events = []
        for m in full.finditer(text):
            events.append((m.start(), m.group(1), int(m.group(2)), int(m.group(3) or m.group(2))))
        last = None
        spans = [(m.start(), m) for m in short.finditer(text)]
        allev = sorted([(e[0], "f", e) for e in events] + [(s[0], "s", s[1]) for s in spans])
        for pos, kind, e in allev:
            if kind == "f":
                _, path, a, b = e; last = path
            else:
                if last is None:
                    unresolved += 1; problems.append(f"{f}:{ln}: bare {e.group(0)} with no path before it"); continue
                path, a, b = last, int(e.group(1)), int(e.group(2) or e.group(1))
            total += 1
            n = nlines(path)
            if n is None:
                bad += 1; problems.append(f"{f}:{ln}: {path} is not a file at {PIN}")
            elif a < 1 or b < a or b > n:
                bad += 1; problems.append(f"{f}:{ln}: {path}:{a}-{b} but the file has {n} lines at {PIN}")
print(f"files read: {len(files)}")
print(f"citations checked: {total}")
print(f"missing file or line out of range: {bad}")
print(f"bare line numbers with no path before them: {unresolved}")
for p in problems: print(p)
sys.exit(1 if (bad or unresolved) else 0)
