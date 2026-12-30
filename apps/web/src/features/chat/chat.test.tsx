import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { readEvents, type Turn } from "./client.js";
import { Answer, branch } from "./Transcript.js";
import { buildCommands, filterCommands } from "../../places/commands.js";
import { PLACES } from "../../places/places.js";

describe("private chat", () => {
  it("renders a split UTF-8 delta before completion, skips replays and rejects gaps", async () => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const bytes = new ReadableStream<Uint8Array>({ start(c) { source = c; } });
    const emit = vi.fn();
    const pending = readEvents(bytes, 0, emit);
    const data = new TextEncoder().encode('data: {"kind":"delta","seq":1,"text":"✓"}\r\n\r\n');
    for (const b of data) source.enqueue(Uint8Array.of(b));
    await vi.waitFor(() => expect(emit).toHaveBeenCalledWith({ kind: "delta", seq: 1, text: "✓" }));
    source.enqueue(data);
    source.enqueue(new TextEncoder().encode('data: {"kind":"finished","text":"","state":"completed","seq":3}\n\n'));
    await expect(pending).rejects.toThrow("Missing");
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it.each([
    { kind: "delta", turnId: "wrong" },
    { kind: "hidden" },
    { kind: "link", link: { url: "javascript:alert(1)", title: "x" } },
    { kind: "reply", state: "running" },
    { kind: "finished", state: "running" },
    { kind: "delta", text: "x".repeat(65537) },
  ])("rejects untrusted stream metadata before painting", async frame => {
    const payload = JSON.stringify({ seq: 1, text: "answer", turnId: "turn", ...frame });
    const emit = vi.fn();
    await expect(readEvents(new Response("data: " + payload + "\n\n").body!, 0, emit, "turn")).rejects.toThrow();
    expect(emit).not.toHaveBeenCalled();
  });

  it("isolates sibling versions even in a long thread", () => {
    const turns = Array.from({ length: 200 }, (_, i) => ({ turnId: String(i), parentTurnId: i ? String(i - 1) : null } as Turn));
    const other = { turnId: "edit", parentTurnId: "1" } as Turn;
    expect(branch([...turns, other]).map(t => t.turnId)).toEqual(["0", "1", "edit"]);
    expect(branch([...turns, other], "199")).toEqual(turns);
  });

  it("keeps Markdown and partial answers inert", () => {
    const text = '<img src="https://example.invalid"> ![remote](https://example.invalid) [run](javascript:alert(1))';
    // Every prefix is what a streaming answer looks like at some moment.
    for (let end = 1; end <= text.length; end++) {
      const { container, unmount } = render(<Answer text={text.slice(0, end)} />);
      expect(container.querySelector("img,script,iframe")).toBeNull();
      for (const a of container.querySelectorAll("a")) expect(a.getAttribute("href")).toMatch(/^https?:/);
      expect(container.textContent).not.toContain("javascript:alert(1) ");
      unmount();
    }
  });

  it("only exposes destinations with the capability", () => {
    expect(filterCommands(buildCommands({ places: PLACES }), "chat")).toHaveLength(0);
    const commands = buildCommands({ places: PLACES, chat: true });
    expect(filterCommands(commands, "chat")[0]?.target.to).toBe("/chat");
    expect(filterCommands(commands, "code")[0]?.target.to).toBe("/");
  });
});

it("a place read at another version opens that version", () => {
  const opened: [string, number][] = [];
  const { getByRole, unmount } = render(<Answer text={"It was 3 (`src/pump.ts@0123456789ab:3-5`)."} openPlace={(path, line) => opened.push([path, line])} />);
  getByRole("button").click();
  expect(opened).toEqual([["src/pump.ts@0123456789ab", 3]]);
  unmount();
});
