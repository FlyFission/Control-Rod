import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../test/server.js";
import type { Request as OptimizeRequest, Result } from "../api/optimizer.js";
import { LocalModelGuide, SavedModelChat } from "./LocalModelGuide.js";

async function start() {
  const user = userEvent.setup();
  render(<LocalModelGuide />);
  const toggle = screen.getByText("Advanced · Compare hardware");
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
  expect(screen.getByRole("button", {name:"Optimize my setup"})).toBeTruthy();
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

const hardware = { platform: "darwin", arch: "arm64", memoryMiB: 98304, accelerators: [] };
const here = { id: "local", name: "This computer · port 1234", remote: false };
const there = { id: "peer", name: "studio", remote: true };
const local = { ...here, id: "one", model: "demo" };
const remote = { ...there, id: "two", model: "remote-model" };
const scan = { hardware, services: [{ ...here, models: ["demo", "new"] }], saved: [] };
const test = { ticket: "proof", firstMs: 245, tokensPerSecond: 37.2, promptTokens: 530 };

function fixture(handle: (req: OptimizeRequest) => Result | Promise<Result> | Response) {
  const messages: OptimizeRequest[] = [];
  server.use(http.post("*/chat/optimize", async ({ request }) => {
    const req = await request.json() as OptimizeRequest;
    messages.push(req);
    const res = await handle(req);
    return res instanceof Response ? res : HttpResponse.json(res);
  }));
  return messages;
}
const button = (name: string | RegExp) => screen.findByRole("button", { name });

it("checks only local servers on request, verifies the selected model, saves a ticket, asks and forgets without a shell", async () => {
  const messages = fixture(req => {
    switch (req.action) {
      case "scan": return scan;
      case "test": return { test };
      case "save": return { saved: [local] };
      case "ask": return { answer: "Test reply" };
      case "forget": return { saved: [] };
      default: throw Error("unexpected request");
    }
  });
  const user = userEvent.setup();
  render(<LocalModelGuide />);
  expect(document.body.textContent).not.toMatch(/node tools|source folder|terminal/i);
  expect(messages).toEqual([]);
  await user.click(await button("Optimize my setup"));
  expect(await screen.findByText(/96 GiB unified/)).toBeTruthy();
  expect(messages).toEqual([{action:"scan"}]);
  await user.click(await button("Test model"));
  expect(await screen.findByText(/37.2 tokens/)).toBeTruthy();
  await user.click(await button("Save connection"));
  await user.selectOptions(await screen.findByLabelText("Saved connection"), "one");
  await user.type(screen.getByLabelText("Question for demo"), "Hello");
  await user.click(await button(/Send to This computer/));
  expect(await screen.findByText("Test reply")).toBeTruthy();
  await user.click(await button("Forget"));
  await user.click(await button("Forget connection"));
  await waitFor(() => expect(screen.queryByLabelText("Saved connection")).toBeNull());
  expect(messages).toEqual([
    {action:"scan"}, {action:"test",id:here.id,model:"demo"}, {action:"save",ticket:"proof"},
    {action:"ask",id:local.id,text:"Hello"}, {action:"forget",id:local.id},
  ]);
});

it("requires a named peer and separate permission for a test after changing a model", async () => {
  const messages = fixture(req => {
    switch (req.action) {
      case "scan": return scan;
      case "peers": return { peers: [there] };
      case "models": return { services: [{...there, models:["remote-model"]}] };
      case "test": return { test: {...test,tokensPerSecond:null} };
      case "save": return { saved: [remote] };
      default: throw Error("unexpected request");
    }
  });
  const user = userEvent.setup();
  render(<LocalModelGuide />);
  await user.click(await button("Optimize my setup"));
  await user.click(await button("Test model"));
  await button("Save connection");
  await user.selectOptions(screen.getByLabelText(/Available model/), "new");
  expect(screen.queryByText("Save connection")).toBeNull();
  await user.click(await button("Find my Tailscale devices"));
  await button("Check studio");
  expect(messages.map(m=>m.action)).toEqual(["scan","test","peers"]);
  await user.click(await button("Check studio"));
  await button("Test model");
  expect(messages.at(-1)).toEqual({action:"models",id:there.id});
  expect(screen.getByText(/leave this computer/)).toBeTruthy();
  await user.click(await button("Test model"));
  expect(await screen.findByText(/Speed unavailable/)).toBeTruthy();
  expect(messages.at(-1)).toEqual({action:"test",id:there.id,model:remote.model});
  await user.click(await button("Save connection"));
  const picker = await screen.findByLabelText<HTMLSelectElement>("Saved connection");
  expect(picker.value).toBe("");
  expect(screen.queryByLabelText(/Question for/)).toBeNull();
  await user.selectOptions(picker, "two");
  expect(screen.getByText(/leaves this computer over Tailscale/)).toBeTruthy();
  await button("Send to studio");
  expect(messages.at(-1)).toEqual({action:"save",ticket:"proof"});
});

it("shows GUI setup when nothing is listening and refuses to save after a failed test", async () => {
  let first = true;
  const messages = fixture(req => {
    if (req.action === "scan" && first) {
      first = false;
      return { ...scan, services: [] };
    }
    if (req.action === "scan") return scan;
    return HttpResponse.json({ message:"The server failed the test." },{ status:409 });
  });
  const user = userEvent.setup();
  render(<LocalModelGuide />);
  await user.click(await button("Optimize my setup"));
  await user.click(await screen.findByText("Set up a model with LM Studio"));
  expect(screen.getByText(/In Discover/)).toBeTruthy();
  expect(screen.queryByText("Test model")).toBeNull();
  await user.click(await button("Scan again"));
  await user.click(await button("Test model"));
  expect((await screen.findByRole("alert")).textContent).toContain("failed the test");
  expect(screen.queryByText("Save connection")).toBeNull();
  expect(messages.map(m=>m.action)).toEqual(["scan","scan","test"]);
});

it("does not probe from the chat panel and discards questions and late responses on recipient change", async () => {
  let finish: (value: Result) => void = () => {};
  const reply = new Promise<Result>(resolve => { finish = resolve; });
  const messages = fixture(req => req.action === "saved" ? { saved: [local,remote] } : reply);
  const user = userEvent.setup();
  render(<SavedModelChat />);
  expect(messages).toEqual([]);
  await user.click(screen.getByText("Ask a saved model"));
  const picker = await screen.findByLabelText("Saved connection");
  await user.selectOptions(picker,"two");
  await user.type(screen.getByRole("textbox"),"private");
  await user.click(await button("Send to studio"));
  await waitFor(() => expect(messages).toHaveLength(2));
  await user.selectOptions(picker,"one");
  await act(async () => { finish({ answer:"Late reply" }); await reply; });
  expect(screen.queryByText("Late reply")).toBeNull();
  expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("");
  expect(messages).toEqual([{action:"saved"},{action:"ask",id:"two",text:"private"}]);
});

it("shows an owner refusal without showing server targets", async () => {
  fixture(() => HttpResponse.json({ message:"Only the owner can run this check." }, {status:403}));
  const user = userEvent.setup();
  render(<LocalModelGuide />);
  await user.click(await button("Optimize my setup"));
  expect((await screen.findByRole("alert")).textContent).toContain("Only the owner");
  expect(screen.queryByText("Find my Tailscale devices")).toBeNull();
});

it("downloads only the scanned capacity fields and can read the report in Advanced", async () => {
  const gpu = { name: "NVIDIA private label", id: "uuid", vramMiB: 10240, freeMiB: 9120 };
  const scanned = { ...hardware, platform: "linux", arch: "x64", accelerators: [gpu], device: "confidential" };
  fixture(() => ({ ...scan, hardware: scanned, saved: [remote] }));
  const user = userEvent.setup();
  render(<LocalModelGuide />);
  await user.click(screen.getByText("Advanced · Compare hardware"));
  expect(screen.queryByText("Download this hardware report")).toBeNull();
  await user.click(await button("Optimize my setup"));

  const blobs: Blob[] = [], names: string[] = [], revoked: string[] = [];
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL, click = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = (blob: Blob) => { blobs.push(blob); return "blob:hardware"; };
  URL.revokeObjectURL = url => { revoked.push(url); };
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { names.push(this.download); };
  try {
    await user.click(await button("Download this hardware report"));
    await waitFor(() => expect(revoked).toEqual(["blob:hardware"]));
  } finally {
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
    HTMLAnchorElement.prototype.click = click;
  }
  expect(names).toEqual(["controlrod-hardware.json"]);
  expect(JSON.parse(await blobs[0]!.text())).toEqual({ version: 1, hardware: {
    platform: "linux", arch: "x64", memoryMiB: hardware.memoryMiB,
    accelerators: [{name:"NVIDIA GPU",vramMiB:10240,freeMiB:9120}],
  }});
  await user.click(screen.getByText("Import hardware reports"));
  await user.upload(screen.getByLabelText("Inventory JSON"),new File([blobs[0]!], names[0]!, {type:"application/json"}));
  expect((await screen.findByRole("listitem")).textContent).toMatch(/Linux.*10 GiB VRAM/);
});
