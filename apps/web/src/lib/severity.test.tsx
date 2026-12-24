import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { DaemonPresence } from "./daemon.js";
import { NO_READING, SEVERITY_COLOR, severityOf, toneOf } from "./severity.js";
import { STATE_INFO } from "../components/StateMark.js";
import { ALARM_KINDS, activeAlarms, openFailure } from "../components/terminal-alarms.js";
import { ApiError } from "../api/client.js";
import { councilReadiness } from "./usage-limits.js";
import { ALL_SIGNED, cardFlowLine, isHighConsequence, stepsAsMet } from "./signing.js";

// The notice reads the daemon's presence from a query; each case here sets it directly.
let presence: DaemonPresence = { state: "unknown" } as DaemonPresence;
vi.mock("./daemon.js", async (load) => ({ ...(await load<typeof import("./daemon.js")>()), useDaemonPresence: () => presence }));
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children?: import("react").ReactNode }) => <a href="/setup">{children}</a> }));
const { DaemonNotice, daemonNoticeText } = await import("../components/DaemonNotice.js");

afterEach(cleanup);

describe("the one severity rule", () => {
  it("is red only for stuck work and SCRAM, amber only when a person must act, grey for setup and unknown readings", () => {
    expect(severityOf("scram")).toBe("alarm");
    expect(severityOf("stuck")).toBe("alarm");
    expect(severityOf("person-must-act")).toBe("attention");
    expect(severityOf("setup")).toBe("note");
    expect(severityOf("unknown")).toBe("note");
    expect(severityOf("normal")).toBe("quiet");
    expect(SEVERITY_COLOR.alarm).toBe("var(--stuck)");
    expect(SEVERITY_COLOR.attention).toBe("var(--needs)");
    expect(SEVERITY_COLOR.note).not.toMatch(/stuck|needs|changed/);
    expect([toneOf("note"), toneOf("quiet")]).toEqual(["note", "ok"]);
  });
});

describe("the board's agent notice", () => {
  const setup: DaemonPresence[] = [
    { state: "never" },
    { state: "practice-only" },
    { state: "no-agent", reasons: ["claude: not signed in"] },
    { state: "no-agent", reasons: ["claude: qualified on WSL2, not on windows"] },
  ] as DaemonPresence[];

  it.each(setup)("is one grey line, never red or amber, for a machine not set up yet ($state)", (p) => {
    presence = p;
    const { container } = render(<DaemonNotice running={0} />);
    const notice = container.querySelector(".daemon-notice")!;
    expect(notice.getAttribute("data-severity")).toBe("note");
    expect(notice.classList.contains("sev-note")).toBe(true);
    // One row, and the detail reachable by keyboard and screen reader, not only a hover title.
    const more = notice.querySelector("details")!;
    expect(more.querySelector("summary")?.textContent).toBe(daemonNoticeText(p)!.title);
    expect(more.textContent).toContain(daemonNoticeText(p)!.detail);
    expect(notice.hasAttribute("title")).toBe(false);
    expect(container.innerHTML).not.toMatch(/stuck|needs|error/);
  });

  it("raises the alarm only when work is stuck: the daemon went silent", () => {
    presence = { state: "silent", since: "2026-12-13T10:00:00Z" } as DaemonPresence;
    expect(daemonNoticeText(presence)?.severity).toBe("alarm");
    render(<DaemonNotice running={1} />);
    expect(screen.getByRole("status").getAttribute("data-severity")).toBe("alarm");
  });

  it("is quiet when agents can run", () => {
    presence = { state: "ok" } as DaemonPresence;
    const { container } = render(<DaemonNotice running={0} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("the terminal's alarm list", () => {
  it("takes its levels from the rule, and a card with no folder raises nothing", () => {
    const red = Object.entries(ALARM_KINDS).filter(([, k]) => k.level === "alarm").map(([id]) => id);
    expect(red).toEqual(["run-stalled"]);
    expect(activeAlarms({ shell: "refused", agentName: "Claude Code" })).toEqual([]);
  });
});

describe("a terminal that does not open", () => {
  it("is greyed information only for the refusals that mean it cannot open here; anything else is a lost shell", () => {
    expect(openFailure(new ApiError(409, "no-card-folder", "x"))).toEqual({ state: "refused", retry: false });
    expect(openFailure(new ApiError(409, "card-hidden-agent-config", "x")).state).toBe("refused");
    expect(openFailure(new ApiError(409, "card-folder-gone", "x"))).toEqual({ state: "refused", retry: true });
    expect(openFailure(new ApiError(409, "too-many-terminals", "x"))).toEqual({ state: "refused", retry: true });
    for (const e of [new ApiError(500, "internal", "x"), new ApiError(401, "signed-out", "x"), new ApiError(409, "daemon-missing", "x"), new TypeError("Failed to fetch")])
      expect(openFailure(e).state, String(e)).toBe("failed");
  });
});

describe("the Plant legend", () => {
  it("gives amber to Needs you alone and red to Stuck alone", () => {
    const amber = Object.values(STATE_INFO).filter((s) => s.color === SEVERITY_COLOR.attention).map((s) => s.label);
    const red = Object.values(STATE_INFO).filter((s) => s.color === SEVERITY_COLOR.alarm).map((s) => s.label);
    expect(amber).toEqual(["Needs you"]);
    expect(red).toEqual(["Stuck"]);
  });

  it("paints Input changed in a colour that is not amber", () => {
    const tokens = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "design", "tokens.css"), "utf8");
    const values = (name: string) => [...tokens.matchAll(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "gi"))].map((m) => m[1]!.toLowerCase());
    const changed = values("changed");
    expect(changed.length).toBeGreaterThan(0);
    for (const c of changed) {
      expect(values("needs")).not.toContain(c);
      // Grey: red, green and blue within a small band of each other.
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
      expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!), c).toBeLessThan(40);
    }
  });
});

describe("readings not taken yet", () => {
  it("say there is no reading, never that all is healthy", () => {
    expect(councilReadiness([], Date.now()).summary).toBe(NO_READING);
  });
});

describe("signing words follow the real setting", () => {
  it("says press, not passkey, while passkeys are off", () => {
    const all = { release: "passkey", accept: "passkey", return: "passkey", reject: "passkey" } as const;
    expect(stepsAsMet(all, "off")).toEqual({ release: "click", accept: "click", return: "click", reject: "click" });
    expect(stepsAsMet(all, "on")).toEqual(all);
    expect(stepsAsMet({ ...all, release: "auto" }, "off").release).toBe("auto");
  });

  it("keeps the passkey for Safety and Material work, which the server always signs", () => {
    const light = { release: "auto", accept: "auto", return: "click", reject: "click" } as const;
    expect(stepsAsMet(light, "off", { highConsequence: true })).toEqual(ALL_SIGNED);
    expect(cardFlowLine(stepsAsMet(ALL_SIGNED, "off", { highConsequence: true }))).toMatch(/passkey/);
    expect([isHighConsequence("safety"), isHighConsequence("material"), isHighConsequence("general-service")]).toEqual([true, true, false]);
  });

  it("names neither a passkey nor a press while the setting is still being read", () => {
    const line = cardFlowLine(stepsAsMet(ALL_SIGNED, undefined));
    expect(line).not.toMatch(/passkey|press/i);
    expect(stepsAsMet(ALL_SIGNED, undefined).accept).toBe("sign");
  });
});

describe("red and amber come only from the rule", () => {
  // Status colours in code are taken from lib/severity.ts (SEVERITY_COLOR), never typed in place:
  // neither as var(--stuck) / var(--needs) nor read by name (token("--stuck"), getPropertyValue("--needs")).
  const src = join(dirname(fileURLToPath(import.meta.url)), "..");
  const files = (dir: string, ext: RegExp): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return files(path, ext);
      return ext.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
    });
  const strip = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

  /** Code that reads a status colour by name, each with why it is red or amber. */
  const NAMED_IN_CODE: Record<string, string> = {
    "/components/CardTerminal.tsx": "a command that exited non-zero, marked red in xterm's scroll ruler (terminal-marks.ts), which takes a colour value",
  };

  it("leaves no var(--stuck) or var(--needs) in code outside lib/severity.ts, and reads them by name only where listed", () => {
    const offenders = files(src, /\.tsx?$/)
      .filter((f) => !f.endsWith(join("lib", "severity.ts")))
      .flatMap((f) => {
        const code = strip(readFileSync(f, "utf8"));
        const rel = f.slice(src.length).split("\\").join("/");
        if (/var\(--(?:stuck|needs)\)/.test(code)) return [`${rel}: var()`];
        if (/["'`]--(?:stuck|needs)["'`]/.test(code) && !(rel in NAMED_IN_CODE)) return [`${rel}: by name`];
        return [];
      });
    expect(offenders).toEqual([]);
  });

  /**
   * The terminal's stylesheet, whose levels this rule set (terminal-alarms.ts): every rule that paints
   * red or amber, by selector, with the level it shows. A new one is added here on purpose, or the
   * test fails. The other stylesheets are not scanned yet; their red and amber predate the rule.
   */
  const TERMINAL_CSS: Record<string, "stuck" | "needs"> = {
    // The annunciator's levels and its alarm tiles.
    '.ct-lamp[data-level="alarm"] .ct-lamp-dot': "stuck",
    '.ct-lamp[data-level="alert"] .ct-lamp-dot': "needs",
    '.ct-tile[data-level="alarm"]': "stuck",
    '.ct-tile[data-level="alert"]': "needs",
    ".ct-tile-first": "stuck",
    ".ct-act-alarm": "stuck",
    // The answer to a blocking question: a person must act.
    ".ct-answer": "needs",
    // A destructive action (End terminal), red as every danger button.
    ".ct-menu-list > button.danger": "stuck",
    // A shell that lost its connection: Start again, a person's action.
    '.ct-seg[data-state="failed"] .ct-dot': "needs",
    // A run that ended without a result: stuck.
    '.ct-seg[data-run="failed"], .ct-seg[data-run="lost"]': "stuck",
    '.rs-strip-line strong[data-state="failed"]': "stuck",
    '.rs-tick[data-status="failed"]': "stuck",
    '.rs-note[data-kind="problem"]': "stuck",
    // The usage window: nearly used up asks the person to act; used up stops work.
    '.ct-seg[data-level="warn"]': "needs",
    '.ct-ctx[data-level="warn"]': "needs",
    '.ct-ctx[data-level="full"], .ct-seg[data-level="full"]': "stuck",
    // The run's own content: a tool call that failed, a line deleted in a diff.
    '.ct-e-result[data-ok="no"], .ct-e-error': "stuck",
    '.ct-e-result[data-ok="no"] .ct-e-head, .ct-e-error .ct-e-head, .ct-e-error .ct-block': "stuck",
    ".ct-d-del": "stuck",
    // The run story's notices: a step it skipped, a note the person should read (RunStoryView.tsx).
    ".rs-skipnote": "needs",
    '.rs-tick[data-status="skipped"]': "needs",
    ".rs-note": "needs",
  };

  it("paints red and amber in the terminal's stylesheet only on its listed selectors", () => {
    const css = strip(readFileSync(join(src, "components", "card-terminal.css"), "utf8"));
    const found: Record<string, string> = {};
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const used = [...new Set([...m[2]!.matchAll(/var\(--(stuck|needs)\)/g)].map((x) => x[1]!))];
      if (used.length) found[m[1]!.trim().replace(/\s+/g, " ")] = used.join(",");
    }
    expect(found).toEqual(TERMINAL_CSS);
  });
});
