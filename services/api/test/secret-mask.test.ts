import { describe, expect, it } from "vitest";
import { HIDDEN, environmentSecrets, findSecrets, maskLines, maskSecrets, maskSecretsDeep, openKeyAfter, secretFileName } from "../src/secret-mask.js";

/** Secrets in run logs and pushes (change record secret-guard). Fake tokens are built from parts so no scanner mistakes this file for a leak. */
const ghp = "ghp_" + "A1b2C3d4E5".repeat(4).slice(0, 36);
const pat = "github_pat_" + "x9Y8z7W6v5".repeat(9).slice(0, 82);
const ant = "sk-ant-api03-" + "Q".repeat(40);
const oai = "sk-proj-" + "abcDEF123_".repeat(5);
const aws = "AKIA" + "ABCDEFGHIJKLMNOP";
const slack = "xoxb-" + "1234567890-abcdefghij";
const jwt = "eyJ" + "hbGciOiJIUzI1NiJ9" + ".eyJ" + "zdWIiOiIxMjM0NTY3ODkwIn0" + "." + "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
const pem = ["-----BEGIN RSA PRIVATE KEY-----", "MIIEowIBAAKCAQEA" + "b".repeat(48), "-----END RSA PRIVATE KEY-----"];
const none = { known: [] as string[] };

describe("maskSecrets: token formats", () => {
  it.each([
    ["GitHub classic", ghp, "ghp_"],
    ["GitHub fine-grained", pat, "github_pat_"],
    ["Anthropic", ant, "sk-ant-"],
    ["OpenAI", oai, "sk-"],
    ["AWS", aws, "AKIA"],
    ["Slack", slack, "xoxb-"],
    ["JWT", jwt, "eyJ"],
  ])("hides a %s token and keeps its prefix", (_name, token, prefix) => {
    const out = maskSecrets(`using ${token} now`, none);
    expect(out).not.toContain(token);
    expect(out).toBe(`using ${prefix}${HIDDEN} now`);
  });

  it("hides a private key block on one line, across real breaks and across JSON-escaped breaks", () => {
    for (const text of [pem.join("\n"), JSON.stringify({ text: pem.join("\n") })]) {
      const out = maskSecrets(text, none);
      expect(out).not.toContain("MIIEowIBAAKCAQEA");
      expect(out).toContain(HIDDEN);
    }
  });

  it("hides a private key block that has no end in this text", () => {
    const out = maskSecrets(`${pem[0]} ${pem[1]}`, none);
    expect(out).not.toContain("MIIEowIBAAKCAQEA");
  });
});

describe("maskSecrets: secret-named settings, URLs and headers", () => {
  it.each([
    ["API_KEY=abcd1234efgh", "API_KEY="],
    ["export DB_PASSWORD='hunter2hunter2'", "export DB_PASSWORD='"],
    ['{"client_secret": "s3cr3tvalue99"}', '{"client_secret": "'],
    ['{\\"token\\":\\"abcdef123456\\"}', '{\\"token\\":\\"'],
    ["STRIPE_SECRET: rk_test_abcdefgh", "STRIPE_SECRET: "],
  ])("hides the value of %s", (text, head) => {
    const out = maskSecrets(text, none);
    expect(out.startsWith(head + HIDDEN)).toBe(true);
  });

  it("hides a password inside a URL and an Authorization header's credential", () => {
    expect(maskSecrets("git clone https://bob:pa55word@example.com/r.git", none)).toBe(`git clone https://bob:${HIDDEN}@example.com/r.git`);
    expect(maskSecrets("Authorization: Bearer abcdef123456789", none)).toBe(`Authorization: Bearer ${HIDDEN}`);
  });

  it.each([
    ['"max_tokens": 4096'],
    ['"input_tokens": 123456789'],
    ["cache_read_input_tokens=55555555"],
    ["API_KEY=${API_KEY}"],
    ["PASSWORD=<your-password>"],
    ["GITHUB_TOKEN=xxxxxxxxxxxx"],
    ["token: changeme"],
    ["commit 3f9a1c2b4d5e6f708192a3b4c5d6e7f8091a2b3c on main"],
    ["sha256 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"],
    ["Ran 12 tests in 3.2s; tokens used: 4,012"],
    ["See https://github.com/acme/app/pull/7"],
    ["const token = accessToken;"],
    ["password = getPassword(user)"],
    ["const key = process.env.GITHUB_TOKEN"],
    ["token: request.headers.authorization"],
  ])("leaves ordinary text alone: %s", (text) => {
    expect(maskSecrets(text, none)).toBe(text);
  });
});

describe("maskSecrets: exact values from this computer's environment", () => {
  it("hides a secret-named variable's value wherever it appears, with no format needed", () => {
    const known = environmentSecrets({ MY_SERVICE_TOKEN: "plainlookingvalue42", HOME: "/home/someone", SHORT_TOKEN: "abc" });
    expect(known).toEqual(["plainlookingvalue42"]);
    expect(maskSecrets("echo plainlookingvalue42 done", { known })).toBe(`echo ${HIDDEN} done`);
  });

  it("does not treat a non-secret variable, a short value or a placeholder as a secret", () => {
    expect(environmentSecrets({ PATH: "/usr/bin:/bin:/usr/local/bin", API_KEY: "changeme", X_TOKEN: "short" })).toEqual([]);
  });
});

describe("maskSecretsDeep", () => {
  it("masks every string, keeps digests and ids, and never makes a string longer", () => {
    const digest = "a".repeat(64);
    const event = { kind: "tool_use", id: "abc", input_digest: digest, summary: "PASSWORD=abcd1234", text: `token ${ghp}` };
    const out = maskSecretsDeep(event, none);
    expect(out.input_digest).toBe(digest);
    expect(out.id).toBe("abc");
    expect(out.text).toBe(`token ghp_${HIDDEN}`);
    expect(out.summary.length).toBeLessThanOrEqual(event.summary.length);
    expect(out.summary).not.toContain("abcd1234");
  });

  it("returns the same object when nothing needed hiding", () => {
    const event = { kind: "notice", text: "all good" };
    expect(maskSecretsDeep(event, none)).toBe(event);
  });
});

describe("findSecrets (what may not be pushed)", () => {
  it("finds token formats, private keys and environment values, and names only their kind", () => {
    expect(findSecrets(`const t = "${ghp}";`, none)[0]?.kind).toBe("a GitHub token");
    expect(findSecrets(pem.join("\n"), none)[0]?.kind).toBe("a private key");
    expect(findSecrets("x = plainlookingvalue42", { known: ["plainlookingvalue42"] })[0]?.kind).toBe("a secret from this computer's environment");
  });

  it("does not refuse over a secret-named setting alone, which is often a test value", () => {
    expect(findSecrets('password: "testing123"', none)).toEqual([]);
  });

  it("finds nothing in a public certificate", () => {
    expect(findSecrets("-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----", none)).toEqual([]);
  });
});

describe("secretFileName", () => {
  it.each([".env", "app/.env", ".env.local", ".env.production", "config/prod.env", "id_rsa", "deploy/id_ed25519", "server.key", "cert.p12", "store.jks", ".netrc", ".git-credentials", ".aws/credentials", ".docker/config.json"])(
    "treats %s as a secret file", (p) => expect(secretFileName(p)).toBe(true));
  it.each([".env.example", ".env.sample", ".env.template", "app/.env.local.example", "id_rsa.pub", "README.md", "src/env.ts", "environment.yml", "keys.ts", "docs/.envrc.md", "credentials.md"])(
    "lets %s through", (p) => expect(secretFileName(p)).toBe(false));
});

describe("review round 1", () => {
  it("masks a long line of separators or dotted text quickly", () => {
    for (const text of ["-".repeat(262144), "a.".repeat(131072), "a ".repeat(131072), "TOKEN".repeat(50000), "x://a:".repeat(40000)]) {
      const t0 = performance.now();
      maskSecrets(text, none);
      expect(performance.now() - t0).toBeLessThan(1000);
    }
  });

  it("finds a token right after a JSON escape", () => {
    expect(maskSecrets(`{"text":"x\\n${ghp}\\t${aws}"}`, none)).toBe(`{"text":"x\\nghp_${HIDDEN}\\tAKIA${HIDDEN}"}`);
    expect(maskSecrets(`"x\\nAPI_KEY=abcd1234efgh"`, none)).toBe(`"x\\nAPI_KEY=${HIDDEN}"`);
  });

  it("hides a private key printed over many log lines, and only until it ends", () => {
    const body = ["MIIEowIBAAKCAQEA" + "b".repeat(48), "c".repeat(64), "dd=="];
    const out = maskLines([pem[0]!, ...body, pem[2]!, "Done reading the key file"], none);
    expect(out.join("\n")).not.toMatch(/MIIEow|cccc|dd==/);
    expect(out[out.length - 1]).toBe("Done reading the key file");
  });

  it("carries an open key into the next batch, including through lines already hidden", () => {
    const first = maskLines([pem[0]!, "MIIEowIBAAKCAQEA" + "b".repeat(48)], none);
    expect(openKeyAfter(first)).toBe(true);
    const next = maskLines(["e".repeat(64), pem[2]!], { ...none, open: openKeyAfter(first) });
    expect(next.join()).not.toContain("eeee");
    expect(openKeyAfter([...first, ...next])).toBe(false);
  });

  it("stops hiding at the first line that cannot be part of a key", () => {
    const out = maskLines([pem[0]!, "error: could not parse key, giving up"], none);
    expect(out[1]).toBe("error: could not parse key, giving up");
  });

  it("does not hide code that reads a setting", () => {
    expect(maskSecrets('const token = os.environ["GITHUB_TOKEN"]', none)).toBe('const token = os.environ["GITHUB_TOKEN"]');
    expect(maskSecrets("password: userLoginFormField", none)).toBe("password: userLoginFormField");
  });

  it("does not treat a variable that holds a path to a secret as a secret", () => {
    expect(environmentSecrets({ GOOGLE_APPLICATION_CREDENTIALS: "/home/someone/key.json" })).toEqual([]);
  });
});
