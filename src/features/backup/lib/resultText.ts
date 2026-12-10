import type { BackupResult } from "../type";
import { hhmm, localDate } from "./schedule";


/** "2026-12-10 02:00 ~ 02:47 · 성공 (실패 3개)" */
export function resultText(r: BackupResult): string {
  const start = new Date(r.startedAt);
  const end = new Date(r.endedAt);
  const range = `${localDate(start)} ${hhmm(start)} ~ ${localDate(end) === localDate(start) ? "" : `${localDate(end)} `}${hhmm(end)}`;
  if (r.status === "failed") return `${range} · 실패: ${r.error}`;
  return `${range} · 성공${r.failures.length ? ` (실패 ${r.failures.length}개)` : ""}`;
}
