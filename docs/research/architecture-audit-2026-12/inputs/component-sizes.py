"""Files and lines per component at the pinned commit. Run from the repo root.
Reads the tracked file list of f0e238ba and the working-tree copies (the tree differs from the
pinned commit only under docs/research/architecture-audit-2026-12, checked at the end)."""
import subprocess, collections, os
PIN = "f0e238ba"
files = subprocess.run(["git","ls-tree","-r","--name-only",PIN],capture_output=True,text=True,check=True).stdout.split("\n")
files = [f for f in files if f]
def is_test(f):
    b=os.path.basename(f)
    return ("/test/" in f or "/tests/" in f or "/e2e/" in f or b.endswith(("_test.go",".test.ts",".test.tsx",".test.mjs",".test.cts")) or b.startswith("test_"))
comps = [
 ("kernel (Rust crate)", lambda f: f.startswith("kernel/") and not f.startswith("kernel/bindings/")),
 ("WASM binding source (Rust)", lambda f: f.startswith("kernel/bindings/")),
 ("committed WASM build used by the API", lambda f: f.startswith("services/api/kernel/")),
 ("spec/ TypeSpec sources", lambda f: f.startswith("spec/") and not f.startswith("spec/generated/") and f.endswith(".tsp")),
 ("spec/generated (committed)", lambda f: f.startswith("spec/generated/")),
 ("API generated types (schema.d.ts)", lambda f: f=="services/api/src/preparation/schema.d.ts"),
 ("API source (services/api, not the generated file)", lambda f: f.startswith("services/api/") and not f.startswith("services/api/kernel/") and f!="services/api/src/preparation/schema.d.ts"),
 ("Go daemon (daemon/)", lambda f: f.startswith("daemon/")),
 ("web app (apps/web)", lambda f: f.startswith("apps/web/")),
 ("desktop shell (apps/desktop, Electron)", lambda f: f.startswith("apps/desktop/")),
 ("Python gates (tools/*.py)", lambda f: f.startswith("tools/") and f.endswith(".py")),
 ("tools/ other (mjs, json, folders)", lambda f: f.startswith("tools/") and not f.endswith(".py")),
 ("Python SDK (sdk/python)", lambda f: f.startswith("sdk/")),
 ("scripts/", lambda f: f.startswith("scripts/")),
 ("models/ (Quint and trace converter)", lambda f: f.startswith("models/")),
]
def lines(f):
    try:
        with open(f,"rb") as h: return h.read().count(b"\n")
    except OSError: return 0
agg = collections.defaultdict(lambda:[0,0,0,0])
for f in files:
    for name,pred in comps:
        if pred(f):
            a=agg[name]; t=1 if is_test(f) else 0
            a[t*2]+=1; a[t*2+1]+=lines(f); break
print("component | non-test files | non-test lines | test files | test lines")
for name,_ in comps:
    a=agg[name]; print(f"{name} | {a[0]} | {a[1]} | {a[2]} | {a[3]}")
ext=collections.Counter()
for f in files:
    if f.startswith(("apps/","services/","daemon/","kernel/","spec/","tools/","sdk/","scripts/","models/")):
        ext[os.path.splitext(f)[1] or "(none)"]+=1
print()
print("tracked files by extension (top 12, in the folders above):")
for e,n in ext.most_common(12): print(f"{e} {n}")
d = subprocess.run(["git","diff","--name-only",PIN,"HEAD","--","."],capture_output=True,text=True).stdout.split("\n")
other=[x for x in d if x and not x.startswith("docs/research/architecture-audit-2026-12/")]
print()
print("files changed since the pinned commit outside the audit folder:", len(other), other[:5])
