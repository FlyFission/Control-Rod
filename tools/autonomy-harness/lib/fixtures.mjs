/**
 * Fixture repositories: a template folder under fixtures/ copied into the stack's repo folder and
 * committed as `main`. A file ending in `.fixture` loses that suffix (so this repository's own test
 * runners never collect fixture tests), and `{{NAME}}` is replaced from `vars`.
 */
import { cpSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chownTree, runAs } from "./stack.mjs";

const HERE = new URL("../fixtures/", import.meta.url).pathname;

function walk(dir, fn) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, fn);
    else fn(p);
  }
}

/**
 * @param {string} template  a folder under fixtures/
 * @param {string} dest      where the repository goes (inside the stack's repo folder)
 * @param {Record<string,string>} vars
 * @param {(dir: string) => void} [mutate]  a scenario's change to the base commit
 * @param {object|null} as   the stack user, who must own the repository
 */
export function makeFixtureRepo(template, dest, vars, mutate, as) {
  cpSync(join(HERE, template), dest, { recursive: true });
  walk(dest, (p) => {
    let q = p;
    if (p.endsWith(".fixture")) {
      q = p.slice(0, -".fixture".length);
      renameSync(p, q);
    }
    const text = readFileSync(q, "utf8");
    const next = text.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
    if (next !== text) writeFileSync(q, next);
  });
  mutate?.(dest);
  chownTree(dest, as);
  const git = (...a) => runAs(as, "git", ["-C", dest, ...a]);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "harness@example.invalid");
  git("config", "user.name", "Autonomy Harness");
  git("config", "commit.gpgsign", "false");
  git("add", "-A");
  git("commit", "-q", "-m", "Fixture base");
  return git("rev-parse", "HEAD").trim();
}
