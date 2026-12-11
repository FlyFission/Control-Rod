// Findings from live card runs (Dec 11, Ubuntu): a held check always said "install Codex", whatever
// the chosen checker and whatever the real reason. These pin the plain words for each cause.
import { describe, expect, it } from "vitest";
import { type SeatFacts, independentCheckHold, readyNotes, whyUnavailable } from "../src/seat-swaps.js";

const facts = (over: Partial<SeatFacts> = {}): SeatFacts => ({ status: new Map(), benched: new Set(), offered: [], ...over });
const status = (entries: Record<string, { ready: boolean; reason?: string }>) => new Map(Object.entries(entries));

describe("a held check names the chosen checker, the real reason and the one fix", () => {
  it("names Grok, not Codex, when Grok is the chosen checker and needs an update", () => {
    const f = facts({ author: "claude", offered: ["claude"], status: status({ grok: { ready: false, reason: 'Grok CLI "1.0.77" is installed, but it is older than 1.0.92, the first version Control Rod can fence. Update Grok CLI' } }) });
    expect(independentCheckHold("grok", f)).toBe("Grok can't check this card because it needs an update. Update Grok in Setup.");
  });

  it("says Codex is signed out, not missing, when it is installed but not signed in", () => {
    const f = facts({ author: "claude", status: status({ codex: { ready: false, reason: "codex is installed but not signed in (`codex login status` exit 1). Sign in yourself with `codex login`; Control Rod never does" } }) });
    expect(independentCheckHold("codex", f)).toBe("Codex can't check this card because it is signed out. Sign in to Codex.");
  });

  it("says isn't installed only when the agent was not found", () => {
    expect(independentCheckHold("codex", facts({ author: "claude" }))).toBe("Codex can't check this card because it isn't installed. Install Codex, then open Setup.");
    const f = facts({ author: "claude", status: status({ agy: { ready: false, reason: "agy cannot be found or its executable read to record which version it is: not found" } }) });
    expect(independentCheckHold("agy", f)).toBe("Antigravity can't check this card because it isn't installed. Install Antigravity, then open Setup.");
  });

  it("says turned off when the person switched it off in Setup", () => {
    expect(independentCheckHold("codex", facts({ author: "claude", benched: new Set(["codex"]) }))).toBe("Codex can't check this card because it is turned off in Setup. Turn Codex on in Setup.");
  });

  it("sends any other refusal to Setup, never guessing a cause", () => {
    const f = facts({ author: "claude", status: status({ codex: { ready: false, reason: "codex is installed but `codex --version` did not answer (exit 1): boom" } }) });
    expect(independentCheckHold("codex", f)).toBe("Codex can't check this card because it isn't ready. Open Setup to see why.");
  });

  it("with no checker chosen, or the author chosen, says the author wrote it and nothing else is ready", () => {
    const line = "Claude wrote this card, so it can't also check it, and no other agent is ready. Turn on another agent in Setup.";
    expect(independentCheckHold(undefined, facts({ author: "claude" }))).toBe(line);
    expect(independentCheckHold("claude", facts({ author: "claude" }))).toBe(line);
    expect(independentCheckHold(undefined, facts({ author: "claude" }), ["codex", "claude"])).toBe(line);
  });

  it("with no checker chosen, names the first checker this computer has and why it can't run", () => {
    const f = facts({ author: "claude", status: status({ codex: { ready: false, reason: "codex is installed but not signed in" } }) });
    expect(independentCheckHold(undefined, f, ["codex", "claude", "agy"])).toBe("Codex can't check this card because it is signed out. Sign in to Codex.");
  });
});

describe("review round 1 findings", () => {
  it("says an agent that is ready but left out by the card's lane is not allowed here, not 'isn't ready'", () => {
    expect(independentCheckHold("codex", facts({ author: "claude", offered: ["claude"], daemonOffered: ["claude", "codex"] }))).toBe(
      "Codex can't check this card because it isn't allowed on this card's lane. Pick another agent for this card.",
    );
    expect(whyUnavailable("codex", facts({ status: status({ codex: { ready: true } }) }))).toBe("not-allowed");
  });

  it("under the owner's signed same-agent policy, gives the real reason the author can't check", () => {
    const f = facts({ author: "claude", status: status({ claude: { ready: false, reason: "claude is installed but not signed in" } }) });
    expect(independentCheckHold("claude", f, [], true)).toBe("Claude can't check this card because it is signed out. Sign in to Claude.");
  });
});

describe("why a chosen author did not take the card", () => {
  it("says a ready agent that cannot work in a repo cannot, for a checkout run", () => {
    expect(whyUnavailable("grok", facts({ offered: ["grok", "claude"], checkoutAuthors: ["claude", "codex"] }))).toBe("no-checkout");
  });

  it("reads the daemon's stored status, and an unreadable one as nothing reported", () => {
    const notes = readyNotes(JSON.stringify({ runtimes: [{ runtime: "codex", ready: false, reason: "too old: update" }] }));
    expect(notes.get("codex")).toEqual({ ready: false, reason: "too old: update" });
    expect(readyNotes("{nope").size).toBe(0);
    expect(readyNotes(undefined).size).toBe(0);
  });
});
