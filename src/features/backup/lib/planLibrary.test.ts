import { describe, expect, it } from "vitest";
import type { ManifestFile } from "../type";
import { planLibrary } from "./planLibrary";

const prevOf = (n: number): Record<string, ManifestFile> =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [`/f${i}.txt`, { mtime: "1", local: `f${i}.txt` }]));
const serverOf = (n: number, changed: number) => Array.from({ length: n }, (_, i) => ({ path: `/f${i}.txt`, mtime: i < changed ? "2" : "1" }));

describe("planLibrary", () => {
  it("adds new files with Windows-safe local paths", () => {
    const p = planLibrary({}, [
      { path: "/a.txt", mtime: "1" },
      { path: "/기획/회의록: 1?.hwp", mtime: "1" },
    ]);
    expect(p.add).toEqual([
      { path: "/a.txt", mtime: "1", local: "a.txt" },
      { path: "/기획/회의록: 1?.hwp", mtime: "1", local: "기획/회의록： 1？.hwp" },
    ]);
    expect(p.change).toEqual([]);
    expect(p.remove).toEqual([]);
  });

  it("does nothing when mtimes match", () => {
    const p = planLibrary({ "/a.txt": { mtime: "1", local: "a.txt" } }, [{ path: "/a.txt", mtime: "1" }]);
    expect(p).toEqual({ add: [], change: [], remove: [], mass: false });
  });

  it("changes keep the existing local path", () => {
    const p = planLibrary({ "/a?.txt": { mtime: "1", local: "a？.txt" } }, [{ path: "/a?.txt", mtime: "2" }]);
    expect(p.change).toEqual([{ path: "/a?.txt", mtime: "2", local: "a？.txt" }]);
  });

  it("files gone from the server are removed", () => {
    const p = planLibrary({ "/a.txt": { mtime: "1", local: "a.txt" } }, []);
    expect(p.remove).toEqual([{ path: "/a.txt", local: "a.txt" }]);
  });

  it("folders differing only in case get separate local folders", () => {
    const p = planLibrary({}, [
      { path: "/A/x.txt", mtime: "1" },
      { path: "/a/y.txt", mtime: "1" },
    ]);
    expect(p.add.map((a) => a.local)).toEqual(["A/x.txt", "a (2)/y.txt"]);
  });

  it("files differing only in case get a numbered name before the extension", () => {
    const p = planLibrary({}, [
      { path: "/R.txt", mtime: "1" },
      { path: "/r.txt", mtime: "1" },
    ]);
    expect(p.add.map((a) => a.local)).toEqual(["R.txt", "r (2).txt"]);
  });

  it("existing assignments win over new names", () => {
    const p = planLibrary({ "/a/y.txt": { mtime: "1", local: "a/y.txt" } }, [
      { path: "/a/y.txt", mtime: "1" },
      { path: "/A/x.txt", mtime: "1" },
    ]);
    expect(p.add).toEqual([{ path: "/A/x.txt", mtime: "1", local: "A (2)/x.txt" }]);
  });

  it("a file joining an existing folder reuses its local name", () => {
    const p = planLibrary({ "/a:b/y.txt": { mtime: "1", local: "a：b/y.txt" } }, [
      { path: "/a:b/y.txt", mtime: "1" },
      { path: "/a:b/z.txt", mtime: "1" },
    ]);
    expect(p.add.map((a) => a.local)).toEqual(["a：b/z.txt"]);
  });

  it("flags mass change above 30% and at least 50 files", () => {
    expect(planLibrary(prevOf(200), serverOf(200, 61)).mass).toBe(true);
    expect(planLibrary(prevOf(200), serverOf(200, 60)).mass).toBe(false);
    expect(planLibrary(prevOf(60), serverOf(60, 49)).mass).toBe(false);
  });

  it("counts removals toward mass change", () => {
    expect(planLibrary(prevOf(200), serverOf(139, 0)).mass).toBe(true);
  });

  it("while held, new names avoid the local names of files about to be removed", () => {
    const prev: Record<string, ManifestFile> = {};
    const server: { path: string; mtime: string }[] = [];
    for (let i = 0; i < 100; i++) {
      prev[`/Docs/f${i}.txt`] = { mtime: "1", local: `Docs/f${i}.txt` };
      prev[`/o${i}.txt`] = { mtime: "1", local: `o${i}.txt` };
      server.push({ path: `/docs/f${i}.txt`, mtime: "1" }, { path: `/o${i}.txt`, mtime: "1" });
    }
    const held = planLibrary(prev, server, false);
    expect(held.mass).toBe(true);
    expect(held.add[0].local).toBe("docs (2)/f0.txt");
    // 확인 뒤에는 옛 파일을 먼저 치우므로 같은 이름을 써도 된다
    expect(planLibrary(prev, server, true).add[0].local).toBe("docs/f0.txt");
  });
});
