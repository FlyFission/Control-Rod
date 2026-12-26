import { describe, expect, it } from "vitest";
import { CRASH_RELOAD_WINDOW_MS, crashRecoveryAction } from "./crash-recovery.js";

describe("crashRecoveryAction", () => {
  it("ignores clean-exit regardless of prior reload timestamps", () => {
    expect(crashRecoveryAction("clean-exit", 1_000, null)).toBe("ignore");
    expect(crashRecoveryAction("clean-exit", 10_000, 5_000)).toBe("ignore");
  });

  it("reloads on first crash, asks on second crash 10s later, and reloads again 61s later", () => {
    const t0 = 1_000_000;
    expect(crashRecoveryAction("crashed", t0, null)).toBe("reload");
    expect(crashRecoveryAction("crashed", t0 + 10_000, t0)).toBe("ask");
    expect(crashRecoveryAction("crashed", t0 + 59_999, t0)).toBe("ask");
    expect(crashRecoveryAction("crashed", t0 + CRASH_RELOAD_WINDOW_MS, t0)).toBe("reload");
    expect(crashRecoveryAction("oom", t0 + 61_000, t0)).toBe("reload");
  });

  it("handles non-clean exit reasons consistently and respects custom windowMs", () => {
    expect(crashRecoveryAction("killed", 5_000, null, 10_000)).toBe("reload");
    expect(crashRecoveryAction("abnormal-exit", 14_999, 5_000, 10_000)).toBe("ask");
    expect(crashRecoveryAction("launch-failed", 15_000, 5_000, 10_000)).toBe("reload");
  });
});
