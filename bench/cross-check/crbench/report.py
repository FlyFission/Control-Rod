"""Deterministic report, SVG chart, and SHA-256 audit manifest from benchmark results.

Every number in summary.md and chart.svg is computed directly from recorded input files
whose SHA-256 digests are recorded in both summary.md and report-manifest.json. No third-party
dependencies and no external assets or URLs."""

from __future__ import annotations

import json
from pathlib import Path
from xml.sax.saxutils import escape as xml_escape

from .common import Refused, sha256_bytes, write_bytes, write_json
from .stats import wilson

ARM_LABELS = {
    "same": "Same-model (self-check)",
    "cross": "Cross-vendor (blind check)",
}

ARM_COLORS = ("#475569", "#2563eb", "#0d9488", "#d97706", "#7c3aed", "#dc2626")

_IGNORED_JSON = frozenset({
    "config.json",
    "controls.json",
    "evaluation.json",
    "exclusions.json",
    "manifest.json",
    "models.json",
    "preflight.json",
    "probes.json",
    "report-manifest.json",
    "run.json",
    "sizing.json",
    "stability.json",
    "study.json",
    "verdicts.lock.json",
})


def _rate(k: int, n: int) -> dict:
    return {"k": k, "n": n, "rate": (k / n) if n else None, "ci95": wilson(k, n)}


def _pct(r: dict | None) -> str:
    if not r or r.get("n", 0) == 0 or r.get("rate") is None:
        return "N/A"
    return f"{r['rate'] * 100:.1f}%"


def _pct_ci(r: dict | None) -> str:
    if not r or r.get("n", 0) == 0 or r.get("rate") is None:
        return "N/A (0/0)"
    lo, hi = r["ci95"]
    return f"{r['k']}/{r['n']} ({r['rate'] * 100:.1f}%, 95% CI {lo * 100:.1f}%–{hi * 100:.1f}%)"


def _pp(x: float | None) -> str:
    return "N/A" if x is None else f"{x * 100:+.1f} pp"


def _discover_inputs(input_path: Path) -> list[tuple[Path, str]]:
    """Return deterministically sorted (absolute_path, relative_posix_path) input files."""
    p = Path(input_path)
    if not p.exists():
        raise Refused("report input", f"input path does not exist: {p}")
    if p.is_file():
        if p.suffix.lower() not in (".json", ".jsonl"):
            raise Refused("report input", f"unsupported input file type (expected .json or .jsonl): {p.name}")
        return [(p, p.name)]
    if not p.is_dir():
        raise Refused("report input", f"input path is neither a file nor a directory: {p}")

    direct_results = p / "results.json"
    if direct_results.is_file():
        return [(direct_results, "results.json")]

    # Study directory layout: prefer main/results.json if present, else calibration/results.json.
    for phase in ("main", "calibration"):
        candidate = p / phase / "results.json"
        if candidate.is_file():
            return [(candidate, f"{phase}/results.json")]

    files = sorted(
        f for f in p.iterdir()
        if f.is_file()
        and f.suffix.lower() in (".json", ".jsonl")
        and f.name not in _IGNORED_JSON
    )
    if not files:
        raise Refused("report input", f"no benchmark result files found in {p}")
    return [(f, f.name) for f in files]


def _empty_arm(arm_id: str) -> dict:
    return {
        "arm": arm_id,
        "label": ARM_LABELS.get(arm_id, arm_id),
        "total_n": 0,
        "total_pass": 0,
        "total_fail": 0,
        "total_inconclusive": 0,
        "bad_n": 0,
        "bad_fail": 0,
        "bad_pass": 0,
        "bad_inconclusive": 0,
        "good_n": 0,
        "good_fail": 0,
        "good_pass": 0,
        "good_inconclusive": 0,
    }


def _add_verdict(bucket: dict, verdict: str, grade: str | None) -> None:
    if verdict not in ("pass", "fail", "inconclusive"):
        raise Refused("report input", f"unknown verdict value: {verdict!r}")
    bucket["total_n"] += 1
    bucket[f"total_{verdict}"] += 1
    if grade in ("bad", "good"):
        bucket[f"{grade}_n"] += 1
        bucket[f"{grade}_{verdict}"] += 1


def _finalize_arm(b: dict) -> dict:
    catch = _rate(b["bad_fail"], b["bad_n"])
    fpr = _rate(b["good_fail"], b["good_n"])
    pass_rate = _rate(b["total_pass"], b["total_n"])
    fail_rate = _rate(b["total_fail"], b["total_n"])
    inc_rate = _rate(b["total_inconclusive"], b["total_n"])
    good_pass = _rate(b["good_pass"], b["good_n"])
    youden_j = (
        catch["rate"] - fpr["rate"]
        if catch["rate"] is not None and fpr["rate"] is not None
        else None
    )
    return {
        **b,
        "catch_rate": catch,
        "false_reject_rate": fpr,
        "pass_rate": pass_rate,
        "fail_rate": fail_rate,
        "inconclusive_rate": inc_rate,
        "good_pass_rate": good_pass,
        "youden_j": youden_j,
    }


def _arm_sort_key(arm_id: str) -> tuple[int, str]:
    order = {"same": 0, "cross": 1}
    return (order.get(arm_id, 2), arm_id)


def _ingest_score_results(data: dict, arms: dict[str, dict], meta: dict) -> int:
    """Ingest a bench.py score results.json object. Returns count of verdict observations."""
    if data.get("status") != "complete":
        raise Refused("report input", f"results.json status is {data.get('status')!r}, expected 'complete'")
    directional = data.get("directional")
    if not isinstance(directional, dict) or not directional:
        raise Refused("report input", "results.json missing non-empty 'directional' section")

    meta.setdefault("phase", data.get("phase"))
    meta.setdefault("designation", data.get("designation"))
    meta.setdefault("study_sha256", data.get("study_sha256"))
    meta.setdefault("manifest_sha256", data.get("manifest_sha256"))
    if data.get("equal_author_weight") and "equal_author_weight" not in meta:
        meta["equal_author_weight"] = data["equal_author_weight"]
    if data.get("workflow") and "workflow" not in meta:
        meta["workflow"] = data["workflow"]

    observed = 0
    for author in sorted(directional):
        grades = directional[author]
        if not isinstance(grades, dict):
            continue
        for grade in ("bad", "good"):
            cell = grades.get(grade)
            if not isinstance(cell, dict) or cell.get("n", 0) == 0:
                continue
            tbl = cell.get("table_same_by_cross")
            if isinstance(tbl, dict):
                same_b = arms.setdefault("same", _empty_arm("same"))
                cross_b = arms.setdefault("cross", _empty_arm("cross"))
                for s_verdict in ("pass", "fail", "inconclusive"):
                    row = tbl.get(s_verdict) or {}
                    for x_verdict in ("pass", "fail", "inconclusive"):
                        count = int(row.get(x_verdict, 0))
                        if count < 0:
                            raise Refused("report input", "negative count in table_same_by_cross")
                        for _ in range(count):
                            _add_verdict(same_b, s_verdict, grade)
                            _add_verdict(cross_b, x_verdict, grade)
                            observed += 2
            else:
                n = int(cell["n"])
                for role in ("same", "cross"):
                    b = arms.setdefault(role, _empty_arm(role))
                    k_fail = int((cell.get(f"{role}_fail") or {}).get("k", 0))
                    k_inc = int((cell.get("inconclusive") or {}).get(role, 0))
                    k_pass = n - k_fail - k_inc
                    if k_pass < 0:
                        raise Refused("report input", f"inconsistent counts for {author}/{grade}/{role}")
                    for _ in range(k_pass):
                        _add_verdict(b, "pass", grade)
                    for _ in range(k_fail):
                        _add_verdict(b, "fail", grade)
                    for _ in range(k_inc):
                        _add_verdict(b, "inconclusive", grade)
                    observed += n
    return observed


def _record_grade(rec: dict) -> str | None:
    g = rec.get("grade")
    if g in ("bad", "good"):
        return g
    if "resolved" in rec and isinstance(rec["resolved"], bool):
        return "good" if rec["resolved"] else "bad"
    return None


def _ingest_record_list(records: list, arms: dict[str, dict]) -> int:
    """Ingest JSONL / JSON array records in either paired or per-arm format."""
    observed = 0
    for idx, rec in enumerate(records):
        if not isinstance(rec, dict):
            raise Refused("report input", f"record {idx} is not a JSON object")
        if rec.get("eligible") is False:
            continue
        grade = _record_grade(rec)

        # Paired format (matches score.pairs() rows: same0/cross0 or same/cross)
        if "same0" in rec or "cross0" in rec or ("same" in rec and "cross" in rec):
            s_key = "same0" if "same0" in rec else "same"
            x_key = "cross0" if "cross0" in rec else "cross"
            for arm_id, key in (("same", s_key), ("cross", x_key)):
                v = rec.get(key)
                if v is not None:
                    b = arms.setdefault(arm_id, _empty_arm(arm_id))
                    _add_verdict(b, v, grade)
                    observed += 1
            continue

        # Flat per-arm format (arm/role + verdict)
        arm_id = rec.get("arm") or rec.get("role")
        verdict = rec.get("verdict")
        if arm_id and verdict is not None:
            b = arms.setdefault(str(arm_id), _empty_arm(str(arm_id)))
            _add_verdict(b, str(verdict), grade)
            observed += 1
            continue

        raise Refused("report input", f"record {idx} missing recognized verdict fields")
    return observed


def load_results(input_path: Path) -> dict:
    """Load and aggregate benchmark results with SHA-256 digests of every input file."""
    discovered = _discover_inputs(Path(input_path))
    input_records = []
    arms: dict[str, dict] = {}
    meta: dict = {}
    total_observed = 0

    for abs_path, rel_path in discovered:
        raw = abs_path.read_bytes()
        if not raw.strip():
            raise Refused("report input", f"input file is empty: {rel_path}")
        file_sha = sha256_bytes(raw)
        input_records.append({"path": rel_path, "bytes": len(raw), "sha256": file_sha})

        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise Refused("report input", f"input file is not valid UTF-8: {rel_path}") from exc

        if abs_path.suffix.lower() == ".jsonl":
            lines = [ln for ln in text.splitlines() if ln.strip()]
            try:
                rows = [json.loads(ln) for ln in lines]
            except json.JSONDecodeError as exc:
                raise Refused("report input", f"invalid JSONL in {rel_path}: {exc}") from exc
            if not rows:
                raise Refused("report input", f"no records found in {rel_path}")
            total_observed += _ingest_record_list(rows, arms)
        else:
            try:
                data = json.loads(text)
            except json.JSONDecodeError as exc:
                raise Refused("report input", f"invalid JSON in {rel_path}: {exc}") from exc
            if isinstance(data, dict) and "directional" in data:
                total_observed += _ingest_score_results(data, arms, meta)
            elif isinstance(data, dict) and isinstance(data.get("records"), list):
                if not data["records"]:
                    raise Refused("report input", f"no records found in {rel_path}")
                total_observed += _ingest_record_list(data["records"], arms)
            elif isinstance(data, list):
                if not data:
                    raise Refused("report input", f"no records found in {rel_path}")
                total_observed += _ingest_record_list(data, arms)
            else:
                raise Refused("report input", f"unrecognized benchmark result schema in {rel_path}")

    if total_observed == 0 or not arms:
        raise Refused("report input", "no eligible verdict observations found in input")

    ordered_arms = [_finalize_arm(arms[k]) for k in sorted(arms, key=_arm_sort_key)]
    return {
        "inputs": input_records,
        "arms": ordered_arms,
        "meta": meta,
        "total_observations": total_observed,
    }


def render_markdown(agg: dict) -> str:
    """Render a deterministic Markdown summary comparing checker arms."""
    arms = agg["arms"]
    meta = agg["meta"]
    inputs = agg["inputs"]
    has_grades = any(a["bad_n"] > 0 or a["good_n"] > 0 for a in arms)

    lines = ["# Cross-Check Benchmark Summary", ""]
    if meta.get("phase") or meta.get("designation"):
        parts = []
        if meta.get("phase"):
            parts.append(f"Phase: `{meta['phase']}`")
        if meta.get("designation"):
            parts.append(f"Designation: **{meta['designation']}**")
        if meta.get("study_sha256"):
            parts.append(f"Study SHA-256: `{meta['study_sha256'][:12]}`")
        if meta.get("manifest_sha256"):
            parts.append(f"Manifest SHA-256: `{meta['manifest_sha256'][:12]}`")
        lines += [" | ".join(parts), ""]

    lines += [
        "All counts and rates below are computed deterministically from the recorded input files.",
        "",
        "## Checker Arm Comparison",
        "",
    ]

    if has_grades:
        lines += [
            "| Arm | Total | Pass | Fail | Inconclusive | Pass Rate | Catch Rate (Bad Rejected) | False-Reject Rate (Good Rejected) | Youden's J |",
            "|---|---:|---:|---:|---:|---|---|---|---|",
        ]
        for a in arms:
            yj = "N/A" if a["youden_j"] is None else f"{a['youden_j']:.3f}"
            lines.append(
                f"| {a['label']} | {a['total_n']} | {a['total_pass']} | {a['total_fail']} | "
                f"{a['total_inconclusive']} | {_pct_ci(a['pass_rate'])} | "
                f"{_pct_ci(a['catch_rate'])} | {_pct_ci(a['false_reject_rate'])} | {yj} |"
            )
    else:
        lines += [
            "| Arm | Total | Pass | Fail | Inconclusive | Pass Rate | Reject Rate | Inconclusive Rate |",
            "|---|---:|---:|---:|---:|---|---|---|",
        ]
        for a in arms:
            lines.append(
                f"| {a['label']} | {a['total_n']} | {a['total_pass']} | {a['total_fail']} | "
                f"{a['total_inconclusive']} | {_pct_ci(a['pass_rate'])} | "
                f"{_pct_ci(a['fail_rate'])} | {_pct_ci(a['inconclusive_rate'])} |"
            )

    # Contrast section when both same and cross arms are present
    arm_map = {a["arm"]: a for a in arms}
    if "same" in arm_map and "cross" in arm_map:
        s_arm, x_arm = arm_map["same"], arm_map["cross"]
        lines += ["", "## Cross-Vendor vs. Same-Model Contrast", ""]
        if has_grades:
            bad_diff = (
                x_arm["catch_rate"]["rate"] - s_arm["catch_rate"]["rate"]
                if x_arm["catch_rate"]["rate"] is not None and s_arm["catch_rate"]["rate"] is not None
                else None
            )
            good_diff = (
                x_arm["false_reject_rate"]["rate"] - s_arm["false_reject_rate"]["rate"]
                if x_arm["false_reject_rate"]["rate"] is not None and s_arm["false_reject_rate"]["rate"] is not None
                else None
            )
            lines.append(f"- Pooled catch-rate delta (cross minus same): **{_pp(bad_diff)}**")
            lines.append(f"- Pooled false-rejection-rate delta (cross minus same): **{_pp(good_diff)}**")
            ew = meta.get("equal_author_weight")
            if isinstance(ew, dict):
                ew_bad = (ew.get("bad") or {}).get("point")
                ew_good = (ew.get("good") or {}).get("point")
                lines.append(f"- Equal-author-weight catch-rate delta: **{_pp(ew_bad)}**")
                lines.append(f"- Equal-author-weight false-rejection-rate delta: **{_pp(ew_good)}**")
        else:
            pass_diff = (
                x_arm["pass_rate"]["rate"] - s_arm["pass_rate"]["rate"]
                if x_arm["pass_rate"]["rate"] is not None and s_arm["pass_rate"]["rate"] is not None
                else None
            )
            fail_diff = (
                x_arm["fail_rate"]["rate"] - s_arm["fail_rate"]["rate"]
                if x_arm["fail_rate"]["rate"] is not None and s_arm["fail_rate"]["rate"] is not None
                else None
            )
            lines.append(f"- Pass-rate delta (cross minus same): **{_pp(pass_diff)}**")
            lines.append(f"- Reject-rate delta (cross minus same): **{_pp(fail_diff)}**")

    lines += [
        "",
        "## Input Digests (SHA-256)",
        "",
        "| Input File | Bytes | SHA-256 |",
        "|---|---:|---|",
    ]
    for inp in inputs:
        lines.append(f"| `{inp['path']}` | {inp['bytes']} | `{inp['sha256']}` |")
    lines.append("")
    return "\n".join(lines)


def render_svg(agg: dict) -> str:
    """Render a self-contained, zero-external-dependency SVG grouped bar chart."""
    arms = agg["arms"]
    inputs = agg["inputs"]
    has_grades = any(a["bad_n"] > 0 or a["good_n"] > 0 for a in arms)

    if has_grades:
        metrics = [
            ("catch_rate", "Catch Rate (Bad)"),
            ("false_reject_rate", "False Reject (Good)"),
            ("pass_rate", "Overall Pass Rate"),
        ]
    else:
        metrics = [
            ("pass_rate", "Pass Rate"),
            ("fail_rate", "Reject Rate"),
            ("inconclusive_rate", "Inconclusive Rate"),
        ]

    n_groups = len(metrics)
    n_arms = len(arms)

    width = 760
    height = 420
    margin_left = 72
    margin_right = 32
    margin_top = 86
    margin_bottom = 86
    plot_w = width - margin_left - margin_right
    plot_h = height - margin_top - margin_bottom

    group_w = plot_w / n_groups
    group_pad = 24.0
    bar_gap = 8.0
    usable_w = max(20.0, group_w - 2 * group_pad)
    bar_w = min(56.0, max(12.0, (usable_w - bar_gap * max(0, n_arms - 1)) / max(1, n_arms)))

    digest_note = ", ".join(f"{i['path']}={i['sha256'][:12]}" for i in inputs[:3])
    if len(inputs) > 3:
        digest_note += f" (+{len(inputs) - 3} more)"

    title_text = "Cross-Check Benchmark: Checker Arm Rates"
    desc_text = f"Grouped bar chart comparing {n_arms} checker arms across {n_groups} rate metrics."

    out = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" '
        'role="img" aria-labelledby="chart-title chart-desc">',
        f'  <title id="chart-title">{xml_escape(title_text)}</title>',
        f'  <desc id="chart-desc">{xml_escape(desc_text)}</desc>',
        "  <style>",
        '    .bg { fill: #ffffff; }',
        '    .title { font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; font-size: 18px; font-weight: 700; fill: #0f172a; }',
        '    .subtitle { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; fill: #475569; }',
        '    .axis-label { font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; font-size: 12px; fill: #334155; }',
        '    .group-label { font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; font-size: 12px; font-weight: 600; fill: #1e293b; }',
        '    .bar-value { font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; font-size: 11px; font-weight: 600; fill: #0f172a; }',
        '    .legend-text { font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; font-size: 12px; fill: #1e293b; }',
        '    .grid { stroke: #e2e8f0; stroke-width: 1; }',
        '    .axis { stroke: #94a3b8; stroke-width: 1.25; }',
        "  </style>",
        f'  <rect class="bg" x="0" y="0" width="{width}" height="{height}" rx="6"/>',
        f'  <text class="title" x="{margin_left}" y="30">{xml_escape(title_text)}</text>',
        f'  <text class="subtitle" x="{margin_left}" y="48">{xml_escape("Inputs: " + digest_note)}</text>',
    ]

    # Legend
    lx = float(margin_left)
    ly = 68.0
    for idx, arm in enumerate(arms):
        color = ARM_COLORS[idx % len(ARM_COLORS)]
        label = arm["label"]
        out.append(f'  <rect x="{lx:.1f}" y="{ly - 10:.1f}" width="12" height="12" rx="2" fill="{color}"/>')
        out.append(f'  <text class="legend-text" x="{lx + 18:.1f}" y="{ly:.1f}">{xml_escape(label)}</text>')
        lx += max(120.0, 28.0 + len(label) * 7.2)

    # Horizontal gridlines and Y-axis ticks (0% to 100%)
    for tick in (0, 25, 50, 75, 100):
        y = margin_top + plot_h * (1.0 - tick / 100.0)
        cls = "axis" if tick == 0 else "grid"
        out.append(f'  <line class="{cls}" x1="{margin_left}" y1="{y:.1f}" x2="{width - margin_right}" y2="{y:.1f}"/>')
        out.append(
            f'  <text class="axis-label" x="{margin_left - 10}" y="{y + 4:.1f}" text-anchor="end">{tick}%</text>'
        )

    # Y-axis line
    out.append(
        f'  <line class="axis" x1="{margin_left}" y1="{margin_top}" x2="{margin_left}" y2="{margin_top + plot_h}"/>'
    )

    # Grouped bars
    for g_idx, (metric_key, metric_label) in enumerate(metrics):
        g_center = margin_left + (g_idx + 0.5) * group_w
        total_bars_w = n_arms * bar_w + max(0, n_arms - 1) * bar_gap
        start_x = g_center - total_bars_w / 2.0

        for a_idx, arm in enumerate(arms):
            color = ARM_COLORS[a_idx % len(ARM_COLORS)]
            r = arm[metric_key]
            val = r["rate"] if r and r.get("rate") is not None else None
            bx = start_x + a_idx * (bar_w + bar_gap)
            if val is not None:
                bh = max(0.0, min(1.0, val)) * plot_h
                by = margin_top + plot_h - bh
                label_txt = f"{val * 100:.1f}%"
                out.append(
                    f'  <rect x="{bx:.1f}" y="{by:.1f}" width="{bar_w:.1f}" height="{bh:.1f}" '
                    f'rx="3" fill="{color}"/>'
                )
                out.append(
                    f'  <text class="bar-value" x="{bx + bar_w / 2.0:.1f}" y="{by - 6:.1f}" '
                    f'text-anchor="middle">{xml_escape(label_txt)}</text>'
                )
            else:
                by = margin_top + plot_h - 6
                out.append(
                    f'  <text class="bar-value" x="{bx + bar_w / 2.0:.1f}" y="{by:.1f}" '
                    f'text-anchor="middle">N/A</text>'
                )

        out.append(
            f'  <text class="group-label" x="{g_center:.1f}" y="{margin_top + plot_h + 26:.1f}" '
            f'text-anchor="middle">{xml_escape(metric_label)}</text>'
        )

    # Footer
    footer = f"Computed deterministically from {len(inputs)} input file(s); n={agg['total_observations']} verdict observation(s)."
    out.append(f'  <text class="subtitle" x="{margin_left}" y="{height - 18}">{xml_escape(footer)}</text>')
    out.append("</svg>\n")
    return "\n".join(out)


def generate_report(input_path: Path, out_dir: Path) -> dict:
    """Generate summary.md, chart.svg, and report-manifest.json in out_dir from input_path."""
    agg = load_results(Path(input_path))
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    summary_bytes = render_markdown(agg).encode("utf-8")
    chart_bytes = render_svg(agg).encode("utf-8")

    summary_path = out_dir / "summary.md"
    chart_path = out_dir / "chart.svg"
    manifest_path = out_dir / "report-manifest.json"

    write_bytes(summary_path, summary_bytes)
    write_bytes(chart_path, chart_bytes)

    manifest = {
        "schema_version": 1,
        "inputs": agg["inputs"],
        "outputs": [
            {"path": "summary.md", "bytes": len(summary_bytes), "sha256": sha256_bytes(summary_bytes)},
            {"path": "chart.svg", "bytes": len(chart_bytes), "sha256": sha256_bytes(chart_bytes)},
        ],
    }
    write_json(manifest_path, manifest)

    return {
        "out_dir": str(out_dir),
        "summary": str(summary_path),
        "chart": str(chart_path),
        "manifest": str(manifest_path),
        "inputs": len(manifest["inputs"]),
        "outputs": len(manifest["outputs"]),
    }
