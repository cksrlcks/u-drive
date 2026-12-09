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
