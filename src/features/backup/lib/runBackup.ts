import { StorageError, type BackupLibrary, type BackupSource } from "@/storage/StorageProvider";
import { CONCURRENCY, FLUSH_EVERY, KEEP_DAYS, RETRIES } from "../constants";
import { isDiskFull, type BackupFs } from "../native";
import type { BackupProgress, BackupResult, Manifest, ServerFile } from "../type";
import { planLibrary } from "./planLibrary";
import { addDays, localDate } from "./schedule";
import { safeName } from "./winName";

export interface RunDeps {
  source: BackupSource;
  fs: BackupFs;
  now(): Date;
  sleep(ms: number): Promise<void>;
}

export interface RunOpts {
  root: string;
  /** 이번 실행에서 대량 변경을 허락한 repoId */
  confirmed: Set<string>;
  signal: AbortSignal;
  onProgress(p: BackupProgress): void;
}

class Stopped extends Error {}
class DiskFull extends Error {}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isUnauthorized = (e: unknown) => e instanceof StorageError && e.kind === "unauthorized";

/** 서버 라이브러리 전체 파일(폴더를 하나씩 내려가며) */
async function walk(source: BackupSource, libId: string): Promise<ServerFile[]> {
  const out: ServerFile[] = [];
  const queue = ["/"];
  while (queue.length) {
    const dir = queue.shift()!;
    for (const d of await source.listDir(libId, dir)) {
      const path = dir === "/" ? `/${d.name}` : `${dir}/${d.name}`;
      if (d.type === "dir") queue.push(path);
      else out.push({ path, mtime: d.mtime });
    }
  }
  return out;
}

/** n개씩 동시에. 하나라도 던지면 새 작업을 멈추고, 돌던 것이 끝난 뒤 그 오류를 던진다 */
async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed: { e: unknown } | null = null;
  const worker = async () => {
    while (next < items.length && !failed) {
      const t = items[next++];
      try {
        await fn(t);
      } catch (e) {
        failed ??= { e };
      }
    }
  };
  await Promise.all(Array.from({ length: n }, worker));
  if (failed) throw (failed as { e: unknown }).e;
}

/** 서버 전체 라이브러리를 root 아래에 증분 백업한다. 설계: docs/superpowers/specs/2026-12-10-backup-design.md */
export async function runBackup(deps: RunDeps, opts: RunOpts): Promise<BackupResult> {
  const { source, fs } = deps;
  const { root, confirmed, signal, onProgress } = opts;
  const today = localDate(deps.now());
  const result: BackupResult = { startedAt: deps.now().getTime(), endedAt: 0, status: "success", files: 0, bytes: 0, failures: [], libraries: [] };
  let seq = 0;

  /** 옮기기 실패는 대개 이미 없는 파일이라 무시한다. 디스크 가득 참만 실행을 멈춘다 */
  const moveAside = async (from: string, to: string) => {
    try {
      await fs.move(from, to);
    } catch (e) {
      if (isDiskFull(e)) throw new DiskFull();
    }
  };

  const backupLibrary = async (lib: BackupLibrary, m: Manifest, progress: Omit<BackupProgress, "path" | "files" | "bytes">) => {
    let server: ServerFile[];
    try {
      server = await walk(source, lib.id);
    } catch (e) {
      // 목록을 다 못 받았는데 진행하면 못 받은 파일이 '삭제'로 보인다 → 이 라이브러리는 건너뛴다
      if (isUnauthorized(e)) throw e;
      result.failures.push({ path: `${lib.name}/`, reason: message(e) });
      return;
    }
    const plan = planLibrary(m.files, server);
    const hold = plan.mass && !confirmed.has(lib.id);
    const libDir = `${root}/${m.localDir}`;
    const save = () => fs.write(`${root}/_manifest/${lib.id}.json`, JSON.stringify(m));
    let processed = 0;
    try {
      if (hold) {
        result.libraries.push({ id: lib.id, name: lib.name, owner: lib.owner, status: "needsConfirm", pending: plan.change.length + plan.remove.length });
      } else {
        for (const r of plan.remove) {
          await moveAside(`${libDir}/${r.local}`, `${root}/_삭제됨/${today}/${m.localDir}/${r.local}`);
          delete m.files[r.path];
        }
      }
      const tasks = hold ? plan.add : [...plan.change, ...plan.add];
      await pool(tasks, CONCURRENCY, async (t) => {
        if (signal.aborted) return;
        onProgress({ ...progress, path: t.path, files: result.files, bytes: result.bytes });
        const part = `${root}/_tmp/${lib.id}-${seq++}.part`;
        let bytes = 0;
        for (let attempt = 0; ; attempt++) {
          try {
            await fs.download(await source.downloadUrl(lib.id, t.path), part, (n) => (bytes = n));
            break;
          } catch (e) {
            if (isDiskFull(e)) throw new DiskFull();
            if (isUnauthorized(e)) throw e;
            if (attempt === RETRIES) {
              result.failures.push({ path: `${lib.name}${t.path}`, reason: message(e) });
              return;
            }
            await deps.sleep(2000 * 2 ** attempt);
          }
        }
        // 받기에 성공한 뒤에만 기존 사본을 비킨다. 새 파일이어도 지난 실행이 매니페스트에 적기 전에 끊겼다면 사본이 있다
        await moveAside(`${libDir}/${t.local}`, `${root}/_변경전/${today}/${m.localDir}/${t.local}`);
        try {
          await fs.move(part, `${libDir}/${t.local}`);
        } catch (e) {
          if (isDiskFull(e)) throw new DiskFull();
          result.failures.push({ path: `${lib.name}${t.path}`, reason: message(e) });
          return;
        }
        m.files[t.path] = { mtime: t.mtime, local: t.local };
        result.files++;
        result.bytes += bytes;
        if (++processed % FLUSH_EVERY === 0) await save();
      });
    } finally {
      await save().catch(() => undefined);
    }
    if (signal.aborted) throw new Stopped();
  };

  try {
    await fs.prepare(root);
    const libs = await source.listAllLibraries();
    const manifests = new Map<string, Manifest>();
    for (const name of await fs.list(`${root}/_manifest`)) {
      if (!name.endsWith(".json")) continue;
      try {
        const m = JSON.parse((await fs.read(`${root}/_manifest/${name}`)) ?? "") as Manifest;
        manifests.set(m.repoId, m);
      } catch {
        // 깨진 매니페스트: 처음부터 다시 받는다(기존 사본은 _변경전으로 비킨다)
      }
    }
    const onServer = new Set(libs.map((l) => l.id));
    for (const m of manifests.values()) {
      if (!onServer.has(m.repoId)) result.libraries.push({ id: m.repoId, name: m.name, owner: m.owner, status: "serverMissing" });
    }
    const usedDirs = new Set([...manifests.values()].map((m) => m.localDir.toLowerCase()));
    const freeDir = (want: string) => {
      let dir = want;
      for (let n = 2; usedDirs.has(dir.toLowerCase()); n++) dir = `${want} (${n})`;
      usedDirs.add(dir.toLowerCase());
      return dir;
    };

    for (const [i, lib] of libs.entries()) {
      if (signal.aborted) throw new Stopped();
      if (lib.encrypted) {
        result.libraries.push({ id: lib.id, name: lib.name, owner: lib.owner, status: "encrypted" });
        continue;
      }
      const progress = { libIndex: i + 1, libTotal: libs.length, libName: lib.name };
      onProgress({ ...progress, path: "", files: result.files, bytes: result.bytes });
      const want = `${safeName(lib.owner)}/${safeName(lib.name)}`;
      let m = manifests.get(lib.id);
      if (!m) {
        m = { repoId: lib.id, name: lib.name, owner: lib.owner, localDir: freeDir(want), files: {} };
      } else if (m.name !== lib.name || m.owner !== lib.owner) {
        // 이름·소유자가 바뀌었으면 폴더를 옮긴다(다시 받지 않게)
        usedDirs.delete(m.localDir.toLowerCase());
        const dir = freeDir(want);
        if (Object.keys(m.files).length > 0) {
          try {
            const moved = await fs.move(`${root}/${m.localDir}`, `${root}/${dir}`);
            m.localDir = moved.slice(root.length + 1).replace(/\\/g, "/");
          } catch (e) {
            if (isDiskFull(e)) throw new DiskFull();
            usedDirs.add(m.localDir.toLowerCase()); // 못 옮기면 옛 폴더에 계속 받는다
          }
        } else {
          m.localDir = dir;
        }
        m.name = lib.name;
        m.owner = lib.owner;
      }
      await backupLibrary(lib, m, progress);
    }

    result.status = result.failures.length ? "partial" : "success";
    if (!result.libraries.some((l) => l.status === "needsConfirm" || l.status === "serverMissing")) {
      await fs.prune(root, addDays(today, -KEEP_DAYS));
    }
  } catch (e) {
    result.status = "failed";
    result.error = e instanceof Stopped ? "중지됨" : e instanceof DiskFull || isDiskFull(e) ? "디스크 공간 부족" : isUnauthorized(e) ? "다시 로그인 필요" : message(e);
  }

  result.endedAt = deps.now().getTime();
  await fs.write(`${root}/_last_result.json`, JSON.stringify(result)).catch(() => undefined);
  if (result.status !== "failed") await fs.write(`${root}/_last_backup.txt`, new Date(result.endedAt).toISOString()).catch(() => undefined);
  return result;
}
