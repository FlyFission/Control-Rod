/**
 * Points the Claude Code CLI at the scripted provider without changing the CLI, the daemon, or the
 * environment the daemon gives the CLI (which keeps no *_BASE_URL and no CA variable; see
 * daemon/internal/runner/sandbox.go AgentEnv and runtime.go filterExtraEnv).
 *
 * Linux: the harness re-runs itself as root in a private mount namespace (`unshare -m`), where
 * /etc/hosts maps the model hosts to 127.0.0.1 and the system CA bundle carries the harness CA.
 * Nothing outside that namespace sees either change, so other programs on the machine (including
 * any real agent session) still reach the real hosts. The stack itself runs as an unprivileged
 * user inside the namespace.
 *
 * macOS: there are no mount namespaces. On a disposable CI runner the harness may edit /etc/hosts
 * and add the CA to the System keychain (--mac-global); see README, this path is not yet proven.
 */
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MODEL_HOSTS } from "./tls.mjs";

export const CA_BUNDLES = ["/etc/ssl/certs/ca-certificates.crt"];

export const inNamespace = () => process.env.AH_IN_NS === "1";

/** Brings the loopback interface up in a new network namespace (no `ip` needed): SIOCSIFFLAGS on "lo". */
const LO_UP = "import socket,fcntl,struct; s=socket.socket(); fcntl.ioctl(s, 0x8914, struct.pack('16sH14x', b'lo', 0x1|0x8|0x40))";

/**
 * Re-runs this process inside a private mount namespace with the provider's hosts and CA; returns
 * its exit code. With `offline`, also a private network namespace holding only loopback: the stack
 * can reach the provider and itself and nothing else, so every run is hermetic (and several harness
 * runs can share a machine, each with its own port 443).
 */
export function reexecInNamespace(work, tls, argv, { offline = true } = {}) {
  const hosts = join(work, "hosts");
  writeFileSync(hosts, `${readFileSync("/etc/hosts", "utf8")}\n127.0.0.1 ${MODEL_HOSTS.join(" ")}\n::1 ${MODEL_HOSTS.join(" ")}\n`);
  const mounts = [`mount --bind ${hosts} /etc/hosts`];
  for (const b of CA_BUNDLES) {
    if (!existsSync(b)) continue;
    const copy = join(work, `bundle-${CA_BUNDLES.indexOf(b)}.crt`);
    writeFileSync(copy, readFileSync(b, "utf8") + "\n" + readFileSync(tls.ca, "utf8"));
    mounts.push(`mount --bind ${copy} ${b}`);
  }
  const lo = offline ? `python3 -I -c "${LO_UP}"\n` : "";
  const script = `set -e\nmount --make-rprivate /\n${mounts.join("\n")}\n${lo}exec "$@"`;
  const child = spawn("unshare", [offline ? "-mn" : "-m", "sh", "-c", script, "sh", process.execPath, ...argv], {
    stdio: "inherit",
    env: { ...process.env, AH_IN_NS: "1", AH_WORK: work },
  });
  // A stop (Ctrl-C, a CI timeout) reaches the inner harness, which stops its stack before it exits.
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => child.kill(sig));
  return new Promise((ok) => child.on("exit", (code, sig) => ok(code ?? (sig ? 130 : 1))));
}

/** macOS on a throwaway runner only: hosts entry and a trusted CA, machine wide. */
export function macGlobal(tls) {
  const line = `127.0.0.1 ${MODEL_HOSTS.join(" ")} # autonomy-harness`;
  const cur = readFileSync("/etc/hosts", "utf8");
  if (!cur.includes("# autonomy-harness")) {
    copyFileSync("/etc/hosts", "/etc/hosts.autonomy-harness.bak");
    writeFileSync("/etc/hosts", `${cur}\n${line}\n`);
  }
  execFileSync("security", ["add-trusted-cert", "-d", "-r", "trustRoot", "-k", "/Library/Keychains/System.keychain", tls.ca], { stdio: "inherit" });
}
