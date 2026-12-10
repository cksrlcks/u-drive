import { STALE_HOURS } from "../constants";

const pad = (n: number) => String(n).padStart(2, "0");

/** 로컬 시각 기준 "2026-12-10" */
export const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return localDate(new Date(y, m - 1, d + n));
}

/** 가장 최근 예약 시각이 속한 날짜. now가 오늘 time("HH:MM") 이전이면 어제 */
export function lastSlot(now: Date, time: string): string {
  const [h, m] = time.split(":").map(Number);
  const today = localDate(now);
  return now.getHours() * 60 + now.getMinutes() >= h * 60 + m ? today : addDays(today, -1);
}

/** 가장 최근 예약 시각을 아직 안 돌았으면 돌 때. 앱이 꺼져 있어 놓친 실행도 켜지면 바로 돈다 */
export const isDue = (now: Date, time: string, enabled: boolean, lastRunSlot: string | null) => enabled && lastRunSlot !== lastSlot(now, time);

export const isStale = (now: Date, lastSuccessAt: number | null, enabled: boolean) =>
  enabled && (lastSuccessAt === null || now.getTime() - lastSuccessAt > STALE_HOURS * 3600_000);

export const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
