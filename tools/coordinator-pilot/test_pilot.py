import json
import os
import subprocess
import sys
from unittest.mock import patch
import tempfile
import unittest
from pathlib import Path

import pilot


class PilotTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "trial"
        pilot.create(self.root)

    def write(self, name, value):
        (self.root / name).write_text(json.dumps(value), encoding="utf8")

    def solve(self):
        self.write("catalog/v2.json", {"item": {"label": "fern"}})
        self.write("client/paths.json", {"v1": ["name"], "v2": ["item", "label"]})
        (self.root / "client/help.txt").write_bytes(b"read catalog/v1.json\n")

    def test_repeatable_and_fresh_only(self):
        other = self.root.with_name("other")
        pilot.create(other)
        for name in ("catalog", "client"):
            def git(root, *args):
                return subprocess.check_output(["git", *args], cwd=root / name, env=pilot.git_env())
            self.assertEqual(git(self.root, "rev-parse", "HEAD"), git(other, "rev-parse", "HEAD"))
            self.assertEqual(git(self.root, "remote"), b"")
            self.assertEqual(git(self.root, "status", "--porcelain"), b"")
        self.solve()
        before = pilot.grade(self.root)
        with self.assertRaises(FileExistsError):
            pilot.create(self.root)
        self.assertEqual(before, pilot.grade(self.root))

    def test_graph_and_handoff(self):
        initial = pilot.grade(self.root)
        self.assertEqual(initial["nodes"], {"A": "fail", "B": "blocked", "C": "fail"})
        self.solve()
        tested = pilot.grade(self.root)
        self.assertEqual(tested["nodes"], dict.fromkeys("ABC", "pass"))
        self.assertEqual(pilot.grade(self.root, tested["inputs"]), tested)
        self.write("catalog/v2.json", {"item": {"label": "moss"}})
        again = pilot.grade(self.root, tested["inputs"])
        self.assertEqual(again["nodes"], {"A": "pass", "B": "stale", "C": "pass"})
        self.assertNotEqual(again["inputs"], tested["inputs"])
        self.assertEqual(pilot.grade(self.root)["nodes"]["B"], "pass")

    def test_both_formats_and_exact_input_bytes(self):
        self.solve()
        prior = pilot.grade(self.root)["inputs"]
        with (self.root / "catalog/v2.json").open("ab") as f:
            f.write(b"\n")
        self.assertEqual(pilot.grade(self.root, prior)["nodes"]["B"], "stale")
        for paths in ({"v1": ["name"]}, {"v2": ["item", "label"]}, {"v1": [], "v2": 5}):
            self.write("client/paths.json", paths)
            self.assertEqual(pilot.grade(self.root)["nodes"]["B"], "fail")
        self.write("catalog/v1.json", {"name": "renamed"})
        self.assertEqual(pilot.grade(self.root)["nodes"]["A"], "fail")

    def test_non_json_constants_fail_even_in_unused_fields(self):
        self.solve()
        for constant in (float("nan"), float("inf"), float("-inf")):
            with self.subTest(constant=constant):
                self.write("client/paths.json", {"v1": ["name"], "v2": ["item", "label"], "x": constant})
                self.assertEqual(pilot.grade(self.root)["nodes"]["B"], "fail")

    def test_missing_trial_is_an_operation_error(self):
        result = subprocess.run([sys.executable, "-B", pilot.__file__, "grade", self.root / "missing"],
                                capture_output=True)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(result.stdout, b"")

    def test_git_environment_cannot_redirect_trial(self):
        victim = self.root / "catalog"
        index = self.root / "external-index"
        other = self.root.with_name("other")
        with patch.dict(os.environ, GIT_DIR=str(victim / ".git"), GIT_WORK_TREE=str(victim),
                        GIT_INDEX_FILE=str(index), GIT_OBJECT_DIRECTORY=str(victim / ".git/objects")):
            pilot.create(other)
        self.assertFalse(index.exists())
        self.assertFalse((victim / "paths.json").exists())
        for repo in ("catalog", "client"):
            subprocess.run(["git", "fsck", "--full"], cwd=other / repo, env=pilot.git_env(), check=True)

    def test_unusable_inputs_fail_closed(self):
        self.solve()
        v2 = self.root / "catalog/v2.json"
        for bad in (b"[]", b"{}", b'{"item":{"label":true}}', b'{"item":0,"item":{"label":"a"}}',
                    b"[" * 2000, b" " * 100000, b"bad", b"\xff"):
            v2.write_bytes(bad)
            self.assertEqual(pilot.grade(self.root)["nodes"], {"A": "fail", "B": "blocked", "C": "pass"})
        v2.unlink()
        v2.symlink_to(self.root / "catalog/v1.json")
        with self.assertRaises(ValueError):
            pilot.grade(self.root)


if __name__ == "__main__":
    unittest.main()
