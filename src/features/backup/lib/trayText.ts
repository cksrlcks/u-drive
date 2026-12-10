import type { BackupProgress, BackupResult } from "../type";
import { hhmm, isStale, localDate } from "./schedule";

interface TrayState {
  running: boolean;
  progress: BackupProgress | null;
  last: BackupResult | null;
  lastSuccessAt: number | null;
}


/** 트레이 아이콘 툴팁. 무인 PC라 원격으로 들어와 아이콘만 봐도 상태를 알게 한다. active = 예약 실행이 돌 수 있는 상태(로그인·관리자 확인됨) */
export function trayText(s: TrayState, daily: boolean, now: Date, active = true): string {
  if (!active) return daily ? "U-Drive · 백업 멈춤: 로그인·서버 연결을 확인하세요" : "U-Drive";
  const stale = isStale(now, s.lastSuccessAt, daily);
  if (s.running) {
    const at = s.progress ? `${s.progress.libIndex}/${s.progress.libTotal}` : "";
    // 멈춘 실행이 며칠씩 "백업 중"으로만 보이지 않게 오래됨 경고를 앞에 둔다(첫 백업 중에는 성공 기록이 없어 제외)
    if (stale && s.lastSuccessAt !== null) return `U-Drive · 백업: 36시간 넘게 성공 없음 (백업 중${at ? ` ${at}` : ""})`;
    return at ? `U-Drive · 백업 중 (${at})` : "U-Drive · 백업 중";
  }
  if (s.last?.status === "failed") return `U-Drive · 백업: 실패 — ${s.last.error}`;
  const confirm = s.last?.libraries.filter((l) => l.status === "needsConfirm").length ?? 0;
  if (confirm) return `U-Drive · 백업: 확인 필요 ${confirm}개`;
  if (stale) return "U-Drive · 백업: 36시간 넘게 성공 없음";
  if (!s.last) return "U-Drive";
  const end = new Date(s.last.endedAt);
  const when = localDate(end) === localDate(now) ? `오늘 ${hhmm(end)}` : `${end.getMonth() + 1}월 ${end.getDate()}일 ${hhmm(end)}`;
  const fails = s.last.failures.length ? ` (실패 ${s.last.failures.length}개)` : "";
  return `U-Drive · 백업: ${when} 성공${fails}`;
}
