import { invoke } from "@tauri-apps/api/core";

/** 백업 엔진이 쓰는 로컬 파일 작업. 테스트에서는 메모리 가짜로 바꾼다 */
export interface BackupFs {
  /** root·_manifest를 만들고 _tmp를 비운다 */
  prepare(root: string): Promise<void>;
  /** to가 있으면 번호를 붙인 경로로. 실제 옮긴 경로 */
  move(from: string, to: string): Promise<string>;
  read(path: string): Promise<string | null>;
  write(path: string, text: string): Promise<void>;
  /** 폴더 안 파일 이름. 폴더가 없으면 빈 목록 */
  list(dir: string): Promise<string[]>;
  /** _변경전·_삭제됨 아래 cutoff(YYYY-MM-DD)보다 이른 날짜 폴더 삭제 */
  prune(root: string, cutoff: string): Promise<number>;
  /** 디스크로 스트리밍. onBytes는 지금까지 받은 바이트 */
  download(url: string, path: string, onBytes: (n: number) => void): Promise<void>;
}

export const tauriBackupFs: BackupFs = {
  prepare: (root) => invoke("backup_prepare", { root }),
  move: (from, to) => invoke("backup_move", { from, to }),
  read: (path) => invoke("backup_read", { path }),
  write: (path, text) => invoke("backup_write", { path, text }),
  list: (dir) => invoke("backup_list", { dir }),
  prune: (root, cutoff) => invoke("backup_prune", { root, cutoff }),
  async download(url, path, onBytes) {
    const { download } = await import("@tauri-apps/plugin-upload");
    let last = 0;
    await download(url, path, (p) => {
      const now = performance.now();
      if (now - last < 100) return;
      last = now;
      onBytes(p.progressTotal);
    });
  },
};

export const setTrayTooltip = (text: string) => invoke("set_tray_tooltip", { text }).catch(() => undefined);

/** Rust가 붙인 DISK_FULL 표시, 또는 다운로드 플러그인이 그대로 넘긴 OS 오류 */
export const isDiskFull = (e: unknown) => /DISK_FULL|os error (112|39|28)\b|not enough space|no space left/i.test(e instanceof Error ? e.message : String(e));

/** Rust가 붙인 NOT_FOUND 표시: 옮길 파일이 이미 없다 */
export const isNotFound = (e: unknown) => /NOT_FOUND/.test(e instanceof Error ? e.message : String(e));
