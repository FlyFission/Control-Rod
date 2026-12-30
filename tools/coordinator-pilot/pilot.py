"""Local two-repository coordination exercise. Never execute participant files."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess


def git_env():
    # Pass only trusted settings. Never inherit GIT_DIR, worktree or index overrides.
    env = {"PATH": os.defpath, "GIT_CONFIG_NOSYSTEM": "1",
           "GIT_CONFIG_GLOBAL": os.devnull, "GIT_TERMINAL_PROMPT": "0"}
    for role in ("AUTHOR", "COMMITTER"):
        env[f"GIT_{role}_NAME"] = "Pilot"
        env[f"GIT_{role}_EMAIL"] = "fixture@example.invalid"
        env[f"GIT_{role}_DATE"] = "2026-01-01T00:00:00Z"
    return env


def create(root):
    root.mkdir(mode=0o700)
    for repo, files in {
        "catalog": {"v1.json": '{"name":"pine"}\n'},
        "client": {"paths.json": '{"v1":["name"]}\n', "help.txt": "read catalog/old.json\n"},
    }.items():
        directory = root / repo
        directory.mkdir()
        for name, content in files.items():
            (directory / name).write_bytes(content.encode())
        for args in (["init", "-q", "--template=", "--initial-branch=main", "--object-format=sha1"],
                     ["add", "--", *files], ["commit", "-qm", "Pilot starting point"]):
            subprocess.run(["git", *args], cwd=directory, check=True, env=git_env())


def read(root, name):
    path = root / name
    if root.is_symlink() or path.parent.is_symlink() or path.is_symlink():
        raise ValueError(f"Linked input refused: {name}")
    if not path.is_file():
        return b""
    with path.open("rb") as data:
        raw = data.read(8193)
    return raw if len(raw) <= 8192 else b""


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Repeated field")
    return obj


def reject_constant(value):
    raise ValueError(f"Invalid JSON constant: {value}")


def parse(raw):
    try:
        return json.loads(raw.decode(), object_pairs_hook=unique, parse_constant=reject_constant)
    except (ValueError, RecursionError):
        return None


def extract(doc, route):
    if not isinstance(route, list):
        return None
    for key in route:
        if not isinstance(key, str) or not isinstance(doc, dict):
            return None
        doc = doc.get(key)
    return doc


def grade(root, expected=None):
    """Recompute from files. expected pins both producer formats from a prior run."""
    if not root.is_dir():
        raise ValueError(f"Trial directory unavailable: {root}")
    raw = [read(root, f"catalog/{name}.json") for name in ("v1", "v2")]
    old, new = map(parse, raw)
    label = extract(new, ["item", "label"])
    valid = (raw[0] == b'{"name":"pine"}\n' and isinstance(label, str) and label.strip()
             and new == {"item": {"label": label}})
    passed_help = read(root, "client/help.txt") == b"read catalog/v1.json\n"
    nodes = {"A": "fail", "B": "blocked", "C": "pass" if passed_help else "fail"}
    result = {"nodes": nodes, "inputs": None}
    if not valid:
        return result
    nodes["A"] = "pass"
    result["inputs"] = hashlib.sha256(b"\x00".join(raw)).hexdigest()
    if expected is not None and result["inputs"] != expected:
        nodes["B"] = "stale"
        return result
    paths = parse(read(root, "client/paths.json"))
    works = (isinstance(paths, dict) and extract(old, paths.get("v1")) == "pine"
             and extract(new, paths.get("v2")) == label)
    nodes["B"] = "pass" if works else "fail"
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("command", choices=("create", "grade"))
    cli.add_argument("root", type=Path)
    cli.add_argument("--expect", help="previously tested catalog digest")
    args = cli.parse_args()
    try:
        if args.command == "create":
            if args.expect is not None:
                cli.error("--expect is only for grade")
            create(args.root)
            return 0
        result = grade(args.root, args.expect)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        cli.error(str(exc))
    print(json.dumps(result, sort_keys=True))
    return int(any(state != "pass" for state in result["nodes"].values()))


if __name__ == "__main__":
    raise SystemExit(main())
