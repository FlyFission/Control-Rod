import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { DaemonPresence } from "./daemon.js";
import { NO_READING, SEVERITY_COLOR, severityOf, toneOf } from "./severity.js";
import { STATE_INFO } from "../components/StateMark.js";
import { ALARM_KINDS, activeAlarms } from "../components/terminal-alarms.js";
import { councilReadiness } from "./usage-limits.js";
import { stepsAsMet } from "./signing.js";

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
    expect(notice.tagName).toBe("P");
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
});

describe("red and amber come only from the rule", () => {
  // Status colours in code are taken from lib/severity.ts (SEVERITY_COLOR), never typed in place.
  const src = join(dirname(fileURLToPath(import.meta.url)), "..");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return files(path);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
    });

  it("leaves no var(--stuck) or var(--needs) in code outside lib/severity.ts", () => {
    const offenders = files(src)
      .filter((f) => !f.endsWith(join("lib", "severity.ts")))
      .filter((f) => {
        const code = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
        return /var\(--(?:stuck|needs)\)/.test(code);
      })
      .map((f) => f.slice(src.length));
    expect(offenders).toEqual([]);
  });
});
