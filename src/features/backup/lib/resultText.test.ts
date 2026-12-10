import { describe, expect, it } from "vitest";
import type { BackupResult } from "../type";
import { resultText } from "./resultText";

const r = (patch: Partial<BackupResult> = {}): BackupResult => ({
  startedAt: new Date(2026, 11, 10, 2, 0).getTime(),
  endedAt: new Date(2026, 11, 10, 2, 47).getTime(),
  status: "success",
  files: 1,
  bytes: 1,
  failures: [],
  libraries: [],
  ...patch,
});

describe("resultText", () => {
  it("shows start, end and outcome", () => {
    expect(resultText(r())).toBe("2026-12-10 02:00 ~ 02:47 · 성공");
    expect(resultText(r({ status: "partial", failures: [{ path: "a", reason: "b" }] }))).toBe("2026-12-10 02:00 ~ 02:47 · 성공 (실패 1개)");
    expect(resultText(r({ status: "failed", error: "디스크 공간 부족" }))).toBe("2026-12-10 02:00 ~ 02:47 · 실패: 디스크 공간 부족");
  });

  it("shows the end date when the run crossed midnight", () => {
    expect(resultText(r({ endedAt: new Date(2026, 11, 11, 1, 5).getTime() }))).toBe("2026-12-10 02:00 ~ 2026-12-11 01:05 · 성공");
  });
});
