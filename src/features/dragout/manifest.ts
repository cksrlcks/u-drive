import type { Entry } from "@/storage/StorageProvider";

/** 창 밖으로 끌어 받을 항목 하나. rel 은 최상위 항목 이름부터 시작하는 '/' 구분 상대경로, path 는 서버 경로 */
export type DragItem = { rel: string; path: string; size: number; dir: boolean };

/** 탐색기에 주는 파일 이름(cFileName)이 260자라 상대경로가 그 안에 들어야 한다 */
const MAX_REL = 259;

/** 서버가 준 이름이 받는 폴더 밖을 가리킬 수 있다(.. · 경로 구분자) */
export class UnsafeNameError extends Error {
  constructor(name: string) {
    super(`올바르지 않은 이름입니다: ${name.slice(0, 40)}`);
    this.name = "UnsafeNameError";
  }
}

export class PathTooLongError extends Error {
  constructor(rel: string) {
    super(`경로가 너무 깁니다: ${rel.slice(0, 40)}…`);
    this.name = "PathTooLongError";
  }
}

/** 선택한 항목을 평평한 받을 목록으로 편다. 폴더는 깊이 우선으로 따라 내려가며, 빈 폴더도 남긴다 */
export async function buildDragManifest(
  entries: Entry[],
  listDir: (path: string) => Promise<Entry[]>,
): Promise<DragItem[]> {
  const out: DragItem[] = [];
  const walk = async (list: Entry[], prefix: string) => {
    for (const en of list) {
      if (!en.name || en.name === "." || en.name === ".." || /[/\\]/.test(en.name)) throw new UnsafeNameError(en.name);
      const rel = prefix + en.name;
      if (rel.length > MAX_REL) throw new PathTooLongError(rel);
      const dir = en.type === "dir";
      out.push({ rel, path: en.path, size: dir ? 0 : en.size, dir });
      if (dir) await walk(await listDir(en.path), rel + "/");
    }
  };
  await walk(entries, "");
  return out;
}

/** topRel 자신과 그 아래 항목만 */
export function subtreeOf(items: DragItem[], topRel: string): DragItem[] {
  return items.filter((i) => i.rel === topRel || i.rel.startsWith(topRel + "/"));
}
