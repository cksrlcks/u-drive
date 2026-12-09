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
