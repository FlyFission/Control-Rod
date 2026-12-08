import contextlib
import io
import tempfile
import unittest
from pathlib import Path

from check_offline_assets import main, remote_references


class OfflineAssetsTests(unittest.TestCase):
    def test_finds_remote_stylesheets_fonts_and_imports(self):
        html = '<link rel="stylesheet" href="https://fonts.example.com/css2?family=X" />'
        css = '@import "https://cdn.example.com/a.css"; src: url(//fonts.example.com/x.woff2);'
        self.assertEqual(len(remote_references(html)), 1)
        self.assertEqual(len(remote_references(css)), 2)

    def test_allows_local_paths_and_svg_namespace(self):
        text = ('<link rel="preload" href="/fonts/InterVariable.woff2" />'
                'src: url("/fonts/a.woff2"); <svg xmlns="http://www.w3.org/2000/svg"></svg>')
        self.assertEqual(remote_references(text), [])


class DistScanTests(unittest.TestCase):
    def run_dist(self, files):
        with tempfile.TemporaryDirectory() as tmp:
            for name, text in files.items():
                path = Path(tmp) / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(text, encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                code = main(["--dist", tmp])
        return code, out.getvalue()

    def test_bundle_with_tile_url_fails_and_names_the_file(self):
        code, out = self.run_dist({"assets/map.js": 'const t="https://tile.openstreetmap.org/{z}/{x}/{y}.png";'})
        self.assertEqual(code, 1)
        self.assertIn("assets/map.js", out)
        self.assertIn("https://tile.openstreetmap.org/", out)

    def test_allowlisted_namespace_url_passes(self):
        code, out = self.run_dist({"assets/app.js": 'const ns="http://www.w3.org/2000/svg";'})
        self.assertEqual(code, 0, out)

    def test_local_hosts_pass(self):
        code, out = self.run_dist({"a.mjs": 'f("http://localhost:3000/x"); f("http://127.0.0.1:8080/y");'})
        self.assertEqual(code, 0, out)

    def test_clean_bundle_passes(self):
        code, out = self.run_dist({"index.html": '<script src="/assets/a.js"></script>', "assets/a.css": "a{color:red}"})
        self.assertEqual(code, 0, out)

    def test_missing_dist_is_an_error(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = main(["--dist", "/nonexistent/dist-dir"])
        self.assertEqual(code, 2)
        self.assertIn("/nonexistent/dist-dir", out.getvalue())


if __name__ == "__main__":
    unittest.main()
