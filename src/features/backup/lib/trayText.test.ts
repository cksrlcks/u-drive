import { describe, expect, it } from "vitest";
import type { BackupResult } from "../type";
import { trayText } from "./trayText";

const now = new Date(2026, 11, 10, 9, 0);
const done = (patch: Partial<BackupResult> = {}): BackupResult => ({
  startedAt: new Date(2026, 11, 10, 2, 0).getTime(),
  endedAt: new Date(2026, 11, 10, 2, 47).getTime(),
  status: "success",
  files: 3,
  bytes: 10,
  failures: [],
  libraries: [],
  ...patch,
});
const base = { running: false, progress: null, last: null, lastSuccessAt: null };

describe("trayText", () => {
  it("shows progress while running", () => {
    expect(trayText({ ...base, running: true, progress: { libIndex: 12, libTotal: 40, libName: "a", path: "", files: 0, bytes: 0 } }, true, now)).toBe("U-Drive · 백업 중 (12/40)");
  });

  it("shows the last success time", () => {
    const last = done();
    expect(trayText({ ...base, last, lastSuccessAt: last.endedAt }, true, now)).toBe("U-Drive · 백업: 오늘 02:47 성공");
    expect(trayText({ ...base, last: done({ status: "partial", failures: [{ path: "a", reason: "b" }] }), lastSuccessAt: last.endedAt }, true, now)).toBe("U-Drive · 백업: 오늘 02:47 성공 (실패 1개)");
  });

  it("failure and confirmation outrank success", () => {
    expect(trayText({ ...base, last: done({ status: "failed", error: "디스크 공간 부족" }) }, true, now)).toBe("U-Drive · 백업: 실패 — 디스크 공간 부족");
    const libs = [1, 2].map((i) => ({ id: `r${i}`, name: "n", owner: "o", status: "needsConfirm" as const, pending: 60 }));
    expect(trayText({ ...base, last: done({ libraries: libs }), lastSuccessAt: now.getTime() }, true, now)).toBe("U-Drive · 백업: 확인 필요 2개");
  });

  it("warns when daily backup has not succeeded for 36 hours", () => {
    const old = done({ endedAt: now.getTime() - 40 * 3600_000 });
    expect(trayText({ ...base, last: old, lastSuccessAt: old.endedAt }, true, now)).toBe("U-Drive · 백업: 36시간 넘게 성공 없음");
  });

  it("a run stuck for days still shows the stale warning", () => {
    const old = done({ endedAt: now.getTime() - 40 * 3600_000 });
    const running = { ...base, running: true, progress: { libIndex: 3, libTotal: 40, libName: "a", path: "", files: 0, bytes: 0 }, last: old, lastSuccessAt: old.endedAt };
    expect(trayText(running, true, now)).toBe("U-Drive · 백업: 36시간 넘게 성공 없음 (백업 중 3/40)");
  });

  it("says daily backup is stopped when the backup side is not active", () => {
    expect(trayText(base, true, now, false)).toBe("U-Drive · 백업 멈춤: 로그인·서버 연결을 확인하세요");
    expect(trayText(base, false, now, false)).toBe("U-Drive");
  });

  it("is plain when nothing has run", () => {
    expect(trayText(base, false, now)).toBe("U-Drive");
  });
});
