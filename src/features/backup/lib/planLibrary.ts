import { MASS_CHANGE_MIN, MASS_CHANGE_RATIO } from "../constants";
import type { ManifestFile, ServerFile } from "../type";
import { safeName } from "./winName";

export interface LibPlan {
  add: { path: string; mtime: string; local: string }[];
  /** local은 기존 값 그대로 */
  change: { path: string; mtime: string; local: string }[];
  remove: { path: string; local: string }[];
  /** 바뀌거나 사라질 파일이 많다(이전 백업 기준). 확인 전에는 기존 사본을 건드리지 않는다 */
  mass: boolean;
}

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** "r.txt" + " (2)" → "r (2).txt". 폴더면 끝에 붙인다 */
function numbered(name: string, n: number, isFile: boolean): string {
  const dot = isFile ? name.lastIndexOf(".") : -1;
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}

/** 지난 백업(prev)과 서버 목록을 비교해 받을·옮길 파일을 정하고, 새 파일에 Windows용 로컬 경로를 배정한다. confirmed = 대량 변경을 허락받음 */
export function planLibrary(prev: Record<string, ManifestFile>, server: ServerFile[], confirmed = false): LibPlan {
  const onServer = new Map(server.map((f) => [f.path, f]));
  // 로컬 부모 폴더(소문자) → 그 안에서 쓰인 이름(소문자). Windows는 대소문자를 구분하지 않는다
  const taken = new Map<string, Set<string>>();
  // 서버 폴더("/a/b", 루트는 "") → 로컬 폴더("a/b", 루트는 "")
  const dirMap = new Map<string, string>([["", ""]]);

  const reserve = (parent: string, name: string) => {
    const key = parent.toLowerCase();
    if (!taken.has(key)) taken.set(key, new Set());
    taken.get(key)!.add(name.toLowerCase());
  };
  const unique = (parent: string, name: string, isFile: boolean) => {
    const used = taken.get(parent.toLowerCase());
    let cand = name;
    for (let n = 2; used?.has(cand.toLowerCase()); n++) cand = numbered(name, n, isFile);
    reserve(parent, cand);
    return cand;
  };

  // 기존 배정을 등록해 새 이름이 겹치지 않게 한다
  const register = (path: string, local: string) => {
    const s = path.slice(1).split("/");
    const l = local.split("/");
    for (let i = 0; i < s.length - 1; i++) {
      const sdir = `/${s.slice(0, i + 1).join("/")}`;
      if (dirMap.has(sdir)) continue;
      dirMap.set(sdir, l.slice(0, i + 1).join("/"));
      reserve(l.slice(0, i).join("/"), l[i]);
    }
    reserve(l.slice(0, -1).join("/"), l[l.length - 1]);
  };

  // 1) 남는 파일
  const change: LibPlan["change"] = [];
  const remove: LibPlan["remove"] = [];
  for (const [path, m] of Object.entries(prev)) {
    const f = onServer.get(path);
    if (!f) {
      remove.push({ path, local: m.local });
      continue;
    }
    register(path, m.local);
    if (f.mtime !== m.mtime) change.push({ path, mtime: f.mtime, local: m.local });
  }
  const touched = change.length + remove.length;
  const mass = touched >= MASS_CHANGE_MIN && touched > Object.keys(prev).length * MASS_CHANGE_RATIO;
  // 보류 중이면 사라질 파일도 아직 디스크에 있다. 대소문자만 바꾼 폴더(/Docs → /docs)가 같은 자리에 놓이지 않게 그 이름도 피한다
  if (mass && !confirmed) for (const r of remove) register(r.path, r.local);

  // 2) 새 파일: 서버 경로 순서대로 폴더·파일 이름을 배정
  const add: LibPlan["add"] = [];
  for (const f of [...server].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    if (prev[f.path]) continue;
    const s = f.path.slice(1).split("/");
    let parent = "";
    for (let i = 0; i < s.length - 1; i++) {
      const sdir = `/${s.slice(0, i + 1).join("/")}`;
      let ldir = dirMap.get(sdir);
      if (ldir === undefined) {
        ldir = join(parent, unique(parent, safeName(s[i]), false));
        dirMap.set(sdir, ldir);
      }
      parent = ldir;
    }
    add.push({ path: f.path, mtime: f.mtime, local: join(parent, unique(parent, safeName(s[s.length - 1]), true)) });
  }

  return { add, change, remove, mass };
}
