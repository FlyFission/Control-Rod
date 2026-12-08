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

    def test_a_case_without_tests_still_passes(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(check({"cases": [BASE]}, pathlib.Path(d)), [])
