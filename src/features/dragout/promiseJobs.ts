import { subtreeOf, type DragItem } from "./manifest";

/**
 * macOS 파일 약속: Finder가 정한 dest(끈 최상위 항목이 놓일 경로) 아래로 받을 파일 목록.
 * 최상위가 파일이면 dest 자체에, 폴더면 dest 아래 같은 구조로 쓴다. 경로 구분자는 dest가 쓰는 '/'.
 */
export function promiseTargets(items: DragItem[], topRel: string, dest: string): { item: DragItem; dir: string; name: string }[] {
  return subtreeOf(items, topRel)
    .filter((i) => !i.dir)
    .map((item) => {
      const path = dest + item.rel.slice(topRel.length); // 최상위 파일이면 rel === topRel 이라 dest 그대로
      const cut = path.lastIndexOf("/");
      return { item, dir: path.slice(0, cut), name: path.slice(cut + 1) };
    });
}
