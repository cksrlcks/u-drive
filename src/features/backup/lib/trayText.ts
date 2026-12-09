import type { BackupProgress, BackupResult } from "../type";
import { isStale, localDate } from "./schedule";

interface TrayState {
  running: boolean;
  progress: BackupProgress | null;
  last: BackupResult | null;
  lastSuccessAt: number | null;
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** 트레이 아이콘 툴팁. 무인 PC라 원격으로 들어와 아이콘만 봐도 상태를 알게 한다 */
export function trayText(s: TrayState, daily: boolean, now: Date): string {
  if (s.running) return s.progress ? `U-Drive · 백업 중 (${s.progress.libIndex}/${s.progress.libTotal})` : "U-Drive · 백업 중";
  if (s.last?.status === "failed") return `U-Drive · 백업: 실패 — ${s.last.error}`;
  const confirm = s.last?.libraries.filter((l) => l.status === "needsConfirm").length ?? 0;
  if (confirm) return `U-Drive · 백업: 확인 필요 ${confirm}개`;
  if (isStale(now, s.lastSuccessAt, daily)) return "U-Drive · 백업: 36시간 넘게 성공 없음";
  if (!s.last) return "U-Drive";
  const end = new Date(s.last.endedAt);
  const when = localDate(end) === localDate(now) ? `오늘 ${hhmm(end)}` : `${end.getMonth() + 1}월 ${end.getDate()}일 ${hhmm(end)}`;
  const fails = s.last.failures.length ? ` (실패 ${s.last.failures.length}개)` : "";
  return `U-Drive · 백업: ${when} 성공${fails}`;
}
