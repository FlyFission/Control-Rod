"""Validate the Control Rod Governance Ontology (CRGO) and print computed counts.

Pure Python 3 standard-library checker with no external dependencies.

Checks performed:
1. Validates governance/ontology.json against governance/schema.json constraints
   (JSON Schema Draft 2020-12 subset used by the schema).
2. Verifies structural invariants: unique family/control IDs, control ID prefix
   matches control family, and orientation keys exist in orientation_frameworks.
3. Rejects any forbidden Tier-2/Tier-3 source (OWASP, ISO, IEC, ASME, IEEE,
   SOC 2, IMDA, CoSAI, IAEA, ETSI, MITRE, AICPA, NQA-1) in control lineage.
4. Rejects orientation values longer than 40 characters or containing prose
   rather than a short public ID or clause pointer.
5. Reuses tools/check_public_claims.py sentence_findings to reject unqualified
   compliance, certification, or assurance claims across governance/ontology.json,
   governance/README.md, and docs/governance/copyright-and-honesty.md.
6. Checks orientation IDs against governance/frameworks/: every SP 800-53 ID is an active
   Rev. 5 control, every AI RMF ID is a real subcategory, and every control's SP 800-171 Rev. 3
   IDs are exactly those derived from its SP 800-53 IDs through the official mapping
   (--write-derived rewrites them).
7. Prints deterministic computed counts by family and by 5-state status with
   --summary so counts are never hand-typed.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any

TOOLS_DIR = Path(__file__).resolve().parent
ROOT = TOOLS_DIR.parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from check_public_claims import sentence_findings  # noqa: E402

DEFAULT_SCHEMA = ROOT / "governance" / "schema.json"
DEFAULT_ONTOLOGY = ROOT / "governance" / "ontology.json"
DEFAULT_DOCS = [
    ROOT / "governance" / "README.md",
    ROOT / "docs" / "governance" / "copyright-and-honesty.md",
]

MAX_ORIENTATION_LEN = 40
MAX_ORIENTATION_WORDS = 3
ORIENTATION_POINTER_RE = re.compile(
    r"^[A-Za-z0-9][A-Za-z0-9._/ -]*[A-Za-z0-9]$|^[A-Za-z0-9]$"
)

STATUS_ORDER = (
    "evidenced-runtime",
    "partial",
    "gap",
    "inherited-provider",
    "yours-organizational",
)

RUNTIME_MODE_ORDER = (
    "build-fast-sync",
    "build-fast-async",
    "audit-slow",
    "stakes-based",
    "on-demand",
)

# Forbidden Tier-2 (non-federal / mixed-license / CC-BY-SA) and Tier-3 (paywalled)
# bodies/standards that must never appear in control lineage.
FORBIDDEN_LINEAGE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("OWASP", re.compile(r"\bowasp\b", re.IGNORECASE)),
    ("ISO", re.compile(r"\biso\b", re.IGNORECASE)),
    ("IEC", re.compile(r"\biec\b", re.IGNORECASE)),
    ("ASME", re.compile(r"\basme\b", re.IGNORECASE)),
    ("NQA-1", re.compile(r"\bnqa[- ]?1\b", re.IGNORECASE)),
    ("IEEE", re.compile(r"\bieee\b", re.IGNORECASE)),
    ("SOC 2", re.compile(r"\bsoc\s*2\b", re.IGNORECASE)),
    ("AICPA", re.compile(r"\baicpa\b", re.IGNORECASE)),
    ("IMDA", re.compile(r"\bimda\b", re.IGNORECASE)),
    ("CoSAI", re.compile(r"\bcosai\b", re.IGNORECASE)),
    ("IAEA", re.compile(r"\biaea\b", re.IGNORECASE)),
    ("ETSI", re.compile(r"\betsi\b", re.IGNORECASE)),
    ("MITRE", re.compile(r"\bmitre\b", re.IGNORECASE)),
]


def _resolve_ref(root_schema: dict[str, Any], ref: str) -> dict[str, Any]:
    if not ref.startswith("#/"):
        raise ValueError(f"Unsupported external $ref: {ref}")
    node: Any = root_schema
    for part in ref[2:].split("/"):
        if not isinstance(node, dict) or part not in node:
            raise ValueError(f"Unresolved $ref: {ref}")
        node = node[part]
    if not isinstance(node, dict):
        raise ValueError(f"$ref target is not an object: {ref}")
    return node


def _matches_type(value: Any, expected: str) -> bool:
    if expected == "object":
        return isinstance(value, dict)
    if expected == "array":
        return isinstance(value, list)
    if expected == "string":
        return isinstance(value, str)
    if expected == "boolean":
        return isinstance(value, bool)
    if expected == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if expected == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if expected == "null":
        return value is None
    return False


def validate_against_schema(
    instance: Any,
    schema: dict[str, Any],
    root_schema: dict[str, Any] | None = None,
    path: str = "$",
) -> list[str]:
    """Validate JSON data against the Draft 2020-12 subset used in governance/schema.json."""
    if root_schema is None:
        root_schema = schema

    errors: list[str] = []
    if "$ref" in schema:
        schema = _resolve_ref(root_schema, schema["$ref"])

    if "type" in schema:
        expected_type = schema["type"]
        if not _matches_type(instance, expected_type):
            errors.append(
                f"{path}: expected type '{expected_type}', got '{type(instance).__name__}'"
            )
            return errors

    if "const" in schema and instance != schema["const"]:
        errors.append(f"{path}: expected const {schema['const']!r}, got {instance!r}")

    if "enum" in schema and instance not in schema["enum"]:
        errors.append(f"{path}: value {instance!r} not in enum {schema['enum']!r}")

    if isinstance(instance, str):
        if "minLength" in schema and len(instance) < schema["minLength"]:
            errors.append(
                f"{path}: string length {len(instance)} < minLength {schema['minLength']}"
            )
        if "maxLength" in schema and len(instance) > schema["maxLength"]:
            errors.append(
                f"{path}: string length {len(instance)} > maxLength {schema['maxLength']}"
            )
        if "pattern" in schema and re.search(schema["pattern"], instance) is None:
            errors.append(
                f"{path}: string {instance!r} does not match pattern {schema['pattern']!r}"
            )

    if isinstance(instance, dict):
        for req in schema.get("required", []):
            if req not in instance:
                errors.append(f"{path}: missing required property '{req}'")
        if "minProperties" in schema and len(instance) < schema["minProperties"]:
            errors.append(
                f"{path}: object has {len(instance)} properties < minProperties {schema['minProperties']}"
            )
        props = schema.get("properties", {})
        additional = schema.get("additionalProperties", True)
        for key, val in instance.items():
            child_path = f"{path}.{key}"
            if key in props:
                errors.extend(validate_against_schema(val, props[key], root_schema, child_path))
            elif additional is False:
                errors.append(f"{path}: unexpected property '{key}'")
            elif isinstance(additional, dict):
                errors.extend(validate_against_schema(val, additional, root_schema, child_path))

    if isinstance(instance, list):
        if "minItems" in schema and len(instance) < schema["minItems"]:
            errors.append(f"{path}: array length {len(instance)} < minItems {schema['minItems']}")
        if "maxItems" in schema and len(instance) > schema["maxItems"]:
            errors.append(f"{path}: array length {len(instance)} > maxItems {schema['maxItems']}")
        if schema.get("uniqueItems"):
            seen: list[str] = []
            for idx, item in enumerate(instance):
                key = json.dumps(item, sort_keys=True)
                if key in seen:
                    errors.append(f"{path}[{idx}]: duplicate item {item!r}")
                else:
                    seen.append(key)
        item_schema = schema.get("items")
        if isinstance(item_schema, dict):
            for idx, item in enumerate(instance):
                errors.extend(
                    validate_against_schema(item, item_schema, root_schema, f"{path}[{idx}]")
                )

    return errors


def check_lineage_entry(control_id: str, entry: str) -> list[str]:
    """Return errors if a lineage string references a forbidden Tier-2/Tier-3 source."""
    errors: list[str] = []
    for label, pattern in FORBIDDEN_LINEAGE_PATTERNS:
        if pattern.search(entry):
            errors.append(
                f"{control_id}: forbidden Tier-2/Tier-3 source '{label}' in lineage entry {entry!r}"
            )
    return errors


def check_orientation_value(control_id: str, framework: str, value: str) -> list[str]:
    """Return errors if an orientation pointer looks like prose or exceeds 40 chars."""
    errors: list[str] = []
    if len(value) > MAX_ORIENTATION_LEN:
        errors.append(
            f"{control_id}: orientation.{framework} value {value!r} exceeds {MAX_ORIENTATION_LEN} chars ({len(value)})"
        )
    if value != value.strip():
        errors.append(
            f"{control_id}: orientation.{framework} value {value!r} has leading/trailing whitespace"
        )
    if ORIENTATION_POINTER_RE.match(value) is None:
        errors.append(
            f"{control_id}: orientation.{framework} value {value!r} contains disallowed punctuation or prose characters"
        )
    words = value.split()
    if len(words) > MAX_ORIENTATION_WORDS:
        errors.append(
            f"{control_id}: orientation.{framework} value {value!r} has {len(words)} words (max {MAX_ORIENTATION_WORDS}; IDs/clauses only)"
        )
    return errors


def _iter_ontology_text_fields(ontology: dict[str, Any]) -> list[tuple[str, str]]:
    """Collect human-readable string fields from ontology.json for public-claims scanning."""
    fields: list[tuple[str, str]] = []
    for top_key in ("name", "compliance_disclaimer"):
        val = ontology.get(top_key)
        if isinstance(val, str):
            fields.append((top_key, val))

    for section in ("status_taxonomy", "runtime_modes", "orientation_frameworks"):
        mapping = ontology.get(section)
        if isinstance(mapping, dict):
            for key, entry in mapping.items():
                if isinstance(entry, dict):
                    for sub_key, sub_val in entry.items():
                        if isinstance(sub_val, str):
                            fields.append((f"{section}.{key}.{sub_key}", sub_val))

    for fam in ontology.get("families", []):
        if isinstance(fam, dict):
            fid = fam.get("id", "?")
            for sub_key in ("name", "summary"):
                sub_val = fam.get(sub_key)
                if isinstance(sub_val, str):
                    fields.append((f"families.{fid}.{sub_key}", sub_val))

    for ctrl in ontology.get("controls", []):
        if isinstance(ctrl, dict):
            cid = ctrl.get("id", "?")
            for sub_key in ("title", "objective", "evidence_artifact", "status_note"):
                sub_val = ctrl.get(sub_key)
                if isinstance(sub_val, str):
                    fields.append((f"controls.{cid}.{sub_key}", sub_val))

    return fields


def check_ontology_semantics(ontology: dict[str, Any]) -> list[str]:
    """Validate cross-field invariants, lineage hygiene, orientation hygiene, and claims."""
    errors: list[str] = []

    families = ontology.get("families", [])
    family_ids: list[str] = []
    seen_families: set[str] = set()
    for fam in families:
        if not isinstance(fam, dict):
            continue
        fid = fam.get("id")
        if isinstance(fid, str):
            if fid in seen_families:
                errors.append(f"duplicate family id '{fid}'")
            seen_families.add(fid)
            family_ids.append(fid)

    declared_frameworks = set()
    if isinstance(ontology.get("orientation_frameworks"), dict):
        declared_frameworks = set(ontology["orientation_frameworks"].keys())

    seen_controls: set[str] = set()
    controls = ontology.get("controls", [])
    for ctrl in controls:
        if not isinstance(ctrl, dict):
            continue
        cid = str(ctrl.get("id", "<missing-id>"))
        fam = ctrl.get("family")

        if cid in seen_controls:
            errors.append(f"duplicate control id '{cid}'")
        seen_controls.add(cid)

        if isinstance(fam, str):
            if fam not in seen_families:
                errors.append(f"{cid}: references undeclared family '{fam}'")
            if not cid.startswith(f"{fam}-"):
                errors.append(f"{cid}: control id does not match family prefix '{fam}-'")

        lineage = ctrl.get("lineage", [])
        if isinstance(lineage, list):
            for entry in lineage:
                if isinstance(entry, str):
                    errors.extend(check_lineage_entry(cid, entry))

        orientation = ctrl.get("orientation", {})
        if isinstance(orientation, dict):
            for fw, values in orientation.items():
                if declared_frameworks and fw not in declared_frameworks:
                    errors.append(
                        f"{cid}: orientation framework '{fw}' is not declared in orientation_frameworks"
                    )
                if isinstance(values, list):
                    for value in values:
                        if isinstance(value, str):
                            errors.extend(check_orientation_value(cid, fw, value))

    # Public-claims honesty check across all ontology prose fields
    for field_path, text in _iter_ontology_text_fields(ontology):
        for phrase in sentence_findings(text):
            errors.append(f"ontology.json:{field_path}: unqualified claim '{phrase}'")

    return errors


def check_markdown_claims(paths: list[Path], root: Path = ROOT) -> list[str]:
    """Scan governance markdown files with tools/check_public_claims.py logic."""
    errors: list[str] = []
    for path in paths:
        if not path.is_file():
            errors.append(f"missing governance doc: {path}")
            continue
        try:
            display = str(path.relative_to(root))
        except ValueError:
            display = str(path)
        for line_no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            for phrase in sentence_findings(line):
                errors.append(f"{display}:{line_no}: unqualified claim '{phrase}'")
    return errors


def compute_summary(
    ontology: dict[str, Any],
    ontology_path: Path | None = None,
    schema_path: Path | None = None,
) -> dict[str, Any]:
    """Compute deterministic summary counts by family, 5-state status, and runtime mode."""
    families = ontology.get("families", [])
    controls = ontology.get("controls", [])

    by_family: dict[str, int] = {fam["id"]: 0 for fam in families if isinstance(fam, dict) and "id" in fam}
    by_status: dict[str, int] = {status: 0 for status in STATUS_ORDER}
    by_runtime_mode: dict[str, int] = {mode: 0 for mode in RUNTIME_MODE_ORDER}

    for ctrl in controls:
        if not isinstance(ctrl, dict):
            continue
        fid = ctrl.get("family")
        if fid in by_family:
            by_family[fid] += 1
        elif isinstance(fid, str):
            by_family[fid] = by_family.get(fid, 0) + 1

        status = ctrl.get("status")
        if status in by_status:
            by_status[status] += 1
        elif isinstance(status, str):
            by_status[status] = by_status.get(status, 0) + 1

        mode = ctrl.get("runtime_mode")
        if mode in by_runtime_mode:
            by_runtime_mode[mode] += 1
        elif isinstance(mode, str):
            by_runtime_mode[mode] = by_runtime_mode.get(mode, 0) + 1

    digests: dict[str, str] = {}
    if ontology_path and ontology_path.is_file():
        digests["ontology_sha256"] = hashlib.sha256(ontology_path.read_bytes()).hexdigest()
    if schema_path and schema_path.is_file():
        digests["schema_sha256"] = hashlib.sha256(schema_path.read_bytes()).hexdigest()

    return {
        "version": ontology.get("version"),
        "license": ontology.get("license"),
        "total_families": len(families),
        "total_controls": len(controls),
        "by_family": by_family,
        "by_status": by_status,
        "by_runtime_mode": by_runtime_mode,
        "digests": digests,
    }


def format_summary(summary: dict[str, Any]) -> str:
    """Format a deterministic, human-readable summary report."""
    lines = [
        f"CRGO Summary (v{summary['version']}, license: {summary['license']})",
        f"Families: {summary['total_families']} | Controls: {summary['total_controls']}",
        "",
        "By family:",
    ]
    for fid, count in summary["by_family"].items():
        lines.append(f"  {fid}: {count}")
    lines.append("")
    lines.append("By 5-state status:")
    for status, count in summary["by_status"].items():
        lines.append(f"  {status}: {count}")
    lines.append("")
    lines.append("By runtime mode:")
    for mode, count in summary["by_runtime_mode"].items():
        lines.append(f"  {mode}: {count}")
    if summary.get("digests"):
        lines.append("")
        lines.append("Digests:")
        for key, value in summary["digests"].items():
            lines.append(f"  {key}: {value}")
    return "\n".join(lines)


FRAMEWORKS = ROOT / "governance" / "frameworks"


def _id_lines(path: Path) -> set[str]:
    return {line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()}


def _base_id(control_id: str) -> str:
    return control_id.split("(", 1)[0]


def load_frameworks(root: Path = FRAMEWORKS) -> dict[str, Any]:
    """The pinned identifier lists in governance/frameworks/."""
    mapping: list[tuple[str, str]] = []
    with (root / "sp800-171r3-to-sp800-53r5.csv").open(encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            mapping.append((row["sp800_171r3"], row["sp800_53r5"]))
    return {
        "sp800_53": _id_lines(root / "sp800-53r5-active-ids.txt"),
        "ai_rmf": _id_lines(root / "ai-rmf-1.0-subcategory-ids.txt"),
        "sp800_171r3_map": mapping,
    }


def derive_sp800_171r3(sp800_53: list[str], frameworks: dict[str, Any]) -> list[str]:
    """SP 800-171 Rev. 3 IDs that map to one of these SP 800-53 IDs or to an enhancement of one."""
    wanted = set(sp800_53)
    return sorted({item for item, control in frameworks["sp800_171r3_map"] if control in wanted or _base_id(control) in wanted})


def check_framework_ids(ontology: dict[str, Any], frameworks: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    for control in ontology.get("controls", []):
        cid = control.get("id", "?")
        orientation = control.get("orientation", {})
        for value in orientation.get("sp800_53", []):
            if value not in frameworks["sp800_53"]:
                errors.append(f"{cid}: sp800_53 '{value}' is not an active SP 800-53 Rev. 5 control")
        for value in orientation.get("ai_rmf", []):
            if value not in frameworks["ai_rmf"]:
                errors.append(f"{cid}: ai_rmf '{value}' is not an AI RMF 1.0 subcategory")
        derived = derive_sp800_171r3(orientation.get("sp800_53", []), frameworks)
        if sorted(orientation.get("sp800_171r3", [])) != derived:
            errors.append(
                f"{cid}: sp800_171r3 {sorted(orientation.get('sp800_171r3', []))} differs from the official mapping "
                f"of its sp800_53 IDs {derived}; run with --write-derived"
            )
    return errors


def write_derived(ontology_path: Path, frameworks: dict[str, Any]) -> int:
    """Rewrites every control's sp800_171r3 line from its sp800_53, keeping the file's layout.
    Returns how many controls changed."""
    text = ontology_path.read_text(encoding="utf-8")
    ontology = json.loads(text)
    changed = 0
    for control in ontology.get("controls", []):
        orientation = control.get("orientation", {})
        derived = derive_sp800_171r3(orientation.get("sp800_53", []), frameworks)
        if sorted(orientation.get("sp800_171r3", [])) == derived and (derived or "sp800_171r3" not in orientation):
            continue
        at = text.index(f'"id": "{control["id"]}"')
        o_start = text.index('"orientation": {', at)
        o_end = text.index("}", o_start)
        block = text[o_start:o_end]
        line = f'"sp800_171r3": {json.dumps(derived)}' if derived else ""
        if re.search(r'"sp800_171r3": \[[^\]]*\]', block):
            if derived:
                block = re.sub(r'"sp800_171r3": \[[^\]]*\]', line, block)
            else:
                block = re.sub(r'\n\s*"sp800_171r3": \[[^\]]*\],?', "", block)
        elif derived:
            block = re.sub(r'("sp800_53": \[[^\]]*\],)(\n(\s*))', lambda m: f"{m.group(1)}{m.group(2)}{line},{m.group(2)}", block, count=1)
        text = text[:o_start] + block + text[o_end:]
        changed += 1
    json.loads(text)
    ontology_path.write_text(text, encoding="utf-8")
    return changed


def validate_all(
    ontology_path: Path = DEFAULT_ONTOLOGY,
    schema_path: Path = DEFAULT_SCHEMA,
    doc_paths: list[Path] | None = None,
    root: Path = ROOT,
    frameworks_root: Path | None = FRAMEWORKS,
) -> tuple[list[str], dict[str, Any] | None]:
    """Run all ontology, schema, hygiene, and doc checks. Returns (errors, summary)."""
    errors: list[str] = []
    if doc_paths is None:
        doc_paths = DEFAULT_DOCS

    try:
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return [f"failed to load schema {schema_path}: {exc}"], None

    try:
        ontology = json.loads(ontology_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return [f"failed to load ontology {ontology_path}: {exc}"], None

    errors.extend(validate_against_schema(ontology, schema))
    if isinstance(ontology, dict):
        errors.extend(check_ontology_semantics(ontology))
    errors.extend(check_markdown_claims(doc_paths, root=root))
    if isinstance(ontology, dict) and frameworks_root is not None:
        try:
            errors.extend(check_framework_ids(ontology, load_frameworks(frameworks_root)))
        except (OSError, KeyError, csv.Error) as exc:
            errors.append(f"failed to load framework identifier lists {frameworks_root}: {exc}")

    summary = compute_summary(ontology, ontology_path=ontology_path, schema_path=schema_path) if isinstance(ontology, dict) else None
    return errors, summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate Control Rod Governance Ontology (CRGO).")
    parser.add_argument("--ontology", type=Path, default=DEFAULT_ONTOLOGY, help="Path to ontology.json")
    parser.add_argument("--schema", type=Path, default=DEFAULT_SCHEMA, help="Path to schema.json")
    parser.add_argument(
        "--docs",
        type=Path,
        nargs="*",
        default=None,
        help="Markdown governance docs to scan for unqualified public claims",
    )
    parser.add_argument("--summary", action="store_true", help="Print computed counts by family and status")
    parser.add_argument("--json", action="store_true", help="Emit --summary as JSON")
    parser.add_argument("--write-derived", action="store_true", help="Rewrite sp800_171r3 pointers from sp800_53 through the official mapping")
    args = parser.parse_args(argv)

    if args.write_derived:
        changed = write_derived(args.ontology, load_frameworks())
        print(f"rewrote sp800_171r3 on {changed} control(s)")

    doc_paths = DEFAULT_DOCS if args.docs is None else args.docs
    errors, summary = validate_all(
        ontology_path=args.ontology,
        schema_path=args.schema,
        doc_paths=doc_paths,
    )

    if errors:
        for err in errors:
            print(f"ERROR: {err}")
        print(f"governance ontology check failed with {len(errors)} error(s)")
        return 1

    if args.summary and summary is not None:
        if args.json:
            print(json.dumps(summary, indent=2, sort_keys=False))
        else:
            print(format_summary(summary))
    else:
        print("governance ontology check passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
