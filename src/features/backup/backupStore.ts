import { useSyncExternalStore } from "react";
import { getPrefs } from "@/features/settings/appPrefs";
import { isTauri } from "@/features/shell/platform";
import { logError } from "@/lib/errorLog";
import type { BackupSource } from "@/storage/StorageProvider";
import { DEFAULT_DIR } from "./constants";
import { runBackup } from "./lib/runBackup";
import { tauriBackupFs } from "./native";
import type { BackupProgress, BackupResult } from "./type";

export interface BackupState {
  running: boolean;
  progress: BackupProgress | null;
  last: BackupResult | null;
  /** 마지막으로 끝까지 돈(실패가 아닌) 실행의 종료 시각 ms. _last_backup.txt */
  lastSuccessAt: number | null;
}

let state: BackupState = { running: false, progress: null, last: null, lastSuccessAt: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<BackupState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useBackupState = () => useSyncExternalStore(subscribe, () => state);
export const backupRoot = () => getPrefs().backupDir ?? DEFAULT_DIR;

let abort: AbortController | null = null;

/** 실행 중이면 null. confirm = 이번에 대량 변경을 허락할 라이브러리 id */
export async function startBackup(source: BackupSource, opts: { confirm?: string } = {}): Promise<BackupResult | null> {
  if (state.running) return null;
  abort = new AbortController();
  set({ running: true, progress: null });
  logError("backup", "시작");
  let lastProgress = 0;
  try {
    const r = await runBackup(
      { source, fs: tauriBackupFs, now: () => new Date(), sleep: (ms) => new Promise((res) => setTimeout(res, ms)) },
      {
        root: backupRoot(),
        confirmed: new Set(opts.confirm ? [opts.confirm] : []),
        signal: abort.signal,
        onProgress: (p) => {
          // 파일마다 오므로 화면 갱신은 0.2초에 한 번
          const now = performance.now();
          if (now - lastProgress < 200 && p.path) return;
          lastProgress = now;
          set({ progress: p });
        },
      },
    );
    logError("backup", r.status === "failed" ? `끝: 실패 ${r.error}` : `끝: ${r.files}개 받음, 실패 ${r.failures.length}개`);
    set({ last: r, lastSuccessAt: r.status === "failed" ? state.lastSuccessAt : r.endedAt });
    return r;
  } finally {
    abort = null;
    set({ running: false, progress: null });
  }
}

/** 새 파일 받기를 멈춘다. 받던 파일이 끝나면 실행이 '중지됨'으로 끝난다 */
export function stopBackup() {
  abort?.abort();
}

/** 백업 폴더의 지난 결과를 읽는다(앱을 다시 켠 뒤 화면·트레이 표시용) */
export async function loadLastResult(): Promise<void> {
  if (!isTauri() || state.running) return;
  const root = backupRoot();
  const [result, done] = await Promise.all([tauriBackupFs.read(`${root}/_last_result.json`), tauriBackupFs.read(`${root}/_last_backup.txt`)]).catch(() => [null, null]);
  const at = done ? Date.parse(done) : NaN;
  set({ last: result ? (JSON.parse(result) as BackupResult) : null, lastSuccessAt: Number.isNaN(at) ? null : at });
}

const SLOT_KEY = "seadrive.backupSlot";
export const getLastRunSlot = () => localStorage.getItem(SLOT_KEY);
export const setLastRunSlot = (day: string) => localStorage.setItem(SLOT_KEY, day);

/**
 * 서버에서 지운 라이브러리를 백업 목록에서 뺀다. 받아 둔 파일은 그대로 두고 매니페스트만 .removed로 바꾼다.
 * 이것이 남아 있는 동안은 30일 정리가 멈추므로, 관리자가 확인한 뒤 뺀다.
 */
export async function forgetLibrary(id: string): Promise<void> {
  const root = backupRoot();
  await tauriBackupFs.move(`${root}/_manifest/${id}.json`, `${root}/_manifest/${id}.json.removed`);
  const last = state.last && { ...state.last, libraries: state.last.libraries.filter((l) => l.id !== id) };
  set({ last });
  if (last) await tauriBackupFs.write(`${root}/_last_result.json`, JSON.stringify(last)).catch(() => undefined);
}
