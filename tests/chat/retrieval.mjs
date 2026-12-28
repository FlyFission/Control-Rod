// Synthetic development corpus only. No external endpoint, tenant DB or remote model.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { retrieveEvidence } from "../../services/api/src/chat/evidence.ts";

const bytes = readFileSync(new URL("fixtures/retrieval.json", import.meta.url));
const questions = JSON.parse(bytes);
const scope = questions.map(([, text], index) => ({ id: "src" + index, revision: "A", title: "Fixture", text }));
const denied = { ...scope[0], id: "denied", text: questions.map(([q]) => q).join(" ") };
console.log({ node: process.version, platform: process.platform, corpus: createHash("sha256").update(bytes).digest("hex") });

async function measure(name, search) {
  for (const pass of ["first", "repeat"]) {
    const elapsed = [];
    const misses = [];
    let exact = 0, top = 0, leaks = 0;
    for (const [index, [question,, token]] of questions.entries()) {
      const start = performance.now();
      const ids = await search(question, token);
      elapsed.push(performance.now() - start);
      if (ids.includes(denied.id)) leaks++;
      if (ids[0] !== scope[index].id) console.log("top1 miss", index + 1, ids);
      if (!ids.includes(scope[index].id)) misses.push(index + 1);
      if (ids[0] === scope[index].id) {
        top++;
        if (token) exact++;
      }
    }
    console.log(JSON.stringify({ name, pass, top1: top, top5: questions.length - misses.length, misses,
      exactTop1: exact, leaks, totalMs: +elapsed.reduce((a,b) => a+b).toFixed(3), processPeakKiB: process.resourceUsage().maxRSS }));
    if (leaks || exact !== questions.filter(([, , t]) => t).length) process.exitCode = 1;
  }
}

await measure("attached text", q => retrieveEvidence(q, scope).map(hit => hit.sourceId));
if (process.argv.includes("--text-only")) process.exit(process.exitCode ?? 0);

const store = fileURLToPath(new URL("../../node_modules/.pnpm", import.meta.url));
const platform = process.platform + "-" + process.arch;
const pkg = readdirSync(store).find(n => n.startsWith("@embedded-postgres+" + platform + "@17."));
if (!pkg) throw new Error("Install the repository’s bundled PostgreSQL 17 or run --text-only");
const bin = join(store, pkg, "node_modules", "@embedded-postgres", platform, "native", "bin");
const root = mkdtempSync(join(tmpdir(), "chat-search-"));
const data = join(root, "data");
// Single-user backend uses stdin and stdout, with no socket or daemon. Prefix
// row data with an explicit marker so a query error cannot become an empty pass.
function execute(statements) {
  return execFileSync(join(bin, "postgres"), ["--single", "-D", data, "postgres"],
    { input: statements.join("\n") + "\n", encoding: "utf8", stdio: "pipe" });
}
function literal(value) {
  return "convert_from(decode('" + Buffer.from(value).toString("hex") + "','hex'),'UTF8')";
}
try {
  execFileSync(join(bin, "initdb"), ["-D", data, "-U", "fixture", "-A", "trust", "-E", "UTF8", "--locale=C"]);
  console.log(execFileSync(join(bin, "postgres"), ["--version"], { encoding: "utf8" }).trim());
  execute(["CREATE TABLE passage(id text PRIMARY KEY, body text, member text);",
    ...[...scope, denied].map(s => `INSERT INTO passage VALUES(${literal(s.id)},${literal(s.text)},'${s === denied ? "bob" : "alice"}');`)]);
  const sql = questions.map(([question]) => {
    const identifiers = question.match(/[\w]+(?:[./:-][\w]+)*/g).filter(t => !/^(which|what|when|where|is|who|the|a|how|does)$/i.test(t));
    const query = question.match(/[\w]+/g).join(" | ");
    return `WITH permitted AS MATERIALIZED (SELECT * FROM passage WHERE member='alice'),
      ranked AS (SELECT id, (SELECT count(*) FROM unnest(ARRAY[${identifiers.map(literal)}]::text[]) t WHERE t = ANY(regexp_split_to_array(body, '[[:space:]]+'))) AS exact,
        ts_rank_cd(to_tsvector('english',body), to_tsquery('english',${literal(query)})) AS score FROM permitted)
      SELECT 'RESULT:' || COALESCE(string_agg(id, ',' ORDER BY exact DESC,score DESC,id),'') || ':' FROM
        (SELECT * FROM ranked WHERE exact > 0 OR score>0 ORDER BY exact DESC,score DESC,id LIMIT 5) AS results;`.replaceAll("\n", " ");
  });
  let rows = [];
  await measure("exact + PostgreSQL", () => {
    if (!rows.length) {
      const output = execute(sql);
      rows = [...output.matchAll(/RESULT:([a-z0-9,]*):/g)].map(match => match[1].split(","));
      if (rows.length !== questions.length) throw new Error("Incomplete PostgreSQL replay: " + output.slice(0, 300));
    }
    return rows.shift();
  });
} finally {
  rmSync(root, { recursive: true, force: true });
}
