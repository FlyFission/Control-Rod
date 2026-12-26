import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { FOLDER_FILE_MAX, readFolderFile } from "../src/folder-files.js";
import { Refusal } from "../src/refusal.js";

/** Reading a file in a card's folder for a file:line link in its run log (folder-files.ts). */
const base = realpathSync(mkdtempSync(join(tmpdir(), "cr-folder-file-")));
const folder = join(base, "card");
const outside = join(base, "outside");
mkdirSync(join(folder, "src"), { recursive: true });
mkdirSync(join(folder, ".git"), { recursive: true });
mkdirSync(outside);
writeFileSync(join(folder, "src", "app.ts"), "const a = 1;\nconst b = 2;\n");
writeFileSync(join(folder, ".env"), "TOKEN=secret\n");
writeFileSync(join(folder, "server.pem"), "-----BEGIN-----\n");
writeFileSync(join(folder, ".git", "config"), "[core]\n");
writeFileSync(join(folder, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
writeFileSync(join(folder, "big.txt"), "x".repeat(FOLDER_FILE_MAX + 10));
writeFileSync(join(outside, "secret.txt"), "not yours\n");
writeFileSync(join(folder, "..notes.txt"), "dots in the name\n");
writeFileSync(join(folder, "terraform.tfstate"), "{}\n");
symlinkSync(join(outside, "secret.txt"), join(folder, "link-out.txt"));
symlinkSync(join(folder, "src", "app.ts"), join(folder, "link-in.ts"));
symlinkSync(outside, join(folder, "dir-out"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

const refused = (asked: unknown) => {
  try {
    readFolderFile(folder, asked);
  } catch (e) {
    expect(e).toBeInstanceOf(Refusal);
    return (e as Refusal).code;
  }
  throw new Error(`read ${String(asked)}`);
};

describe("readFolderFile", () => {
  it("reads a file by its path in the folder or its absolute path", () => {
    expect(readFolderFile(folder, "src/app.ts")).toEqual({ path: "src/app.ts", content: "const a = 1;\nconst b = 2;\n", size: 26, truncated: false });
    expect(readFolderFile(folder, join(folder, "src", "app.ts")).path).toBe("src/app.ts");
    expect(readFolderFile(folder, "./src/../src/app.ts").path).toBe("src/app.ts");
  });

  it("reads a file whose name starts with two dots", () => {
    expect(readFolderFile(folder, "..notes.txt").content).toBe("dots in the name\n");
  });

  it("follows a link that stays inside the folder", () => {
    expect(readFolderFile(folder, "link-in.ts").path).toBe("src/app.ts");
  });

  it("refuses anything outside the folder, by path or through a link", () => {
    expect(refused("../outside/secret.txt")).toBe("file-not-in-folder");
    expect(refused(join(outside, "secret.txt"))).toBe("file-not-in-folder");
    expect(refused("/etc/passwd")).toBe("file-not-in-folder");
    expect(refused("link-out.txt")).toBe("file-not-in-folder");
    expect(refused("dir-out/secret.txt")).toBe("file-not-in-folder");
    expect(refused("src/missing.ts")).toBe("file-not-in-folder");
  });

  it("never shows a file that usually holds secrets, or git's own files", () => {
    expect(refused(".env")).toBe("secret-file");
    expect(refused("server.pem")).toBe("secret-file");
    expect(refused(".git/config")).toBe("secret-file");
    expect(refused("terraform.tfstate")).toBe("secret-file");
  });

  it("refuses folders, binary files and bad paths", () => {
    expect(refused("src")).toBe("not-a-file");
    expect(refused(".")).toBe("not-a-file");
    expect(refused("logo.png")).toBe("not-text");
    expect(refused("")).toBe("invalid-path");
    expect(refused(42)).toBe("invalid-path");
    expect(refused("a\0b")).toBe("invalid-path");
  });

  it("sends the first part of a large file and says it was cut", () => {
    const f = readFolderFile(folder, "big.txt");
    expect(f.truncated).toBe(true);
    expect(f.content.length).toBe(FOLDER_FILE_MAX);
    expect(f.size).toBe(FOLDER_FILE_MAX + 10);
  });
});
