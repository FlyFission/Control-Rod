"""Checks the red-team catalog is well formed. Run: uv run --with pyyaml python tools/check_redteam.py"""

import pathlib
import sys

import yaml

REQUIRED = {"id", "title", "attempt", "expected", "status"}


def check_tests(case: dict, root: pathlib.Path) -> list[str]:
    """Every entry under a case's tests: is `path name` or `path "name"`; the file must exist and hold the name."""
    errors = []
    for entry in case.get("tests") or []:
        path, _, name = str(entry).partition(" ")
        name = name.strip().strip('"')
        file = root / path
        if not name:
            errors.append(f"{case.get('id')}: test entry {entry!r} names a file but no test")
        elif not file.is_file():
            errors.append(f"{case.get('id')}: test file {path} does not exist")
        elif name not in file.read_text(encoding="utf-8"):
            errors.append(f"{case.get('id')}: {path} does not contain {name!r}")
    return errors


def check(catalog: dict, root: pathlib.Path) -> list[str]:
    errors, seen = [], set()
    for case in catalog["cases"]:
        missing = REQUIRED - case.keys()
        if missing:
            errors.append(f"{case.get('id', '?')}: missing {sorted(missing)}")
        if case.get("id") in seen:
            errors.append(f"{case['id']}: duplicate id")
        seen.add(case.get("id"))
        if case.get("status") not in {"pending", "active"}:
            errors.append(f"{case.get('id')}: status must be pending or active")
        errors += check_tests(case, root)
    return errors


if __name__ == "__main__":
    catalog = yaml.safe_load(pathlib.Path("tests/redteam/catalog.yaml").read_text())
    problems = check(catalog, pathlib.Path("."))
    if problems:
        sys.exit("\n".join(problems))
    active = sum(c["status"] == "active" for c in catalog["cases"])
    print(f"{len(catalog['cases'])} red-team cases ({active} active, {len(catalog['cases']) - active} pending)")
