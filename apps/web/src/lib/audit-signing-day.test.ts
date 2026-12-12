// Audit reproducer AUD-5 (bug audit D8C85FB0-AUDIT-BUGS). Fails on the audited commit.
//
// noteSigned and signedToday (src/lib/signing.ts:129 and :144) count a person's passkey steps
// "today" in this browser, but take the day from toISOString(), which is the UTC day. West of UTC
// the count resets in the evening (19:00 in New York in winter), so steps signed an hour apart on
// the same local day are counted as different days and the "three today" offer comes late.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { noteSigned, signedToday } from "./signing.js";

describe("AUD-5: passkey steps are counted per local day", () => {
  let tz: string | undefined;
  beforeEach(() => {
    tz = process.env.TZ;
    process.env.TZ = "America/New_York";
    localStorage.clear();
  });
  afterEach(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
    localStorage.clear();
  });

  it("two steps at 18:30 and 19:30 on 25 November in New York are the same day", () => {
    const evening = new Date("2026-11-25T23:30:00Z"); // 18:30 in New York (EST, UTC-5)
    const later = new Date("2026-11-26T00:30:00Z"); // 19:30 the same evening
    expect(evening.getDate()).toBe(later.getDate()); // the same local day here
    expect(noteSigned("accept", evening)).toBe(1);
    expect(noteSigned("accept", later)).toBe(2);
    expect(signedToday("accept", later)).toBe(2);
  });
});
