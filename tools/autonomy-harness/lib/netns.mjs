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
 * macOS: there are no mount namespaces. On a disposable CI runner (CI=true) the harness may edit
 * /etc/hosts and add the CA to the System keychain (--mac-global), and undoes both when it ends;
 * see README, this path is not yet proven.
 */
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  // Bind mounts as (source, target) pairs, passed as positional arguments so no path is ever parsed by the shell.
  const binds = [[hosts, "/etc/hosts"]];
  for (const b of CA_BUNDLES) {
    if (!existsSync(b)) continue;
    const copy = join(work, `bundle-${CA_BUNDLES.indexOf(b)}.crt`);
    writeFileSync(copy, readFileSync(b, "utf8") + "\n" + readFileSync(tls.ca, "utf8"));
    binds.push([copy, b]);
  }
  const lo = offline ? `python3 -I -c "${LO_UP}"\n` : "";
  const script = [
    "set -e",
    "mount --make-rprivate /",
    'n="$1"; shift',
    'while [ "$n" -gt 0 ]; do mount --bind "$1" "$2"; shift 2; n=$((n - 1)); done',
    `${lo}exec "$@"`,
  ].join("\n");
  const child = spawn("unshare", [offline ? "-mn" : "-m", "sh", "-c", script, "sh", String(binds.length), ...binds.flat(), process.execPath, ...argv], {
    stdio: "inherit",
    env: { ...process.env, AH_IN_NS: "1", AH_WORK: work },
  });
  return awaitChild(child);
}

/**
 * Waits for a child that runs the harness one level in, and returns its exit code. A stop (Ctrl-C,
 * a CI timeout) is passed on to the child, which stops its stack and exits; this process exits only
 * after it, with its code.
 */
export function awaitChild(child) {
  const forward = (sig) => { try { child.kill(sig); } catch { /* gone */ } };
  const sigs = ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const sig of sigs) process.on(sig, forward);
  return new Promise((ok) => {
    child.on("error", () => ok(2));
    child.on("exit", (code, sig) => {
      for (const s of sigs) process.off(s, forward);
      ok(code ?? (sig ? 130 : 2));
    });
  });
}

const HOSTS_MARK = "# autonomy-harness";
const HOSTS_BACKUP = "/etc/hosts.autonomy-harness.bak";
const SYSTEM_KEYCHAIN = "/Library/Keychains/System.keychain";

/**
 * macOS on a throwaway CI runner only (refused unless CI=true): a hosts entry and a trusted CA,
 * machine wide. Returns a restore function that removes the CA from the System keychain and puts
 * /etc/hosts back; the caller runs it in a finally block and on a stop signal.
 */
export function macGlobal(tls) {
  if (process.env.CI !== "true") throw new Error("--mac-global edits /etc/hosts and the System keychain: it runs only on a disposable CI runner (CI=true)");
  const line = `127.0.0.1 ${MODEL_HOSTS.join(" ")} ${HOSTS_MARK}`;
  const cur = readFileSync("/etc/hosts", "utf8");
  let hostsChanged = false;
  if (!cur.includes(HOSTS_MARK)) {
    copyFileSync("/etc/hosts", HOSTS_BACKUP);
    writeFileSync("/etc/hosts", `${cur}\n${line}\n`);
    hostsChanged = true;
  }
  const sha1 = execFileSync("openssl", ["x509", "-in", tls.ca, "-noout", "-fingerprint", "-sha1"], { encoding: "utf8" }).split("=")[1].replace(/:/g, "").trim();
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    try { execFileSync("security", ["remove-trusted-cert", "-d", tls.ca], { stdio: "ignore" }); } catch { /* not trusted */ }
    try { execFileSync("security", ["delete-certificate", "-Z", sha1, SYSTEM_KEYCHAIN], { stdio: "ignore" }); } catch { /* not there */ }
    if (hostsChanged && existsSync(HOSTS_BACKUP)) {
      copyFileSync(HOSTS_BACKUP, "/etc/hosts");
      rmSync(HOSTS_BACKUP, { force: true });
    }
  };
  try {
    execFileSync("security", ["add-trusted-cert", "-d", "-r", "trustRoot", "-k", SYSTEM_KEYCHAIN, tls.ca], { stdio: "inherit" });
  } catch (e) {
    restore();
    throw e;
  }
  return restore;
}
