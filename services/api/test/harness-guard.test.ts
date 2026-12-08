import { describe, expect, it } from "vitest";
import { assertServerChecksPasswords, assertTestServerIsLocal } from "./harness.js";

const URL_GIVEN = "postgres://tester:right@127.0.0.1:5432/postgres";

describe("assertServerChecksPasswords", () => {
  it("fails fast, naming TEST_DATABASE_URL, when a wrong password is accepted (trust authentication)", async () => {
    const seen: string[] = [];
    const accept = async (url: string) => void seen.push(url);
    await expect(assertServerChecksPasswords(URL_GIVEN, accept)).rejects.toThrow(/TEST_DATABASE_URL.*without checking passwords \(trust authentication\).*docs\/test-database\.md/s);
    // It tried the same role, on the same server, with a password other than the real one.
    const tried = new URL(seen[0]!);
    expect(tried.username).toBe("tester");
    expect(tried.host).toBe("127.0.0.1:5432");
    expect(tried.password).not.toBe("right");
    expect(tried.password).not.toBe("");
  });

  it("passes when the server refuses the wrong password", async () => {
    const refuse = async () => {
      throw Object.assign(new Error('password authentication failed for user "tester"'), { code: "28P01" });
    };
    await expect(assertServerChecksPasswords(URL_GIVEN, refuse)).resolves.toBeUndefined();
  });

  it("reports a network error as a network error, not as trust authentication", async () => {
    const down = async () => {
      throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" });
    };
    const error = await assertServerChecksPasswords(URL_GIVEN, down).then(
      () => new Error("expected a rejection"),
      (e: Error) => e,
    );
    expect(error.message).toMatch(/could not reach the database server/);
    expect(error.message).toMatch(/ECONNREFUSED/);
    expect(error.message).not.toMatch(/trust authentication/);
  });

  const failing = (code: string, message: string) => async () => {
    throw Object.assign(new Error(message), { code });
  };
  const reject = (url: string, login: (url: string) => Promise<void>) =>
    assertServerChecksPasswords(url, login).then(
      () => new Error("expected a rejection"),
      (e: Error) => e,
    );

  it("does not treat 28000 (missing role, no pg_hba entry) as a refused password", async () => {
    const error = await reject(URL_GIVEN, failing("28000", 'role "tester" does not exist'));
    expect(error.message).toMatch(/not over the password/);
    expect(error.message).toMatch(/could not prove that passwords are checked/);
    expect(error.message).not.toMatch(/trust authentication/);
  });

  it("reports a missing database (3D000) as a setup problem that names the database", async () => {
    const error = await reject("postgres://tester:right@127.0.0.1:5432/nosuchdb", failing("3D000", 'database "nosuchdb" does not exist'));
    expect(error.message).toMatch(/nosuchdb/);
    expect(error.message).toMatch(/could not prove that passwords are checked/);
  });

  it("does not pass on an unknown error code", async () => {
    const error = await reject(URL_GIVEN, failing("XX000", "something odd"));
    expect(error.message).toMatch(/could not reach the database server/);
    expect(error.message).toMatch(/something odd/);
  });

  it("refuses a URL with no user name, without trying a login", async () => {
    let tried = false;
    const error = await reject("postgres://127.0.0.1:5432/postgres", async () => void (tried = true));
    expect(error.message).toMatch(/TEST_DATABASE_URL has no user name/);
    expect(tried).toBe(false);
  });
});

describe("assertTestServerIsLocal", () => {
  const refuses = (url: string, env: NodeJS.ProcessEnv = {}) => expect(() => assertTestServerIsLocal(url, env)).toThrow(/not this machine.*CONTROLROD_TEST_ALLOW_REMOTE_DB/s);
  it("accepts loopback hosts and unix socket folders", () => {
    for (const u of ["postgres://t:p@localhost/db", "postgres://t:p@127.0.0.1:5433/db", "postgres://t:p@[::1]:5432/db", "postgres://t:p@%2Fvar%2Frun%2Fpostgresql/db", "postgres:///db?host=/tmp"]) {
      expect(() => assertTestServerIsLocal(u, {})).not.toThrow();
    }
  });
  it("refuses a remote host unless CONTROLROD_TEST_ALLOW_REMOTE_DB=1", () => {
    refuses("postgres://x@10.0.0.1/db");
    refuses("postgres://x@localhost/db?host=10.0.0.1");
    refuses("postgres://x@db.example.com/db");
    refuses("postgres://x@10.0.0.1/db", { CONTROLROD_TEST_ALLOW_REMOTE_DB: "0" });
    expect(() => assertTestServerIsLocal("postgres://x@10.0.0.1/db", { CONTROLROD_TEST_ALLOW_REMOTE_DB: "1" })).not.toThrow();
  });
});
