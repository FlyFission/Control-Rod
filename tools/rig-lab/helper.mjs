// NVIDIA Docker path only. Source and scope of the example in README.md.
// No container launches, pairing, port probes or automatic policy changes.
export function helperCheck(hardware) {
  const issues = [];
  if (!["linux","win32"].includes(hardware.platform) || hardware.arch !== "x64")
    issues.push("This check covers x64 Linux and Windows only.");
  if (!hardware.runtimes.docker) issues.push("Docker CLI not found. Check Docker and container GPU access.");
  const cards = hardware.accelerators.filter(c=>/\bGeForce RTX [345]0\d\d\b/.test(c.name));
  if (!cards.length) issues.push("No supported GeForce RTX 30/40/50 series detected by this narrow check.");
  else if (!cards.some(c=>parseInt(c.driver,10)>=580))
    issues.push("Check the NVIDIA driver. The helper image needs 580 or newer.");
  else if (!cards.some(c=>parseInt(c.driver,10)>=580 && c.freeMiB >= Math.ceil(7.7*1024)))
    issues.push("Could not confirm 7.7 GiB free on a single qualifying GPU for this example.");
  const notes = [
    "Verify container GPU access, disk space, model support and actual participation with the oMLX checks and logs.",
    "Pairing uses LAN HTTP and can copy model files. Use only a trusted network and synthetic inputs.",
  ];
  if (hardware.wsl || hardware.platform === "win32")
    notes.push("Windows with the WSL 2 backend is experimental. Check the container memory limit separately.");
  if (!hardware.activeEthernetMbps.some(speed=>speed>=5000))
    notes.push("No 5 Gb/s Ethernet link confirmed. Measure the actual path and check whether Auto uses the helper.");
  return {example:"oMLX CUDA helper · Qwen3.8 27B 8-bit", issues, notes,
    next:issues.length ? "Resolve or manually verify these checks first." : "Candidate for a manual A/B test only."};
}
