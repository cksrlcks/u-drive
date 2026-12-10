import { beforeEach, describe, expect, it } from "vitest";
import { StorageError, type BackupDirent, type BackupLibrary, type BackupSource } from "@/storage/StorageProvider";
import type { BackupFs } from "../native";
import { runBackup, type RunOpts } from "./runBackup";

/** 서버: 라이브러리 → (서버 경로 → mtime). 폴더는 경로에서 만든다 */
class FakeSource implements BackupSource {
  libs: BackupLibrary[] = [];
  trees = new Map<string, Map<string, string>>();
  failUrl = new Map<string, number>(); // path → 남은 실패 횟수
  listError: Error | null = null;
  failListAt: string | null = null;
  listCalls = 0;

  addLib(lib: BackupLibrary, files: Record<string, string>) {
    this.libs.push({ ...lib });
    this.trees.set(lib.id, new Map(Object.entries(files)));
  }
  async isAdmin() {
    return true;
  }
  async listAllLibraries() {
    if (this.listError) throw this.listError;
    return this.libs.map((l) => ({ ...l }));
  }
  async listDir(libId: string, path: string): Promise<BackupDirent[]> {
    this.listCalls++;
    if (this.failListAt === path) throw new StorageError("server", "boom", 500);
    const prefix = path === "/" ? "/" : `${path}/`;
    const out = new Map<string, BackupDirent>();
    for (const [p, mtime] of this.trees.get(libId)!) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length).split("/");
      out.set(rest[0], rest.length > 1 ? { name: rest[0], type: "dir", mtime: "0" } : { name: rest[0], type: "file", mtime });
    }
    return [...out.values()];
  }
  async downloadUrl(libId: string, path: string) {
    return `${libId}:${path}@${this.trees.get(libId)!.get(path)}`;
  }
}

/** 디스크: 경로 → 내용 */
class FakeFs implements BackupFs {
  files = new Map<string, string>();
  downloads: string[] = [];
  pruned: string[] = [];
  moves: [string, string][] = [];
  failDownload = new Map<string, number>(); // url에 이 문자열이 있으면 남은 횟수만큼 실패
  failWith = "network down";
  onDownload: ((n: number) => void) | null = null;

  partPaths: string[] = [];
  /** 이 경로(소문자)에서 옮기기가 실패한다: 탐색기로 열어 잠긴 파일 */
  locked = new Set<string>();

  // Windows처럼 대소문자를 구분하지 않는다
  private same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  private under = (k: string, dir: string) => k.toLowerCase().startsWith(`${dir.toLowerCase()}/`);
  private exists = (p: string) => [...this.files.keys()].some((k) => this.same(k, p) || this.under(k, p));
  /** 대소문자를 무시하고 찾은 내용 */
  get(p: string) {
    return [...this.files].find(([k]) => this.same(k, p))?.[1];
  }
  async prepare(root: string) {
    for (const k of [...this.files.keys()]) if (k.startsWith(`${root}/_tmp/`)) this.files.delete(k);
  }
  async move(from: string, to: string) {
    if (!this.exists(from)) throw new Error("NOT_FOUND: os error 2");
    if (this.locked.has(from.toLowerCase())) throw new Error("os error 32 다른 프로세스가 사용 중");
    let target = to;
    for (let n = 2; this.exists(target); n++) target = to.replace(/(\.[^./]+)?$/, (ext) => ` (${n})${ext}`);
    this.moves.push([from, target]);
    for (const [k, v] of [...this.files]) {
      if (this.same(k, from)) {
        this.files.delete(k);
        this.files.set(target, v);
      } else if (this.under(k, from)) {
        this.files.delete(k);
        this.files.set(target + k.slice(from.length), v);
      }
    }
    return target;
  }
  async read(path: string) {
    return this.files.get(path) ?? null;
  }
  async write(path: string, text: string) {
    this.files.set(path, text);
  }
  async list(dir: string) {
    return [...this.files.keys()].filter((k) => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes("/")).map((k) => k.slice(dir.length + 1));
  }
  async prune(_root: string, cutoff: string) {
    this.pruned.push(cutoff);
    return 0;
  }
  async download(url: string, path: string, onBytes: (n: number) => void) {
    this.downloads.push(url);
    this.partPaths.push(path);
    this.onDownload?.(this.downloads.length);
    for (const [key, left] of this.failDownload) {
      if (url.includes(key) && left > 0) {
        this.failDownload.set(key, left - 1);
        throw new Error(this.failWith);
      }
    }
    this.files.set(path, url);
    onBytes(url.length);
  }
}

const LIB: BackupLibrary = { id: "r1", name: "영업팀", owner: "kim@x.com", encrypted: false };
const DIR = "R/kim@x.com/영업팀";
let source: FakeSource;
let fs: FakeFs;
let sleeps: number[];

const run = (o: Partial<RunOpts> = {}) =>
  runBackup(
    { source, fs, now: () => new Date(2026, 11, 10, 2, 0), sleep: async (ms) => void sleeps.push(ms) },
    { root: "R", confirmed: new Set(), signal: new AbortController().signal, onProgress: () => {}, ...o },
  );
const manifest = (id = "r1") => JSON.parse(fs.files.get(`R/_manifest/${id}.json`)!);
const many = (n: number, mtime = "1") => Object.fromEntries(Array.from({ length: n }, (_, i) => [`/f${i}.txt`, mtime]));

beforeEach(() => {
  source = new FakeSource();
  fs = new FakeFs();
  sleeps = [];
});

describe("runBackup", () => {
  it("first run downloads everything", async () => {
    source.addLib(LIB, { "/a.txt": "1", "/sub/b.txt": "1" });
    const r = await run();
    expect(fs.files.get(`${DIR}/a.txt`)).toBe("r1:/a.txt@1");
    expect(fs.files.get(`${DIR}/sub/b.txt`)).toBe("r1:/sub/b.txt@1");
    expect(Object.keys(manifest().files).sort()).toEqual(["/a.txt", "/sub/b.txt"]);
    expect(r.status).toBe("success");
    expect(r.files).toBe(2);
    expect(fs.files.get("R/_last_backup.txt")).toBeTruthy();
    expect(JSON.parse(fs.files.get("R/_last_result.json")!).status).toBe("success");
  });

  it("second run with no changes downloads nothing", async () => {
    source.addLib(LIB, { "/a.txt": "1", "/sub/b.txt": "1" });
    await run();
    fs.downloads = [];
    const r = await run();
    expect(r.files).toBe(0);
    expect(fs.downloads).toEqual([]);
  });

  it("changed file keeps the old copy", async () => {
    source.addLib(LIB, { "/a.txt": "1" });
    await run();
    source.trees.get("r1")!.set("/a.txt", "2");
    await run();
    expect(fs.files.get(`R/_변경전/2026-12-10/kim@x.com/영업팀/a.txt`)).toBe("r1:/a.txt@1");
    expect(fs.files.get(`${DIR}/a.txt`)).toBe("r1:/a.txt@2");
  });

  it("removed file goes to _삭제됨", async () => {
    source.addLib(LIB, { "/a.txt": "1", "/b.txt": "1" });
    await run();
    source.trees.get("r1")!.delete("/a.txt");
    await run();
    expect(fs.files.get(`R/_삭제됨/2026-12-10/kim@x.com/영업팀/a.txt`)).toBe("r1:/a.txt@1");
    expect(fs.files.has(`${DIR}/a.txt`)).toBe(false);
    expect(Object.keys(manifest().files)).toEqual(["/b.txt"]);
  });

  it("mass change waits for confirmation", async () => {
    source.addLib(LIB, many(200));
    await run();
    fs.pruned = [];
    const tree = source.trees.get("r1")!;
    for (let i = 0; i < 61; i++) tree.set(`/f${i}.txt`, "2");
    tree.set("/new.txt", "1");
    const r = await run();
    expect(fs.files.get(`${DIR}/f0.txt`)).toBe("r1:/f0.txt@1");
    expect(fs.files.get(`${DIR}/new.txt`)).toBe("r1:/new.txt@1");
    expect(r.libraries).toEqual([{ id: "r1", name: "영업팀", owner: "kim@x.com", status: "needsConfirm", pending: 61 }]);
    expect(fs.pruned).toEqual([]);

    const r2 = await run({ confirmed: new Set(["r1"]) });
    expect(fs.files.get(`${DIR}/f0.txt`)).toBe("r1:/f0.txt@2");
    expect(r2.libraries).toEqual([]);
    expect(fs.pruned).toEqual(["2026-11-10"]);
  });

  it("library gone from server is left alone", async () => {
    source.addLib(LIB, { "/a.txt": "1" });
    await run();
    source.libs = [];
    const r = await run();
    expect(fs.files.get(`${DIR}/a.txt`)).toBe("r1:/a.txt@1");
    expect(r.libraries).toEqual([{ id: "r1", name: "영업팀", owner: "kim@x.com", status: "serverMissing" }]);
    expect(fs.pruned).toEqual(["2026-11-10"]); // 첫 실행만
  });

  it("encrypted library is skipped", async () => {
    source.addLib({ ...LIB, encrypted: true }, { "/a.txt": "1" });
    const r = await run();
    expect(source.listCalls).toBe(0);
    expect(r.libraries).toEqual([{ id: "r1", name: "영업팀", owner: "kim@x.com", status: "encrypted" }]);
    expect(r.status).toBe("success");
  });

  it("download failure retries then records", async () => {
    source.addLib(LIB, { "/a.txt": "1", "/bad.txt": "1" });
    fs.failDownload.set("bad.txt", 4);
    const r = await run();
    expect(r.failures).toEqual([{ path: "영업팀/bad.txt", reason: "network down" }]);
    expect(fs.files.get(`${DIR}/a.txt`)).toBe("r1:/a.txt@1");
    expect(r.status).toBe("partial");
    expect(sleeps).toEqual([2000, 4000, 8000]);
    expect(Object.keys(manifest().files)).toEqual(["/a.txt"]);
  });

  it("disk full stops the run", async () => {
    source.addLib(LIB, many(10));
    fs.failDownload.set("f1.txt", 1);
    fs.failWith = "DISK_FULL: os error 112";
    const r = await run();
    expect(r.status).toBe("failed");
    expect(r.error).toBe("디스크 공간 부족");
    expect(fs.downloads.length).toBeLessThanOrEqual(4); // 동시 3개 + 실패 1개 이후로는 시작하지 않는다
    expect(fs.pruned).toEqual([]);
  });

  it("unauthorized fails with relogin message", async () => {
    source.listError = new StorageError("unauthorized", "401", 401);
    const r = await run();
    expect(r.status).toBe("failed");
    expect(r.error).toBe("다시 로그인 필요");
  });

  it("listing error skips the library without moving anything", async () => {
    source.addLib(LIB, { "/a.txt": "1", "/sub/b.txt": "1" });
    source.addLib({ ...LIB, id: "r2", name: "총무팀" }, { "/c.txt": "1" });
    await run();
    source.failListAt = "/sub";
    const r = await run();
    expect(fs.files.get(`${DIR}/sub/b.txt`)).toBe("r1:/sub/b.txt@1");
    expect(Object.keys(manifest().files).sort()).toEqual(["/a.txt", "/sub/b.txt"]);
    expect(r.failures).toEqual([{ path: "영업팀/", reason: "boom" }]);
    expect(r.status).toBe("partial");
  });

  it("a run that could read no library at all fails and skips cleanup", async () => {
    source.addLib(LIB, { "/a.txt": "1" });
    source.addLib({ ...LIB, id: "r2", name: "총무팀" }, { "/c.txt": "1" });
    source.addLib({ ...LIB, id: "r3", name: "비밀", encrypted: true }, {});
    source.failListAt = "/";
    const r = await run();
    expect(r.status).toBe("failed");
    expect(r.error).toBe("라이브러리를 하나도 읽지 못함");
    expect(r.failures.map((f) => f.path)).toEqual(["영업팀/", "총무팀/"]);
    expect(fs.pruned).toEqual([]);
    expect(fs.files.has("R/_last_backup.txt")).toBe(false);
  });

  it("interrupted run resumes without downloading twice", async () => {
    source.addLib(LIB, many(120));
    const stop = new AbortController();
    fs.onDownload = (n) => n === 70 && stop.abort();
    const r = await run({ signal: stop.signal });
    expect(r.status).toBe("failed");
    expect(r.error).toBe("중지됨");
    const saved = Object.keys(manifest().files).length;
    expect(saved).toBeGreaterThanOrEqual(50);

    fs.onDownload = null;
    fs.downloads = [];
    const r2 = await run();
    expect(r2.files + saved).toBe(120);
    expect(fs.downloads.length).toBe(120 - saved);
  });

  it("library rename moves the folder", async () => {
    source.addLib(LIB, { "/a.txt": "1" });
    await run();
    source.libs[0].name = "영업1팀";
    fs.downloads = [];
    await run();
    expect(fs.moves).toContainEqual(["R/kim@x.com/영업팀", "R/kim@x.com/영업1팀"]);
    expect(fs.files.get("R/kim@x.com/영업1팀/a.txt")).toBe("r1:/a.txt@1");
    expect(fs.downloads).toEqual([]);
    expect(manifest().localDir).toBe("kim@x.com/영업1팀");
  });

  it("two libraries with the same owner and name get separate folders", async () => {
    source.addLib(LIB, { "/a.txt": "1" });
    source.addLib({ ...LIB, id: "r2" }, { "/a.txt": "1" });
    await run();
    expect(manifest("r2").localDir).toBe("kim@x.com/영업팀 (2)");
    expect(fs.files.get("R/kim@x.com/영업팀 (2)/a.txt")).toBe("r2:/a.txt@1");
  });

  it("korean and special characters stay stable across runs", async () => {
    source.addLib(LIB, { "/기획/회의록: 1?.hwp": "1" });
    await run();
    expect(fs.files.get(`${DIR}/기획/회의록： 1？.hwp`)).toBe("r1:/기획/회의록: 1?.hwp@1");
    fs.downloads = [];
    await run();
    expect(fs.downloads).toEqual([]);
  });

  it("renaming a folder by case only never loses the new copy", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 100; i++) files[`/Docs/f${i}.txt`] = "1";
    for (let i = 0; i < 100; i++) files[`/o${i}.txt`] = "1";
    source.addLib(LIB, files);
    await run();
    const tree = source.trees.get("r1")!;
    for (let i = 0; i < 100; i++) {
      tree.delete(`/Docs/f${i}.txt`);
      tree.set(`/docs/f${i}.txt`, "2");
    }

    const held = await run();
    expect(held.libraries[0].status).toBe("needsConfirm");
    expect(fs.get(`${DIR}/Docs/f0.txt`)).toBe("r1:/Docs/f0.txt@1"); // 확인 전에는 옛 사본 그대로
    expect(fs.get(`${DIR}/docs (2)/f0.txt`)).toBe("r1:/docs/f0.txt@2");

    await run({ confirmed: new Set(["r1"]) });
    const m = manifest();
    expect(m.files["/docs/f0.txt"].local).toBe("docs (2)/f0.txt");
    expect(fs.get(`${DIR}/docs (2)/f0.txt`)).toBe("r1:/docs/f0.txt@2");
    expect(fs.get(`R/_삭제됨/2026-12-10/kim@x.com/영업팀/Docs/f0.txt`)).toBe("r1:/Docs/f0.txt@1");
  });

  it("a locked old copy fails that file instead of reporting success", async () => {
    source.addLib(LIB, { "/a.txt": "1", "/b.txt": "1" });
    await run();
    source.trees.get("r1")!.set("/a.txt", "2");
    fs.locked.add(`${DIR}/a.txt`.toLowerCase());
    const r = await run();
    expect(r.status).toBe("partial");
    expect(r.failures).toEqual([{ path: "영업팀/a.txt", reason: "os error 32 다른 프로세스가 사용 중" }]);
    expect(manifest().files["/a.txt"].mtime).toBe("1"); // 다음 실행에서 다시 시도
    expect(fs.get(`${DIR}/a (2).txt`)).toBeUndefined();
  });

  it("a locked file that left the server stays tracked", async () => {
    source.addLib(LIB, { "/a.txt": "1", "/b.txt": "1" });
    await run();
    source.trees.get("r1")!.delete("/a.txt");
    fs.locked.add(`${DIR}/a.txt`.toLowerCase());
    const r = await run();
    expect(r.failures).toEqual([{ path: "영업팀/a.txt", reason: "os error 32 다른 프로세스가 사용 중" }]);
    expect(Object.keys(manifest().files).sort()).toEqual(["/a.txt", "/b.txt"]);
  });

  it("works with a Windows root path that has backslashes", async () => {
    source.addLib(LIB, { "/a.txt": "1" });
    const r = await run({ root: "D:\\backup\\files" });
    expect(r.status).toBe("success");
    expect(fs.get("D:\\backup\\files/kim@x.com/영업팀/a.txt")).toBe("r1:/a.txt@1");
  });

  it("each retry downloads into a fresh part file", async () => {
    source.addLib(LIB, { "/bad.txt": "1" });
    fs.failDownload.set("bad.txt", 2);
    await run();
    expect(new Set(fs.partPaths).size).toBe(3);
  });

  it("a library removed from the list no longer blocks cleanup", async () => {
    source.addLib(LIB, { "/a.txt": "1" });
    await run();
    source.libs = [];
    fs.files.set("R/_manifest/r1.json.removed", fs.files.get("R/_manifest/r1.json")!);
    fs.files.delete("R/_manifest/r1.json");
    fs.pruned = [];
    const r = await run();
    expect(r.libraries).toEqual([]);
    expect(fs.pruned).toEqual(["2026-11-10"]);
  });
});
