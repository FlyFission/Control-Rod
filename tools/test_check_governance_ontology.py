"""Tests for tools/check_governance_ontology.py and CRGO v1.0 artifacts."""

from __future__ import annotations

import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
ROOT = TOOLS_DIR.parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import check_governance_ontology as cgo  # noqa: E402


class GovernanceOntologyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.schema = json.loads(cgo.DEFAULT_SCHEMA.read_text(encoding="utf-8"))
        cls.ontology = json.loads(cgo.DEFAULT_ONTOLOGY.read_text(encoding="utf-8"))

    def test_repo_ontology_and_docs_pass_all_checks(self) -> None:
        errors, summary = cgo.validate_all()
        self.assertEqual(errors, [])
        self.assertIsNotNone(summary)
        assert summary is not None
        self.assertEqual(summary["version"], "1.0.0")
        self.assertEqual(summary["license"], "Apache-2.0")
        self.assertEqual(summary["total_families"], 9)
        self.assertEqual(summary["total_controls"], 36)
        self.assertEqual(sum(summary["by_family"].values()), 36)
        self.assertEqual(sum(summary["by_status"].values()), 36)
        self.assertEqual(sum(summary["by_runtime_mode"].values()), 36)
        for fam_id, count in summary["by_family"].items():
            self.assertEqual(count, 4, f"expected 4 controls in {fam_id}")

    def test_schema_rejects_missing_required_field_and_bad_enum(self) -> None:
        broken = copy.deepcopy(self.ontology)
        del broken["controls"][0]["evidence_artifact"]
        broken["controls"][1]["status"] = "certified-complete"
        broken["controls"][2]["unexpected_key"] = "nope"

        errors = cgo.validate_against_schema(broken, self.schema)
        joined = "\n".join(errors)
        self.assertIn("missing required property 'evidence_artifact'", joined)
        self.assertIn("certified-complete", joined)
        self.assertIn("unexpected property 'unexpected_key'", joined)

    def test_semantics_reject_control_id_family_mismatch_and_duplicates(self) -> None:
        broken = copy.deepcopy(self.ontology)
        broken["controls"][0]["family"] = "CR-CON"
        broken["controls"].append(copy.deepcopy(self.ontology["controls"][1]))

        errors = cgo.check_ontology_semantics(broken)
        joined = "\n".join(errors)
        self.assertIn("does not match family prefix 'CR-CON-'", joined)
        self.assertIn("duplicate control id 'CR-INV-02'", joined)

    def test_forbidden_tier2_and_tier3_sources_rejected_in_lineage(self) -> None:
        forbidden_samples = [
            "OWASP Top 10 for Agentic Applications",
            "ISO/IEC 42001:2023",
            "IEC 61508",
            "ASME NQA-1",
            "IEEE 1012",
            "SOC 2 Type II",
            "IMDA Agentic AI Framework",
            "CoSAI Threat Taxonomy",
            "IAEA NSS-17",
            "ETSI EN 303 645",
        ]
        for sample in forbidden_samples:
            with self.subTest(lineage=sample):
                broken = copy.deepcopy(self.ontology)
                broken["controls"][0]["lineage"].append(sample)
                errors = cgo.check_ontology_semantics(broken)
                self.assertTrue(
                    any("forbidden Tier-2/Tier-3 source" in err for err in errors),
                    f"expected lineage rejection for {sample!r}, got {errors}",
                )

    def test_orientation_rejects_prose_and_values_over_40_chars(self) -> None:
        bad_values = [
            "A" * 41,
            "Ensure all agents follow least privilege across sessions.",
            "Req. 17: maintain quality records",
            "one two three four",
        ]
        for bad in bad_values:
            with self.subTest(orientation_value=bad):
                broken = copy.deepcopy(self.ontology)
                broken["controls"][0]["orientation"]["sp800_53"] = [bad]
                errors = cgo.check_ontology_semantics(broken)
                self.assertTrue(
                    errors,
                    f"expected orientation rejection for {bad!r}",
                )

    def test_unqualified_claims_rejected_in_ontology_fields(self) -> None:
        for field, bad_text in [
            ("objective", "Ensure the system is fully compliant with federal standards."),
            ("status_note", "Control Rod is certified for regulated engineering workloads."),
            ("compliance_disclaimer", "This catalog guarantees tamper-proof security."),
        ]:
            with self.subTest(field=field):
                broken = copy.deepcopy(self.ontology)
                if field == "compliance_disclaimer":
                    broken[field] = bad_text
                else:
                    broken["controls"][0][field] = bad_text
                errors = cgo.check_ontology_semantics(broken)
                self.assertTrue(
                    any("unqualified claim" in err for err in errors),
                    f"expected unqualified claim rejection for {field}: {errors}",
                )

    def test_unqualified_claims_rejected_in_markdown_docs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bad_doc = Path(tmp) / "README.md"
            bad_doc.write_text(
                "Control Rod is compliant with ISO 42001 and runs in a sandbox.\n",
                encoding="utf-8",
            )
            errors = cgo.check_markdown_claims([bad_doc], root=Path(tmp))
            self.assertEqual(len(errors), 2)
            joined = "\n".join(errors)
            self.assertIn("unqualified claim 'compliant'", joined)
            self.assertIn("unqualified claim 'runs in a sandbox'", joined)

            good_doc = Path(tmp) / "GOOD.md"
            good_doc.write_text(
                "Control Rod is not certified and is not compliant with any standard.\n",
                encoding="utf-8",
            )
            self.assertEqual(cgo.check_markdown_claims([good_doc], root=Path(tmp)), [])

    def test_cli_summary_is_deterministic_and_reports_counts(self) -> None:
        cmd = [sys.executable, str(TOOLS_DIR / "check_governance_ontology.py"), "--summary"]
        first = subprocess.run(cmd, capture_output=True, text=True, check=False)
        second = subprocess.run(cmd, capture_output=True, text=True, check=False)
        self.assertEqual(first.returncode, 0, first.stdout + first.stderr)
        self.assertEqual(first.stdout, second.stdout)
        self.assertIn("Families: 9 | Controls: 36", first.stdout)
        self.assertIn("By family:", first.stdout)
        self.assertIn("By 5-state status:", first.stdout)
        self.assertIn("evidenced-runtime:", first.stdout)
        self.assertIn("yours-organizational:", first.stdout)

        json_cmd = cmd + ["--json"]
        json_res = subprocess.run(json_cmd, capture_output=True, text=True, check=False)
        self.assertEqual(json_res.returncode, 0, json_res.stdout + json_res.stderr)
        payload = json.loads(json_res.stdout)
        self.assertEqual(payload["total_controls"], 36)
        self.assertEqual(len(payload["by_family"]), 9)
        self.assertEqual(set(payload["by_status"].keys()), set(cgo.STATUS_ORDER))

    def test_framework_ids_reject_withdrawn_and_hand_typed_pointers(self) -> None:
        frameworks = cgo.load_frameworks()
        self.assertEqual(cgo.check_framework_ids(self.ontology, frameworks), [])
        bad = copy.deepcopy(self.ontology)
        first = bad["controls"][0]["orientation"]
        first["sp800_53"] = ["DM-2"] + first["sp800_53"]  # Rev. 4 privacy control, gone in Rev. 5
        first["ai_rmf"] = ["GOVERN 9.9"]
        bad["controls"][1]["orientation"]["sp800_171r3"] = ["03.13.02"]  # withdrawn in Rev. 3
        errors = "\n".join(cgo.check_framework_ids(bad, frameworks))
        self.assertIn("'DM-2' is not an active SP 800-53 Rev. 5 control", errors)
        self.assertIn("'GOVERN 9.9' is not an AI RMF 1.0 subcategory", errors)
        self.assertIn(f"{bad['controls'][1]['id']}: sp800_171r3", errors)

    def test_derived_171_follows_the_official_mapping(self) -> None:
        frameworks = cgo.load_frameworks()
        # 03.03.08 (Protection of Audit Information) maps to AU-9 and its enhancements.
        self.assertIn("03.03.08", cgo.derive_sp800_171r3(["AU-9"], frameworks))
        self.assertEqual(cgo.derive_sp800_171r3([], frameworks), [])

    def test_write_derived_fixes_pointers_and_keeps_layout(self) -> None:
        text = cgo.DEFAULT_ONTOLOGY.read_text(encoding="utf-8")
        cid = self.ontology["controls"][0]["id"]
        derived = self.ontology["controls"][0]["orientation"]["sp800_171r3"]
        broken = text.replace(f'"sp800_171r3": {json.dumps(derived)}', '"sp800_171r3": ["03.13.02"]', 1)
        self.assertNotEqual(broken, text)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "ontology.json"
            path.write_text(broken, encoding="utf-8")
            self.assertEqual(cgo.write_derived(path, cgo.load_frameworks()), 1)
            self.assertEqual(path.read_text(encoding="utf-8"), text, f"{cid} rewritten in place, nothing else moved")
            self.assertEqual(cgo.write_derived(path, cgo.load_frameworks()), 0)


if __name__ == "__main__":
    unittest.main()
