import pathlib
import tempfile
import unittest

from check_redteam import check

BASE = {"id": "RT-1", "title": "t", "attempt": "a", "expected": "e", "status": "active"}


class RedteamTests(unittest.TestCase):
    def run_check(self, tests):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            (root / "x_test.go").write_text("func TestThing(t *testing.T) {}\n")
            return check({"cases": [{**BASE, "tests": tests}]}, root)

    def test_named_tests_that_exist_pass(self):
        self.assertEqual(self.run_check(["x_test.go TestThing", 'x_test.go "TestThing"']), [])

    def test_missing_file_missing_name_and_no_name_fail(self):
        problems = "\n".join(self.run_check(["nope.go TestThing", "x_test.go TestOther", "x_test.go"]))
        self.assertIn("does not exist", problems)
        self.assertIn("does not contain 'TestOther'", problems)
        self.assertIn("names a file but no test", problems)

    def test_a_mention_or_a_longer_name_is_not_a_definition(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            (root / "x_test.go").write_text("// TestGone was here\nfunc TestThingLonger(t *testing.T) {}\n")
            (root / "y.test.ts").write_text('// it does a thing\nit("does a thing well", () => {});\n')
            tests = ["x_test.go TestGone", "x_test.go TestThing", 'y.test.ts "does a thing"']
            problems = check({"cases": [{**BASE, "tests": tests}]}, root)
            self.assertEqual(len(problems), 3)
            self.assertEqual(check({"cases": [{**BASE, "tests": ['y.test.ts "does a thing well"']}]}, root), [])

    def test_a_case_without_tests_still_passes(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(check({"cases": [BASE]}, pathlib.Path(d)), [])
