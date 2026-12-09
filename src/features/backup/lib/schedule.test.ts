import { describe, expect, it } from "vitest";
import { addDays, localDate } from "./schedule";

describe("dates", () => {
  it("localDate uses local time", () => {
    expect(localDate(new Date(2026, 11, 10, 1, 0))).toBe("2026-12-10");
  });

  it("addDays crosses months", () => {
    expect(addDays("2026-12-10", -30)).toBe("2026-11-10");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

import { isDue, isStale, lastSlot } from "./schedule";

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);

describe("schedule", () => {
  it("lastSlot is today once the time has passed, otherwise yesterday", () => {
    expect(lastSlot(at(10, 1, 59), "02:00")).toBe("2026-12-09");
    expect(lastSlot(at(10, 2, 0), "02:00")).toBe("2026-12-10");
  });

  it("isDue runs once per slot", () => {
    expect(isDue(at(10, 2, 1), "02:00", true, "2026-12-09")).toBe(true);
    expect(isDue(at(10, 2, 1), "02:00", true, "2026-12-10")).toBe(false);
    expect(isDue(at(10, 2, 1), "02:00", false, "2026-12-09")).toBe(false);
  });

  it("isDue catches up a missed slot from yesterday", () => {
    expect(isDue(at(10, 1, 0), "02:00", true, "2026-12-08")).toBe(true);
  });

  it("isStale warns after 36 hours without success", () => {
    const now = at(10, 12);
    expect(isStale(now, now.getTime() - 37 * 3600_000, true)).toBe(true);
    expect(isStale(now, now.getTime() - 35 * 3600_000, true)).toBe(false);
    expect(isStale(now, null, true)).toBe(true);
    expect(isStale(now, null, false)).toBe(false);
  });
});
