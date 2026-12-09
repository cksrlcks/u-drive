export interface ManifestFile {
  mtime: string;
  /** 라이브러리 폴더 기준 로컬 상대경로, '/' 구분 */
  local: string;
}

/** 라이브러리 하나의 지난 백업 상태. <root>/_manifest/<repoId>.json */
export interface Manifest {
  repoId: string;
  name: string;
  owner: string;
  /** root 기준 라이브러리 폴더, '/' 구분 */
  localDir: string;
  /** 서버 경로('/'로 시작) → 로컬 */
  files: Record<string, ManifestFile>;
}

export interface ServerFile {
  /** '/'로 시작하는 서버 경로 */
  path: string;
  mtime: string;
}

export type LibStatus = "ok" | "encrypted" | "needsConfirm" | "serverMissing";

export interface LibOutcome {
  id: string;
  name: string;
  owner: string;
  status: LibStatus;
  /** needsConfirm일 때 바뀌거나 사라질 파일 수 */
  pending?: number;
}

export interface BackupResult {
  /** ms */
  startedAt: number;
  endedAt: number;
  /** partial = 실패한 파일이 있다 */
  status: "success" | "partial" | "failed";
  /** failed일 때 사용자 문구 */
  error?: string;
  /** 이번에 받은 개수·용량 */
  files: number;
  bytes: number;
  /** path = "<라이브러리 이름>/서버경로" */
  failures: { path: string; reason: string }[];
  /** ok가 아닌 라이브러리만 */
  libraries: LibOutcome[];
}

export interface BackupProgress {
  libIndex: number;
  libTotal: number;
  libName: string;
  path: string;
  files: number;
  bytes: number;
}
