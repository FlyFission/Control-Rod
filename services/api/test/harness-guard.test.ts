import { describe, expect, it } from "vitest";
import { assertServerChecksPasswords } from "./harness.js";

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
});
