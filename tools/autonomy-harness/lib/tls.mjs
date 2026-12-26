/**
 * A throwaway certificate authority and a server certificate for the hosts the Claude Code CLI calls,
 * made with the openssl command line (present on Ubuntu and macOS runners). The CA lives only for
 * one harness run: on Linux it is added to a private copy of the system bundle seen only inside the
 * harness's mount namespace (lib/netns.mjs). The CA's private key is deleted as soon as the server
 * certificate is signed, on every system, so nothing can sign with it afterwards.
 */
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MODEL_HOSTS = ["api.anthropic.com", "statsig.anthropic.com", "console.anthropic.com", "claude.ai", "platform.claude.com", "mcp-proxy.anthropic.com"];

export function makeTls(dir) {
  const p = (f) => join(dir, f);
  const ssl = (...a) => execFileSync("openssl", a, { stdio: ["ignore", "ignore", "pipe"] });
  // A name unique to this run, so a machine-wide trust entry (macOS) can be found and removed exactly.
  const cn = `Control Rod autonomy harness fixture CA ${process.pid}-${Date.now()}`;
  ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", p("ca.key"), "-out", p("ca.crt"), "-days", "2",
    "-subj", `/CN=${cn}`, "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign");
  ssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", p("server.key"), "-out", p("server.csr"), "-subj", "/CN=api.anthropic.com");
  writeFileSync(p("ext.cnf"), `subjectAltName=${MODEL_HOSTS.map((h) => `DNS:${h}`).join(",")}\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`);
  try {
    ssl("x509", "-req", "-in", p("server.csr"), "-CA", p("ca.crt"), "-CAkey", p("ca.key"), "-CAcreateserial", "-out", p("server.crt"), "-days", "2", "-extfile", p("ext.cnf"));
  } finally {
    for (const f of ["ca.key", "ca.srl", "server.csr", "ext.cnf"]) rmSync(p(f), { force: true });
  }
  return { ca: p("ca.crt"), key: p("server.key"), cert: p("server.crt"), cn };
}
