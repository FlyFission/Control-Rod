// Local snapshot. No service probes, IPs, machine IDs, serials, paths, or raw diagnostics.
// The explicit listPeers() command below is separate because it returns private addresses.
import { execFile } from "node:child_process";
import { access, constants, readFile, readdir, stat } from "node:fs/promises";
import { isIPv4 } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
async function run(file, args) {
  return (await exec(file, args, {
    timeout: 5000, killSignal: "SIGKILL", windowsHide: true, maxBuffer: 1024 * 1024,
  })).stdout;
}
async function installed(file) {
  try {
    await access(file, constants.X_OK);
    return (await stat(file)).isFile();
  } catch { return false; }
}

// Never execute an arbitrary PATH entry or a workspace-local shim to collect a version.
function tailscalePaths(platform) {
  if (platform === "win32") return ["C:\\Program Files\\Tailscale\\tailscale.exe"];
  if (platform === "darwin") return [
    "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale",
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  ];
  return ["/usr/bin/tailscale", "/usr/local/bin/tailscale"];
}

function present(dirs, platform, exists) {
  const windows = platform === "win32";
  const p = windows ? path.win32 : path.posix;
  const roots = dirs.split(p.delimiter).filter(d => windows ? /^[a-z]:[\\/]/i.test(d) : d.startsWith("/"));
  return async name => {
    const paths = roots.map(d => p.join(d, windows ? name + ".exe" : name));
    if (name === "tailscale") paths.push(...tailscalePaths(platform));
    if (name === "omlx" && platform === "darwin") paths.push("/Applications/oMLX.app/Contents/MacOS/oMLX");
    for (const file of paths) if (await exists(file)) return true;
    return false;
  };
}

const positive = n => Number.isSafeInteger(n) && n > 0;
const chip = value => String(value ?? "").match(/\bApple M\d+(?: (?:Pro|Max|Ultra))?\b/i)?.[0];
function nvidia(output) {
  return output.split(/\r?\n/).flatMap(line => {
    const [name, total, free, driver, extra] = line.trim().split(/,\s*/);
    if (extra !== undefined || !/^(?:NVIDIA|Tesla|Quadro) [a-zA-Z0-9 .()/-]{1,70}$/.test(name) ||
        !positive(+total) || !/^\d+(?:\.\d+){1,3}$/.test(driver)) return [];
    return [{name, vramMiB: +total, freeMiB: /^\d+$/.test(free) && +free <= +total ? +free : null, driver}];
  });
}

async function ethernet(platform, probe, read, list) {
  if (platform === "darwin") {
    const status = await probe("/sbin/ifconfig", ["-a"]);
    return status.split(/\n(?=\S)/).flatMap(block => {
      const speed = block.match(/media:.*?([\d.]+)(G?)base-?T\b/i);
      return speed && /status: active\b/.test(block) ? [Number(speed[1]) * (speed[2] ? 1000 : 1)] : [];
    });
  }
  if (platform === "win32") {
    const speeds = await probe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", [
      "-NoLogo", "-NonInteractive", "-NoProfile", "-Command",
      "foreach ($i in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) { if ($i.OperationalStatus -eq 'Up' -and $i.NetworkInterfaceType -eq 'Ethernet') { $i.Speed / 1000000 } }",
    ]);
    return speeds.split(/\r?\n/).map(Number);
  }
  if (platform !== "linux") return [];
  const root = "/sys/class/net";
  const speeds = [];
  for (const name of await list(root).catch(() => [])) {
    if (!/^(eth|en)[a-zA-Z0-9_-]+$/.test(name)) continue;
    try {
      const dir = root + "/" + name;
      if ((await read(dir + "/operstate", "utf8")).trim() === "up")
        speeds.push(Number(await read(dir + "/speed", "utf8")));
    } catch { /* interface removed or speed unknown */ }
  }
  return speeds;
}

export async function inventory({
  host = os, dirs = process.env.PATH ?? "", execFile = run, exists = installed,
  read = readFile, list = readdir,
} = {}) {
  const platform = host.platform(), cpus = host.cpus();
  const wsl = platform === "linux" && /microsoft|wsl/i.test(host.release());
  const probe = async (file, args) => {
    try { return await execFile(file, args); } catch { return ""; }
  };
  const accelerators = [];
  if (platform === "darwin") {
    const info = await probe("/usr/sbin/system_profiler", ["SPDisplaysDataType", "-json"]);
    try {
      for (const gpu of JSON.parse(info).SPDisplaysDataType) {
        const name = chip(gpu.sppci_model);
        if (name) accelerators.push({ name, cores: positive(+gpu.sppci_cores) ? +gpu.sppci_cores : null });
      }
    } catch { /* profiler unavailable */ }
  } else if (platform === "win32" || platform === "linux") {
    const smi = platform === "win32" ? "C:\\Windows\\System32\\nvidia-smi.exe" :
      wsl ? "/usr/lib/wsl/lib/nvidia-smi" : "/usr/bin/nvidia-smi";
    accelerators.push(...nvidia(await probe(smi, [
      "--query-gpu=name,memory.total,memory.free,driver_version", "--format=csv,noheader,nounits",
    ])));
  }
  const tools = ["omlx", "llama-server", "llama-bench", "ik_llama-server", "ft", "docker", "tailscale", "llama-swap", "litellm"];
  const visible = present(dirs, platform, exists);
  const speeds = await ethernet(platform, probe, read, list);
  return {
    platform, arch: host.arch(), wsl,
    cpu: cpus[0]?.model?.trim().replace(/\s+/g, " ").slice(0, 96) || null,
    logicalCpus: cpus.length || null, memoryMiB: Math.floor(host.totalmem() / 2 ** 20),
    accelerators, activeEthernetMbps: speeds.filter(positive).sort((a,b) => b - a),
    runtimes: Object.fromEntries(await Promise.all(tools.map(async name => [name, await visible(name)]))),
  };
}

function eligible(peer) {
  return peer && (peer.Tags == null || (Array.isArray(peer.Tags) && !peer.Tags.length)) &&
    !peer.Shared && !peer.ShareeNode && !peer.Sharer && !peer.AltSharerUserID && !peer.Expired &&
    (peer.KeyExpiry == null || Date.parse(peer.KeyExpiry) > Date.now());
}
export function tailnetIPv4(ip) {
  if (typeof ip !== "string" || !isIPv4(ip)) return false;
  if (ip === "100.100.100.100") return false; // Quad100, the local Tailscale service.
  const [a, b] = ip.split(".").map(Number);
  return a === 100 && b >= 64 && b <= 127;
}

const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
function normalizeDNS(name) {
  if (typeof name !== "string" || name.length > 254 || /[^a-z0-9.-]/i.test(name)) return null;
  const dns = name.replace(/\.$/, "").toLowerCase();
  return dns.length <= 253 && dns.split(".").every(part => label.test(part)) ? dns : null;
}

// Snapshot only. Tailscale Online indicates control-plane presence, never authorization.
export async function listPeers({ platform = os.platform(), execFile = run, exists = installed } = {}) {
  const unavailable = new Error("Tailscale status unavailable. Check the CLI path, sign-in and connection.");
  let status;
  try {
    for (const file of tailscalePaths(platform)) {
      if (!(await exists(file))) continue;
      status = JSON.parse(await execFile(file, ["status", "--json"]));
      break;
    }
  } catch { throw unavailable; }
  const self = status?.Self;
  if (status?.BackendState !== "Running" || !eligible(self) || !positive(self.UserID) ||
      !Array.isArray(self.TailscaleIPs) || !self.TailscaleIPs.some(tailnetIPv4) ||
      !status.Peer || typeof status.Peer !== "object" || Array.isArray(status.Peer)) throw unavailable;
  const suffix = normalizeDNS(status.CurrentTailnet?.MagicDNSSuffix ?? status.MagicDNSSuffix);
  // Count before filtering. Even an offline, tagged, or otherwise ineligible peer
  // must not silently disambiguate a name the user typed.
  const peers = [], occurrences = new Map();
  for (const peer of [self, ...Object.values(status.Peer)]) {
    const full = normalizeDNS(peer?.DNSName);
    const name = full ? full.split(".")[0] : peer?.HostName;
    const ips = Array.isArray(peer?.TailscaleIPs) ? peer.TailscaleIPs.filter(tailnetIPv4) : [];
    const keys = ips.map(ip => "ip:" + ip);
    if (typeof name === "string") keys.push("name:" + name.toLowerCase());
    if (typeof peer?.ID === "string") keys.push("id:" + peer.ID);
    for (const key of keys) occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
    if (peer === self) continue;
    if (!eligible(peer) || peer.UserID !== self.UserID || typeof peer.Online !== "boolean" ||
        !Array.isArray(peer.TailscaleIPs) || peer.InNetworkMap === false) continue;
    if (ips.length !== 1 || typeof name !== "string" || !label.test(name) || (peer.DNSName && !full)) continue;
    const dns = suffix?.endsWith(".ts.net") && full === name + "." + suffix ? full : null;
    const id = typeof peer.ID === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(peer.ID) ? peer.ID : null;
    peers.push({ keys, result: { name, ip: ips[0], online: peer.Online, dns, id } });
  }
  return peers.filter(({keys}) => keys.every(k => occurrences.get(k) === 1))
    .map(p => p.result).sort((a,b) => a.name.localeCompare(b.name));
}
