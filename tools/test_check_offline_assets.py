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

    def assert_fails(self, text, expect):
        code, out = self.run_dist({"assets/a.js": text})
        self.assertEqual(code, 1, out)
        self.assertIn(expect, out)

    def test_lookalike_hosts_fail(self):
        self.assert_fails('f("http://example.com.evil.test/a")', "example.com.evil.test")
        self.assert_fails('f("https://leafletjs.com.evil.io/t.png")', "leafletjs.com.evil.io")
        self.assert_fails('f("https://github.com/obra/superpowers-evil/x")', "superpowers-evil")
        self.assert_fails('f("http://www.w3.org.evil.test/x")', "w3.org.evil.test")

    def test_subdomain_template_fails(self):
        self.assert_fails('L("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png")', "{s}.tile.openstreetmap.org")

    def test_protocol_relative_url_fails(self):
        self.assert_fails('f("//tile.openstreetmap.org/a.png")', "//tile.openstreetmap.org/a.png")
        self.assert_fails("a{background:url(//fonts.example.com/x.woff2)}", "//fonts.example.com/x.woff2")

    def test_comments_and_regex_slashes_are_not_urls(self):
        code, out = self.run_dist({"a.js": "var a=1;// note about x.y\nvar b=/a//b/;"})
        self.assertEqual(code, 0, out)

    def test_template_host_fails(self):
        self.assert_fails("fetch(`http://${h}/t/{z}.png`)", "http://${h}/t/{z}.png")
        self.assert_fails("fetch(`http://${e}/t.png`)", "http://${e}/t.png")

    def test_allowlisted_dummy_base_and_prefix_with_path_pass(self):
        code, out = self.run_dist({"a.js": 'new URL(e,"https://x.invalid/"); new URL(e,"http://example.com");'
                                           'f("https://react.dev/errors/418"); f("https://react.dev/errors/?args[]=1");'
                                           "u=`http://${e}`;"})
        self.assertEqual(code, 0, out)

    def test_protocol_relative_url_at_start_of_text_fails(self):
        self.assert_fails("//tile.openstreetmap.org/a.png", "//tile.openstreetmap.org/a.png")

    def test_later_srcset_and_image_set_entries_fail(self):
        self.assert_fails('<img srcset="a.png 1x, //h.example/b.png 2x">', "//h.example/b.png")
        self.assert_fails('x="a,//h.example/x"', "//h.example/x")
        self.assert_fails("a{background:image-set(url(a.png) 1x, url(//h.example/b.png) 2x)}", "//h.example/b.png")

    def test_placeholder_hosts_fail(self):
        self.assert_fails('f("//${h}/x")', "//${h}/x")
        self.assert_fails('L("//{s}.tile.example/{z}.png")', "//{s}.tile.example/{z}.png")

    def test_json_escaped_slashes_fail(self):
        self.assert_fails('{"u":"https:\\/\\/evil.io/x"}', "https://evil.io")
        self.assert_fails('{"u":"\\/\\/evil.io/x"}', "//evil.io")

    def test_comment_text_with_a_host_is_reported_but_plain_comments_pass(self):
        # A surviving comment that names a host is treated as a URL; excuse a real one with an exact entry.
        self.assert_fails("x = //h.example/x", "//h.example/x")
        code, out = self.run_dist({"a.js": "var a=1; // plain note\nvar b=a//2;"})
        self.assertEqual(code, 0, out)

    def test_websocket_urls_fail(self):
        self.assert_fails('new WebSocket("wss://evil.example/socket")', "wss://evil.example/socket")
        self.assert_fails('new WebSocket("ws://evil.example/socket")', "ws://evil.example/socket")
        code, out = self.run_dist({"a.js": 'new WebSocket("ws://localhost:3000/s"); new WebSocket("wss://127.0.0.1/s");'})
        self.assertEqual(code, 0, out)

    def test_userinfo_does_not_hide_the_host(self):
        self.assert_fails('f("http://localhost@evil.example/t.png")', "evil.example/t.png")
        self.assert_fails('f("http://127.0.0.1:80@evil.example/")', "evil.example")
        self.assert_fails('f("http://LOCALHOST@evil.example/")', "evil.example")
        self.assert_fails('f("//localhost@evil.example/x")', "evil.example/x")
        self.assert_fails('f("wss://user:pw@evil.example/x")', "evil.example/x")

    def test_ipv6_literal_hosts_fail(self):
        self.assert_fails('f("https://[2001:db8::1]/x")', "[2001:db8::1]")
        self.assert_fails('f("//[2001:db8::1]:8080/x")', "[2001:db8::1]")
        # Loopback is local, as localhost and 127.0.0.1 are.
        code, out = self.run_dist({"a.js": 'f("http://[::1]:3000/x");'})
        self.assertEqual(code, 0, out)

    def test_single_slash_scheme_fails(self):
        self.assert_fails('f("https:/evil.example/x")', "evil.example/x")
        self.assert_fails('f("http:/evil.example")', "evil.example")

    def test_missing_dist_is_an_error(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = main(["--dist", "/nonexistent/dist-dir"])
        self.assertEqual(code, 2)
        self.assertIn("/nonexistent/dist-dir", out.getvalue())


if __name__ == "__main__":
    unittest.main()
