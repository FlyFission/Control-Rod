import { test } from "node:test";
import assert from "node:assert/strict";
import { inventory, listPeers } from "./inventory.mjs";

function host(platform, release = "test") {
  const mac = platform === "darwin";
  return {
    platform: () => platform, release: () => release, arch: () => mac ? "arm64" : "x64",
    cpus: () => [{ model: mac ? "Apple M5 Ultra" : "AMD Ryzen 9 5900X" }],
    totalmem: () => (mac ? 96 : 128) * 2 ** 30,
  };
}

test("Apple snapshot keeps only chip, core count and active Ethernet speed", async () => {
  const snapshot = await inventory({
    host: host("darwin"), dirs: "/private/home/bin",
    exists: async file => file.endsWith("/oMLX") || file.endsWith("/tailscale"),
    execFile: async file => ({
      "/usr/sbin/system_profiler": JSON.stringify({SPDisplaysDataType: [
        {sppci_model: "Apple M5 Ultra", sppci_cores: "64", displaySerial: "private"},
      ]}),
      "/sbin/ifconfig": "en0:\n\tinet 10.1.2.3\n\tmedia: autoselect (2500base-T <full-duplex>)\n\tstatus: active\n" +
        "en1:\n\tmedia: 10Gbase-T\n\tstatus: inactive",
    })[file],
  });
  assert.deepEqual(snapshot.accelerators, [{name: "Apple M5 Ultra", cores: 64}]);
  assert.deepEqual(snapshot.activeEthernetMbps, [2500]);
  assert.equal(snapshot.memoryMiB, 96 * 1024);
  assert.ok(snapshot.runtimes.omlx && snapshot.runtimes.tailscale);
  assert.doesNotMatch(JSON.stringify(snapshot), /private|10\.1\.2\.3|en0/);
});

const smi = "NVIDIA GeForce RTX 3080, 10240, 9340, 580.15\r\n";
test("Windows reads default locations, ignores current directory and UNC PATH entries", async () => {
  const snapshot = await inventory({
    host: host("win32"), dirs: ".;\\\\server\\share;C:\\tools",
    exists: async file => file === "C:\\tools\\llama-server.exe" || file.startsWith("\\\\") || file === "ft.exe",
    execFile: async file => file.endsWith("nvidia-smi.exe") ? smi : "2500\r\n-1\r\n",
  });
  assert.equal(snapshot.runtimes["llama-server"], true);
  assert.equal(snapshot.runtimes.ft, false);
  assert.deepEqual(snapshot.accelerators, [
    { name: "NVIDIA GeForce RTX 3080", vramMiB: 10240, freeMiB: 9340, driver: "580.15" },
  ]);
  assert.deepEqual(snapshot.activeEthernetMbps, [2500]);
});

test("WSL2 distinguishes Linux-visible resources and never tries to connect", async () => {
  const calls = [];
  const snapshot = await inventory({
    host: host("linux", "5.15.0-microsoft-standard-WSL2"), dirs: "/usr/bin",
    list: async () => ["eth0", "lo", "eth1"], read: async file => file.endsWith("speed") ? "1000\n" :
      file.includes("eth0") ? "up" : "down",
    exists: async () => true,
    execFile: async file => { calls.push(file); return smi; },
  });
  assert.equal(snapshot.wsl, true);
  assert.deepEqual(snapshot.activeEthernetMbps, [1000]);
  assert.deepEqual(calls, ["/usr/lib/wsl/lib/nvidia-smi"]);
});

test("missing tools and failed probes do not leak diagnostics or assert compatibility", async () => {
  const fail = async () => { throw new Error("/home/private/probe timed out"); };
  for (const platform of ["linux", "darwin", "win32"]) {
    const snapshot = await inventory({
      host: host(platform), dirs: "", list: fail, exists: async () => false, execFile: fail,
    });
    assert.deepEqual(snapshot.accelerators, []);
    assert.deepEqual(snapshot.activeEthernetMbps, []);
    assert.ok(Object.values(snapshot.runtimes).every(found => !found));
    assert.doesNotMatch(JSON.stringify(snapshot), /private/);
  }
});

const peer = { UserID: 123, DNSName: "rig.private.ts.net.", TailscaleIPs: ["fd7a::1", "100.65.4.3"], Online: true };
const base = { BackendState: "Running", CurrentTailnet: { MagicDNSSuffix: "private.ts.net" }, Self: { UserID: 123, TailscaleIPs: ["100.64.1.1"] }, Peer: {} };
const status = value => ({
  platform: "linux", exists: async () => true,
  execFile: async (file, args) => {
    assert.equal(file, "/usr/bin/tailscale");
    assert.deepEqual(args, ["status", "--json"]);
    return JSON.stringify(value);
  },
});
test("explicit peer listing includes only same-owner addressing and status", async () => {
  const peers = await listPeers(status({ ...base, Peer: {
    pc: { ...peer, ID: "nA234CNTRL", DNSName: "Rig.Private.ts.net.", HostName: "private", Relay: "private", Addrs: ["192.168.1.2"] },
    mac: { ...peer, DNSName: "", HostName: "Mac-2", TailscaleIPs: ["100.127.0.9"], Online: false },
  }}));
  assert.deepEqual(peers, [
    { name: "Mac-2", ip: "100.127.0.9", online: false, dns: null, id: null },
    { name: "rig", ip: "100.65.4.3", online: true, dns: "rig.private.ts.net", id: "nA234CNTRL" },
  ]);
});
test("reject shared, tagged, expired, self, spoofed and malformed peers", async () => {
  for (const invalid of [
    { UserID: 0 }, { UserID: "123" }, { UserID: 1234 }, { ShareeNode: true }, { AltSharerUserID: 123 },
    { Tags: ["tag:service"] }, { Expired: true }, { InNetworkMap: false }, { KeyExpiry: "2020-01-01T00:00:00Z" },
    { KeyExpiry: "invalid" }, { DNSName: "a\nunsafe" }, { Online: "true" },
    ...["100.100.100.100","100.64.1.1","100.63.0.1","100.128.0.1","100.064.0.2","100.64.0.256","100.64.0.2/app","127.0.0.1"]
      .map(ip => ({TailscaleIPs: [ip]})),
  ]) {
    assert.deepEqual(await listPeers(status({ ...base, Peer: { bad: { ...peer, ...invalid } }})), []);
  }
});
test("unknown owner, missing CLI, malformed output or stopped daemon fail without diagnostics", async () => {
  for (const options of [
    { exists: async () => false }, status({ ...base, BackendState: "Stopped" }), status({ ...base, Self: {} }),
    status({ ...base, Peer: [] }), { exists: async () => true, execFile: async () => "private CLI error" },
  ]) await assert.rejects(listPeers(options), /^Error: Tailscale status unavailable\./);
});

test("unverified peer DNS suffixes and invalid stable IDs cannot supply routing hints", async () => {
  for (const name of ["rig.notours.ts.net.", "rig.other.private.ts.net", "rig.private.ts.net.evil.org"]) {
    const [entry] = await listPeers(status({ ...base, Peer: { pc: { ...peer, ID: "../bad", DNSName: name } }}));
    assert.equal(entry.id, null);
    assert.equal(entry.dns, null);
  }
});

test("discard the entire ambiguous identity even if the collision is offline or ineligible", async () => {
  const selected = { ...peer, ID: "abc" };
  const other = { ...peer, ID: "xyz", Online: false, DNSName: "other.private.ts.net.", TailscaleIPs: ["100.67.0.9"] };
  for (const conflict of [
    { ID: selected.ID }, { TailscaleIPs: selected.TailscaleIPs }, { DNSName: "RIG.private.ts.net." },
    { ID: selected.ID, Tags: ["tag:notmine"] }, { UserID: 77, TailscaleIPs: selected.TailscaleIPs },
  ]) {
    assert.deepEqual(await listPeers(status({ ...base, Peer: { selected, other: { ...other, ...conflict } } })), []);
  }
});
