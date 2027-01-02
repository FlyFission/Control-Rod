import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { LocalModelGuide } from "./LocalModelGuide.js";

async function start() {
  const user = userEvent.setup();
  render(<LocalModelGuide />);
  const toggle = screen.getByText("Find a local model");
  expect(toggle.closest("details")?.open).toBe(false);
  await user.click(toggle);
  return user;
}

it("gives an estimate without setup, switches hardware and never adds RAM to VRAM", async () => {
  const user = await start();
  await user.selectOptions(screen.getByLabelText("Hardware"), "apple");
  await user.type(screen.getByLabelText("Memory (GiB)"), "96");
  expect(screen.getByRole("status").textContent).toContain("oMLX");
  expect(screen.getByRole("status").textContent).toContain("16,384");
  await user.selectOptions(screen.getByLabelText("Priority"), "fast");
  expect(screen.getByRole("status").textContent).toContain("4,096");
  await user.selectOptions(screen.getByLabelText("Hardware"), "nvidia");
  expect(screen.getByRole("status").textContent).not.toContain("oMLX");
  await user.type(screen.getByLabelText("VRAM (GiB)"), "10");
  expect(screen.getByRole("status").textContent).toContain("GPU");
  await user.selectOptions(screen.getByLabelText("Hardware"), "cpu");
  expect(screen.getByRole("status").textContent).toContain("host RAM");
  await user.clear(screen.getByLabelText("Memory (GiB)"));
  await user.type(screen.getByLabelText("Memory (GiB)"), "3");
  expect(screen.getByRole("status").textContent).toContain("No model");
});

it("uses free GPU memory in a local report, rejects malformed or oversized replacements and clears stale results", async () => {
  const user = await start();
  await user.click(screen.getByText("Import hardware reports"));
  const upload = (value: string) => user.upload(screen.getByLabelText("Inventory JSON"), new File([value], "rig.json", {type:"application/json"}));
  const card = {name:"NVIDIA private label", vramMiB:24576, freeMiB:0};
  const report = {version:1, hardware:{platform:"win32", arch:"x64", memoryMiB:65536, accelerators:[card]}};
  await upload(JSON.stringify(report));
  await screen.findByText(/host RAM/);
  expect(document.body.textContent).not.toContain("private label");
  await user.selectOptions(screen.getByLabelText("Priority"), "context");
  expect(screen.getByRole("status").textContent).toContain("131,072");
  for (const value of ["invalid", '{"version":1}', JSON.stringify(report).replace("24576", "-1"), JSON.stringify(report) + " ".repeat(70000)]) {
    await upload(value);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("status").textContent).not.toContain("host RAM");
  }
  await upload(JSON.stringify(report));
  await user.click(await screen.findByRole("button", {name:"Enter manually"}));
  expect(screen.getByLabelText("Memory (GiB)")).toBeTruthy();
});

it("offers Chat setup immediately and compares separate reports with one priority and no private labels", async () => {
  const user = await start();
  expect(screen.getByText("node tools/rig-lab/run.mjs setup")).toBeTruthy();
  await user.click(screen.getByText("Import hardware reports"));
  const inventory = (hardware: object) => new File([JSON.stringify({version:1, hardware})], "private.json", {type:"application/json"});
  const apple = inventory({platform:"darwin", arch:"arm64", memoryMiB:98304, accelerators:[]});
  const windows = inventory({platform:"win32", arch:"x64", memoryMiB:131072, accelerators:[{name:"NVIDIA private", vramMiB:10240}]});
  const small = inventory({platform:"private platform", arch:"x64", memoryMiB:2048, accelerators:[]});
  const upload = (files: File[]) => user.upload(screen.getByLabelText("Inventory JSON"), files);
  await upload([apple, windows, small]);
  const rows = await screen.findAllByRole("listitem");
  expect(rows).toHaveLength(3);
  expect(rows[0]?.textContent).toMatch(/Apple silicon · 96 GiB unified.*oMLX.*16,384/);
  expect(rows[1]?.textContent).toMatch(/Windows · 128 GiB RAM · NVIDIA · 10 GiB VRAM.*llama.cpp.*16,384/);
  expect(rows[2]?.textContent).toContain("No model");
  expect(document.body.textContent).not.toContain("private");
  await user.selectOptions(screen.getByLabelText("Priority"), "fast");
  expect(rows[0]?.textContent).toContain("4,096");
  expect(rows[1]?.textContent).toContain("4,096");
  await upload(Array(8).fill(apple));
  expect(await screen.findAllByRole("listitem")).toHaveLength(8);
  for (const bad of [Array(9).fill(apple), [apple, inventory({})]]) {
    await upload(bad);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("listitem")).toBeNull();
  }
});
