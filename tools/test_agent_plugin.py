"""Keep the agent plugin (plugins/controlrod/) honest about the command it drives.

The plugin ships two skill files, a manifest per agent host (Claude Code, Codex), and a
Cursor rule file. Nothing runs them in CI, so the ways they can go stale are checked here:

1. The Claude Code and Codex manifests agree, and both marketplace files point at the
   plugin folder.
2. Each skill folder has a SKILL.md whose frontmatter name matches the folder.
3. Every `--flag` a skill or Cursor rule passes to `controlrod check` is a flag the command
   defines, and every `controlrod <subcommand>` it names is one the command has. Both lists
   are read from daemon/cmd/controlrod/main.go, so a renamed flag fails this test instead of
   failing in someone's agent session.
4. Every JSON field the check skill or Cursor rule tells the agent to read from the result is
   a `json` tag on the CheckResult struct in daemon/internal/runner/check.go.
5. The Cursor rule file has valid YAML frontmatter (`description`, `globs`, `alwaysApply: false`),
   valid commands/flags, and no hardcoded secrets or external URLs.

Pattern note: docs/patterns/portal-ai-plugins.md, rows 11 and 12.
"""

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLUGIN = ROOT / "plugins" / "controlrod"
CURSOR_RULE = PLUGIN / ".cursor" / "rules" / "controlrod-check.mdc"
MAIN_GO = ROOT / "daemon" / "cmd" / "controlrod" / "main.go"
CHECK_GO = ROOT / "daemon" / "internal" / "runner" / "check.go"

# Result fields the check skill names in backticks when it tells the agent what to report.
RESULT_FIELDS = (
    "outcome",
    "findings",
    "checker_runtime",
    "base_sha",
    "head_sha",
    "error",
    "attestation_note",
)

FLAG_DEF = re.compile(r'fs\.(?:String|Bool|Int|Duration)\("([a-z][a-z-]*)"')
SUBCOMMAND_DEF = re.compile(r'^\tcase "([a-z][a-z-]*)":', re.MULTILINE)
FLAG_USE = re.compile(r"(?<![\w-])--([a-z][a-z-]*)")
SUBCOMMAND_USE = re.compile(r"`?controlrod ([a-z][a-z-]*)")
FRONTMATTER = re.compile(r"\A---\n(.*?)\n---\n", re.DOTALL)
EXTERNAL_URL = re.compile(r"https?://", re.IGNORECASE)
SECRET_PATTERN = re.compile(
    r"(?:"
    r"sk-[A-Za-z0-9_-]{16,}"
    r"|gh[pousr]_[A-Za-z0-9]{20,}"
    r"|github_pat_[A-Za-z0-9_]{20,}"
    r"|AKIA[0-9A-Z]{16}"
    r"|xox[baprs]-[A-Za-z0-9-]{10,}"
    r"|AIza[0-9A-Za-z_-]{20,}"
    r"|-----BEGIN [A-Z ]*PRIVATE KEY-----"
    r"|Bearer\s+[A-Za-z0-9._-]{16,}"
    r")"
)

# Flags a skill mentions that belong to another command, each with the reason it is there.
OTHER_COMMAND_FLAGS = {
    "fix": "`controlrod doctor --fix`, named in the doctor skill as a command it never runs",
    "short": "`git status --short`",
    "show-toplevel": "`git rev-parse --show-toplevel`",
}
# Subcommands of the launcher in scripts/cr.mjs, named as commands the skills never run.
LAUNCHER_SUBCOMMANDS = {"doctor"}


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def check_flags() -> set[str]:
    """Flags of `controlrod check`: the flag set built in runCheckCLIWith."""
    source = MAIN_GO.read_text(encoding="utf-8")
    start = source.index("func runCheckCLIWith(")
    end = source.index("fs.Parse(args)", start)
    return set(FLAG_DEF.findall(source[start:end]))


def subcommands() -> set[str]:
    source = MAIN_GO.read_text(encoding="utf-8")
    start = source.index("func main()")
    end = source.index("\n}\n", start)
    return set(SUBCOMMAND_DEF.findall(source[start:end]))


def result_json_fields() -> set[str]:
    """JSON field names of the CheckResult struct that `controlrod check --output json` prints."""
    source = CHECK_GO.read_text(encoding="utf-8")
    start = source.index("type CheckResult struct {")
    end = source.index("\n}\n", start)
    return set(re.findall(r'`json:"([a-z_]+)', source[start:end]))


def skills() -> dict[str, str]:
    return {p.parent.name: p.read_text(encoding="utf-8") for p in sorted(PLUGIN.glob("skills/*/SKILL.md"))}


class Manifests(unittest.TestCase):
    def test_hosts_agree(self):
        claude = load(PLUGIN / ".claude-plugin" / "plugin.json")
        codex = load(PLUGIN / ".codex-plugin" / "plugin.json")
        for field in ("name", "version", "description", "license", "repository", "skills"):
            self.assertEqual(claude[field], codex[field], field)
        self.assertEqual(claude["license"], "Apache-2.0")

    def test_marketplaces_point_at_the_plugin(self):
        name = load(PLUGIN / ".claude-plugin" / "plugin.json")["name"]
        claude = load(ROOT / ".claude-plugin" / "marketplace.json")
        codex = load(ROOT / ".agents" / "plugins" / "marketplace.json")
        self.assertEqual(claude["name"], codex["name"])
        (claude_entry,) = claude["plugins"]
        (codex_entry,) = codex["plugins"]
        self.assertEqual(claude_entry["name"], name)
        self.assertEqual(codex_entry["name"], name)
        for source in (claude_entry["source"], codex_entry["source"]["path"]):
            self.assertTrue(source.startswith("./"), source)
            self.assertEqual((ROOT / source).resolve(), PLUGIN.resolve())

    def test_marketplace_version_matches(self):
        version = load(PLUGIN / ".claude-plugin" / "plugin.json")["version"]
        (entry,) = load(ROOT / ".claude-plugin" / "marketplace.json")["plugins"]
        self.assertEqual(entry["version"], version)


class Skills(unittest.TestCase):
    def test_each_skill_is_named_for_its_folder(self):
        found = skills()
        self.assertEqual(set(found), {"check", "doctor"})
        for folder, text in found.items():
            match = FRONTMATTER.match(text)
            self.assertIsNotNone(match, folder)
            fields = dict(line.split(": ", 1) for line in match.group(1).splitlines())
            self.assertEqual(fields["name"], folder)
            self.assertGreater(len(fields["description"]), 40, folder)

    def test_the_command_reader_finds_the_real_lists(self):
        # Guards the two parsers above: if main.go is restructured so they read nothing,
        # the tests below would pass on empty sets.
        self.assertLessEqual({"author-runtime", "base", "criteria-ref", "output"}, check_flags())
        self.assertLessEqual({"check", "runtimes", "version"}, subcommands())

    def test_skills_name_only_flags_the_check_command_has(self):
        known = check_flags()
        for folder, text in skills().items():
            for flag in set(FLAG_USE.findall(text)):
                if flag in OTHER_COMMAND_FLAGS:
                    continue
                self.assertIn(flag, known, f"{folder}: --{flag} is not a `controlrod check` flag")

    def test_skills_name_only_subcommands_the_command_has(self):
        known = subcommands() | LAUNCHER_SUBCOMMANDS
        for folder, text in skills().items():
            for sub in set(SUBCOMMAND_USE.findall(text)):
                self.assertIn(sub, known, f"{folder}: `controlrod {sub}` is not a command")

    def test_result_fields_the_check_skill_reports_exist_in_the_json(self):
        text = skills()["check"]
        known = result_json_fields()
        self.assertLessEqual({"outcome", "findings", "error"}, known)  # the reader found the struct
        for field in RESULT_FIELDS:
            self.assertIn(f"`{field}`", text, f"check skill no longer names `{field}`; update RESULT_FIELDS")
            self.assertIn(field, known, f"`{field}` is not a CheckResult json field")

    def test_the_check_skill_separates_a_verdict_from_an_error_with_no_outcome(self):
        # The split rests on runCheckCLIWith returning 1 with nothing on stdout when the result
        # has no outcome; if that code changes, this wording has to be re-read against it.
        source = MAIN_GO.read_text(encoding="utf-8")
        self.assertRegex(source, r'if res\.Outcome == "" \{\s+fmt\.Fprintln\(stderr, err\.Error\(\)\)\s+return 1')
        text = skills()["check"]
        self.assertIn("no `outcome`", text)
        self.assertIn("retry", text)

    def test_the_doctor_skill_runs_nothing_that_changes_state(self):
        text = skills()["doctor"]
        blocks = re.findall(r"```bash\n(.*?)```", text, re.DOTALL)
        commands = [line.strip() for block in blocks for line in block.splitlines() if line.strip()]
        allowed = (
            "controlrod version",
            "controlrod runtimes",
            "git rev-parse --show-toplevel",
            "git status --short",
        )
        self.assertEqual(sorted(commands), sorted(allowed))


class CursorRules(unittest.TestCase):
    def _read_rule(self) -> str:
        self.assertTrue(CURSOR_RULE.is_file(), f"missing Cursor rule: {CURSOR_RULE}")
        return CURSOR_RULE.read_text(encoding="utf-8")

    def test_cursor_rule_frontmatter(self):
        text = self._read_rule()
        match = FRONTMATTER.match(text)
        self.assertIsNotNone(match, "Cursor rule must start with YAML frontmatter")
        fields = {}
        for line in match.group(1).splitlines():
            key, sep, value = line.partition(":")
            self.assertEqual(sep, ":", f"malformed frontmatter line: {line!r}")
            fields[key.strip()] = value.strip()
        self.assertIn("description", fields)
        self.assertGreater(len(fields["description"]), 40)
        self.assertIn("globs", fields)
        self.assertEqual(fields.get("alwaysApply"), "false")

    def test_cursor_rule_names_only_valid_commands_and_flags(self):
        text = self._read_rule()
        known_subs = subcommands() | LAUNCHER_SUBCOMMANDS
        referenced_subs = set(SUBCOMMAND_USE.findall(text))
        self.assertLessEqual({"check", "runtimes", "version"}, referenced_subs)
        for sub in referenced_subs:
            self.assertIn(sub, known_subs, f"Cursor rule: `controlrod {sub}` is not a command")

        known_flags = check_flags()
        for flag in set(FLAG_USE.findall(text)):
            if flag in OTHER_COMMAND_FLAGS:
                continue
            self.assertIn(flag, known_flags, f"Cursor rule: --{flag} is not a `controlrod check` flag")

    def test_cursor_rule_reports_valid_result_fields(self):
        text = self._read_rule()
        known = result_json_fields()
        for field in RESULT_FIELDS:
            self.assertIn(f"`{field}`", text, f"Cursor rule does not name `{field}`")
            self.assertIn(field, known, f"`{field}` is not a CheckResult json field")
        self.assertIn("no `outcome`", text)
        self.assertIn("retry", text)

    def test_cursor_rule_has_no_hardcoded_secrets_or_external_urls(self):
        text = self._read_rule()
        self.assertIsNone(EXTERNAL_URL.search(text), "Cursor rule must not contain external URLs")
        self.assertIsNone(SECRET_PATTERN.search(text), "Cursor rule must not contain hardcoded secrets")


if __name__ == "__main__":
    unittest.main()
