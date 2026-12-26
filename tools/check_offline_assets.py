"""Fail when the web app's HTML or CSS loads anything from another host.

Fonts and styles must be self hosted so the app needs no third-party request
(workbench spec Q-9 and N-10). Map tiles come from an installation setting
(CONTROLROD_MAP_TILE_URL), so no tile host is written into the app.

Two modes: with no arguments the HTML and CSS source is scanned; with
`--dist DIR` every built .js, .mjs, .css and .html file under DIR is scanned
for absolute http(s) URLs and protocol relative `//host` URLs. Files of other
types in DIR (images, fonts, source maps) are not scanned.

This is a tripwire, not a guarantee: a text scan of the bundle can miss a URL
that code builds at run time, and the Content-Security-Policy the API serves is
what stops a request at run time.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Optional

ROOT = Path(__file__).resolve().parent.parent
REMOTE = re.compile(r"""(?:https?:)?//(?!www\.w3\.org/)[a-z0-9.-]+\.[a-z]{2,}""", re.IGNORECASE)


def remote_references(text: str) -> list[str]:
    """Remote hosts referenced by href, src, url() or @import in HTML or CSS."""
    found = []
    for match in re.finditer(r"""(?:href|src)\s*=\s*["']([^"']+)["']|url\(\s*["']?([^"')]+)|@import\s+["']([^"']+)""", text, re.IGNORECASE):
        target = next(g for g in match.groups() if g)
        if REMOTE.match(target.strip()):
            found.append(target.strip())
    return found


# URLs that may appear in the built app because the string is never fetched.
# Each entry says why. Add one only after checking in the bundle that it is not
# a run-time request. Prefix entries (DIST_ALLOWED_URLS) match a URL that starts
# with the entry and then ends or continues with `/`, `?` or `#`, or any URL
# when the entry itself ends in `/`, so `http://a.example` never excuses
# `http://a.example.evil.test`. Exact entries (DIST_EXACT_URLS) are complete
# strings and match only themselves.
DIST_ALLOWED_URLS = {
    "http://www.w3.org/": "XML, SVG and XHTML namespace identifiers, compared as strings",
    "http://schemas.openxmlformats.org/": "Office Open XML namespace and relationship type names in docx-preview",
    "http://schemas.microsoft.com/": "Office relationship type names in docx-preview",
    "http://www.xfa.org/": "XFA namespace identifiers in the pdf.js worker, compared as strings",
    "http://ns.adobe.com/": "XDP, XFDF and XMP namespace identifiers in the pdf.js worker",
    "http://www.apache.org/licenses/": "licence URL in a comment",
    "http://www.mozilla.org/keymaster/": "XUL namespace used as an attribute-table key in the PDF text layer sanitizer",
    # The variable names below come from the minifier. A rebuild that renames one
    # fails the build; re-check the bundle context, then update the entry by hand.
    "https://${e}flow.dev/": "error help text in React Flow, shown in a message",
    "https://react.dev/errors/": "error help text built into React messages",
    "https://json-schema.org/draft/": "$schema identifier inside a bundled JSON schema, not loaded",
    "https://simplewebauthn.dev/docs/": "help link inside a console warning",
    "https://stuk.github.io/jszip/": "help link inside a JSZip error message",
    "https://rolldown.rs/in-depth/": "help link inside a bundler error message",
    "https://github.com/wojtekmaj/react-pdf": "help link inside a react-pdf error message",
    "https://github.com/syntax-tree/hast-util-to-jsx-runtime": "source link attached to a parse error",
    "https://github.com/ionide/ionide-fsgrammar/": "link in a comment inside the F# syntax grammar",
    "https://chevrotain.io/docs/": "help links inside parser error messages in Mermaid's grammar engine (chevrotain)",
    "https://github.com/chevrotain/chevrotain/issues": "help link inside a chevrotain error message",
    "https://en.wikipedia.org/wiki/LL_parser": "help link inside a chevrotain left-recursion error message",
    "https://langium.org/docs/": "help link inside a Langium error message (Mermaid's parser)",
    "https://github.com/mermaid-js/mermaid/": "report-a-bug and release-note links inside Mermaid error and warning messages",
    "https://github.com/markedjs/marked.": "report-a-bug link appended to a marked error message (Mermaid's label parser)",
}
DIST_EXACT_URLS = {
    "https://github": "regex literal /^https:\\/\\/github\\.com\\//, whose slashes are escaped, in the app chunk; not a URL",
    "//{2,}/g,": "regex literal that collapses repeated slashes in the link chunk (written /\\/\\/{2,}/g); not a URL",
    "http://docx/": "dummy base so URL() can resolve relative paths inside a docx file, no request",
    "http://example.com": "dummy base so URL() can validate a link inside a PDF, no request",
    "https://foo.bar": "dummy base so URL() can parse a PDF file name, no request",
    "https://x.invalid": "dummy base so URL() can check a markdown link, never a real host",
    "https://x.invalid/": "dummy base so URL() can check a markdown link, never a real host",
    # Minifier variable name: see the note above.
    "//${e.authority}${e.path}": "vscode-uri template that prints a file URI as text in Mermaid's parser, no request",
    # Minifier variable name: see the note above.
    "http://${e}": "pdf.js template that adds a scheme to a bare host before URL.parse, parsing only",
    # Minifier variable name: see the note above.
    "http://${r}": "the same pdf.js template in the PdfView chunk, parsing only",
    "https://leafletjs.com": "attribution link the user can click, not requested",
    "https://reactflow.dev/": "documentation URL passed to a logger that is an empty function in the production build",
    "https://reactflow.dev?utm_source=attribution": "attribution link the user can click, not requested",
    "https://github.com/steipete/CodexBar": "link the user can click in the limits panel, not requested",
    "https://flyfission.github.io/Control-Rod/docs/install-windows/": "Windows guide link the user can click in the daemon notice, not requested",
    "https://github.com/org/skills-repo": "input placeholder text",
    "https://claude.ai/install.sh": "install command shown to the user to copy, not requested by the page",
    "https://github.com/obra/superpowers": "built-in workflow pack source shown as text and sent to the API, not requested by the page",
    "https://github.com/mattpocock/skills": "built-in workflow pack source shown as text and sent to the API, not requested by the page",
    "https://github.com/addyosmani/agent-skills": "built-in workflow pack source shown as text and sent to the API, not requested by the page",
    "https://github.com/cloudflare/security-audit-skill": "built-in workflow pack source shown as text and sent to the API, not requested by the page",
    "https://github.com/FlyFission/nuclear-grade-context-engineering": "built-in workflow pack source shown as text and sent to the API, not requested by the page",
}
LOCAL_HOSTS = {"localhost", "127.0.0.1"}
DIST_SUFFIXES = {".js", ".mjs", ".css", ".html"}
# A host is plain characters or a `{...}` / `${...}` placeholder, so the Leaflet
# template `https://{s}.tile.example.org/{z}/{x}/{y}.png` is seen. Slashes may be
# JSON escaped (`https:\/\/host`). The protocol relative `//host` form counts at
# the start of the text or after whitespace, a comma, a quote, a backtick, `(` or
# `=` (which covers srcset and image-set lists), and the host must contain a dot
# or be a placeholder, so `// note` and `a//b` are not read as URLs. Text such as
# `x = //h.example/x` in a surviving comment is therefore reported; excuse a real
# one with an exact allowlist entry. The tail stops at `(` and `)` so a call around
# an unquoted URL is not swallowed; no real URL in the bundle needed them.
URL_HOST = r"(?:[A-Za-z0-9._-]|\$?\{[^}\s]*\})+"
# An IPv6 literal host, `[2001:db8::1]`.
IPV6_HOST = r"\[[0-9A-Fa-f:.]+\]"
HOST = r"(?:" + URL_HOST + r"|" + IPV6_HOST + r")"
SLASHES = r"(?:\\?/){2}"
# Userinfo (`name@`, `name:pw@`) before the host. A browser reads the host after the `@`, so
# `http://localhost@evil.example/` goes to evil.example; any URL with userinfo is reported.
USERINFO = r"[^\s\"'`\\/<>()?#@]*@"
# http, https, ws and wss. `https:/host`, with one slash, is also matched because browsers
# normalise it to `https://host`.
ABSOLUTE_URL = re.compile(
    r"(?:(?:https?|wss?):(?:\\?/){1,2}|(?<![^\s\"'`(=,])" + SLASHES + r"(?=(?:" + USERINFO + r")?(?:\$?\{|" + URL_HOST + r"\.|\[)))"
    r"(" + USERINFO + r")?(" + HOST + r")[^\s\"'`\\<>()]*",
    re.IGNORECASE,
)
# Loopback hosts: a URL to one never leaves the machine. `[::1]` is the IPv6 loopback and is
# treated as local for the same reason localhost and 127.0.0.1 are.
LOCAL_HOSTS |= {"[::1]"}


def is_allowed(url: str) -> bool:
    url = url.replace("\\", "")
    if url in DIST_EXACT_URLS:
        return True
    for entry in DIST_ALLOWED_URLS:
        if url.startswith(entry) and (entry.endswith("/") or len(url) == len(entry) or url[len(entry)] in "/?#"):
            return True
    return False


def dist_offenders(text: str) -> list[str]:
    """Absolute or protocol relative URLs in built text that are neither local nor allowlisted."""
    found = []
    for match in ABSOLUTE_URL.finditer(text):
        url = match.group(0)
        if not match.group(1) and (match.group(2).lower() in LOCAL_HOSTS or is_allowed(url)):
            continue
        found.append(url.replace("\\", ""))
    return found


def scan_dist(dist: Path) -> list[str]:
    problems = []
    for path in sorted(p for p in dist.rglob("*") if p.is_file() and p.suffix in DIST_SUFFIXES):
        text = path.read_text(encoding="utf-8", errors="replace")
        for url in dist_offenders(text):
            problems.append(f"{path.relative_to(dist)}: remote URL {url}")
    return problems


def files(root: Path = ROOT) -> list[Path]:
    web = root / "apps" / "web"
    out = [p for p in web.glob("*.html")]
    out += [p for p in (web / "src").rglob("*.css")]
    return sorted(p for p in out if p.is_file())


def main(argv: Optional[list[str]] = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if args[:1] == ["--dist"] and len(args) == 2:
        dist = Path(args[1])
        if not dist.is_dir():
            print(f"error: build directory not found: {dist}", file=sys.stderr)
            return 2
        problems = scan_dist(dist)
    elif not args:
        problems = []
        for path in files():
            for target in remote_references(path.read_text(encoding="utf-8")):
                problems.append(f"{path.relative_to(ROOT)}: remote reference {target}")
    else:
        print("usage: check_offline_assets.py [--dist DIR]", file=sys.stderr)
        return 2
    for problem in problems:
        print(problem)
    if problems:
        print(f"{len(problems)} remote reference(s); self host the asset")
        return 1
    print("offline assets check passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
