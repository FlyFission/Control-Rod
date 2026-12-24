// How a repository checks itself: the test, lint, type-check and build commands its own files name,
// found so the author can run them before finishing and the checker knows what "it passes" means.
//
// After the onixlabs-studio project system (MIT; ideas only, no code copied), which reads a project's
// scripts and offers them as tasks. Only files at the top of the folder are read, each with a size
// cap, and nothing is run here: the commands go into the brief as text for the agent to run in its
// own sandbox.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export type RepoCommandKind = "test" | "lint" | "typecheck" | "build";

export interface RepoCommand {
  kind: RepoCommandKind;
  command: string;
  /** The file that names it. */
  source: string;
  /** For a package.json script, what the script runs. */
  script?: string;
}

/**
 * The files that decide what a command runs, beyond the code it tests: the file that names it, and the
 * tool's own settings and lockfiles (a `.yarnrc.yml` can name the program yarn runs, an `.npmrc` the
 * shell npm runs scripts with). A card that changed one of these runs something else than it says.
 */
const INPUTS: Record<string, readonly string[]> = {
  "package.json": ["package.json", ".npmrc", ".yarnrc", ".yarnrc.yml", ".pnpmfile.cjs", "pnpm-workspace.yaml", "bunfig.toml", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb"],
  "go.mod": ["go.mod", "go.work"],
  "Cargo.toml": ["Cargo.toml", ".cargo", "rust-toolchain", "rust-toolchain.toml"],
  "pyproject.toml": ["pyproject.toml", "setup.cfg", "tox.ini", "pytest.ini", "mypy.ini", "ruff.toml", ".ruff.toml"],
};
INPUTS["setup.cfg"] = INPUTS["pyproject.toml"]!;
INPUTS["pytest.ini"] = INPUTS["pyproject.toml"]!;
INPUTS["mypy.ini"] = INPUTS["pyproject.toml"]!;
INPUTS["ruff.toml"] = INPUTS["pyproject.toml"]!;

export function commandInputs(c: RepoCommand): readonly string[] {
  return INPUTS[c.source] ?? [c.source];
}

/** The largest file read while looking. */
const READ_MAX = 256 * 1024;
const ORDER: readonly RepoCommandKind[] = ["test", "lint", "typecheck", "build"];

function read(folder: string, name: string): string | null {
  const p = join(folder, name);
  try {
    const st = statSync(p);
    if (!st.isFile() || st.size > READ_MAX) return null;
    return readFileSync(p, "utf8");
  } catch {
    return null;
  }
}

const has = (folder: string, name: string) => existsSync(join(folder, name));

/** The package manager a Node project uses, from its lockfile. */
function nodeRunner(folder: string, pkg: { packageManager?: unknown }): string {
  const declared = typeof pkg.packageManager === "string" ? pkg.packageManager.split("@")[0] : "";
  if (declared === "pnpm" || has(folder, "pnpm-lock.yaml")) return "pnpm";
  if (declared === "yarn" || has(folder, "yarn.lock")) return "yarn";
  if (declared === "bun" || has(folder, "bun.lockb") || has(folder, "bun.lock")) return "bun";
  return "npm";
}

/** Script names that mean each kind, best first. */
const NODE_SCRIPTS: Record<RepoCommandKind, readonly string[]> = {
  test: ["test", "test:unit", "tests"],
  lint: ["lint", "check:lint"],
  typecheck: ["typecheck", "type-check", "check:types", "tsc", "types"],
  build: ["build", "compile"],
};

function fromPackageJson(folder: string): RepoCommand[] {
  const text = read(folder, "package.json");
  if (text === null) return [];
  let pkg: { scripts?: Record<string, unknown>; packageManager?: unknown };
  try {
    pkg = JSON.parse(text) as typeof pkg;
  } catch {
    return [];
  }
  const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
  const runner = nodeRunner(folder, pkg);
  const out: RepoCommand[] = [];
  for (const kind of ORDER) {
    const name = NODE_SCRIPTS[kind].find((n) => typeof scripts[n] === "string" && (scripts[n] as string).trim() !== "");
    if (!name) continue;
    // npm's own placeholder test script only fails.
    if (name === "test" && /no test specified/.test(scripts[name] as string)) continue;
    const command = name === "test" && runner !== "bun" ? `${runner} test` : runner === "npm" ? `npm run ${name}` : `${runner} ${name}`;
    out.push({ kind, command, source: "package.json", script: (scripts[name] as string).trim() });
  }
  return out;
}

/** Make targets for each kind, best first. */
const MAKE_TARGETS: Record<RepoCommandKind, readonly string[]> = {
  test: ["test", "check"],
  lint: ["lint"],
  typecheck: ["typecheck"],
  build: ["build"],
};

function fromMakefile(folder: string): RepoCommand[] {
  const name = ["Makefile", "makefile", "GNUmakefile"].find((n) => has(folder, n));
  const text = name ? read(folder, name) : null;
  if (!name || text === null) return [];
  const targets = new Set<string>();
  for (const line of text.split("\n")) {
    // Skip recipe lines (tab-indented) and comments
    if (line.startsWith("\t") || /^\s*#/.test(line)) continue;
    const ci = line.indexOf(":");
    if (ci < 0) continue;
    // Skip variable assignments := and ::=
    const after = line.slice(ci + 1);
    if (after.startsWith("=") || after.startsWith(":")) continue;
    const lhs = line.slice(0, ci).trim();
    // A rule may name several targets: `test lint: prereqs`. A `.PHONY: test` line only says a name is
    // not a file; it gives no recipe, so it names no target here (".PHONY" fails the name pattern) and
    // `make test` is offered only when a rule for `test` exists.
    for (const tok of lhs.split(/\s+/).filter(Boolean)) {
      if (/^[A-Za-z][\w-]*$/.test(tok)) targets.add(tok);
    }
  }
  const out: RepoCommand[] = [];
  for (const kind of ORDER) {
    const t = MAKE_TARGETS[kind].find((n) => targets.has(n));
    if (t) out.push({ kind, command: `make ${t}`, source: name });
  }
  return out;
}

function fromGo(folder: string): RepoCommand[] {
  if (!has(folder, "go.mod")) return [];
  return [
    { kind: "test", command: "go test ./...", source: "go.mod" },
    { kind: "lint", command: "go vet ./...", source: "go.mod" },
    { kind: "build", command: "go build ./...", source: "go.mod" },
  ];
}

function fromCargo(folder: string): RepoCommand[] {
  if (!has(folder, "Cargo.toml")) return [];
  return [
    { kind: "test", command: "cargo test", source: "Cargo.toml" },
    { kind: "lint", command: "cargo clippy", source: "Cargo.toml" },
    { kind: "build", command: "cargo build", source: "Cargo.toml" },
  ];
}

function fromPython(folder: string): RepoCommand[] {
  const pyproject = read(folder, "pyproject.toml") ?? "";
  const configs = [pyproject, read(folder, "setup.cfg") ?? "", read(folder, "tox.ini") ?? ""].join("\n");
  const out: RepoCommand[] = [];
  if (/\[tool\.pytest|\[pytest\]|\[tool:pytest\]|\bpytest\b/.test(configs) || has(folder, "pytest.ini") || has(folder, "conftest.py")) {
    out.push({ kind: "test", command: "python -m pytest", source: has(folder, "pytest.ini") ? "pytest.ini" : pyproject ? "pyproject.toml" : "setup.cfg" });
  }
  if (/\[tool\.ruff/.test(pyproject) || has(folder, "ruff.toml") || has(folder, ".ruff.toml")) out.push({ kind: "lint", command: "ruff check .", source: has(folder, "ruff.toml") ? "ruff.toml" : "pyproject.toml" });
  if (/\[tool\.mypy|\[mypy\]/.test(configs) || has(folder, "mypy.ini")) out.push({ kind: "typecheck", command: "mypy .", source: has(folder, "mypy.ini") ? "mypy.ini" : "pyproject.toml" });
  return out;
}

/**
 * The commands a repository names for checking itself. A Makefile target wins over the language's
 * default for the same kind, since a project that wrote one meant it; package.json scripts win over
 * both. Returns at most one command per kind, in the order test, lint, typecheck, build.
 */
export function detectRepoCommands(folder: string): RepoCommand[] {
  try {
    if (!statSync(folder).isDirectory()) return [];
  } catch {
    return [];
  }
  const found = new Map<RepoCommandKind, RepoCommand>();
  for (const source of [fromPackageJson, fromMakefile, fromGo, fromCargo, fromPython]) {
    for (const c of source(folder)) if (!found.has(c.kind)) found.set(c.kind, c);
  }
  return ORDER.flatMap((k) => (found.has(k) ? [found.get(k)!] : []));
}

const LABEL: Record<RepoCommandKind, string> = { test: "Tests", lint: "Lint", typecheck: "Type check", build: "Build" };

/** The brief section that hands the commands to an author or a checker; empty when none were found. */
export function repoCommandsSection(commands: readonly RepoCommand[], role: string): string {
  if (!commands.length) return "";
  const list = commands.map((c) => `- ${LABEL[c.kind]}: \`${c.command}\` (from ${c.source})`).join("\n");
  if (role === "pre-check") {
    return `## How this repository checks itself\n\nIts own files name these commands:\n\n${list}\n\nThe author was asked to run them before finishing. If you can run them on the delivered change, do; a failure is a finding. If the author's report says one failed or was not run, say so in a finding.\n`;
  }
  return `## Check your work before you finish\n\nThis repository's own files name these commands:\n\n${list}\n\nRun each one in the checkout before you finish, fix what fails that your change caused, and say in your summary which passed, which failed and why. If one cannot run here (a missing tool, no network), say so instead of skipping it quietly.\n`;
}
