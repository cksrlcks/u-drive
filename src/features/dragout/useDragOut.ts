import { useCallback, useEffect, useRef } from "react";
import { downloads } from "@/features/download/useDownloads";
import { waitSettled } from "@/features/mcp/waitSettled";
import { isLinux, isMac, isTauri } from "@/features/shell/platform";
import { useStorage } from "@/storage/StorageContext";
import type { Entry } from "@/storage/StorageProvider";
import { setDragOutActive, isDragOutActive } from "./dragOutState";
import { decodeDragPath, encodeDragPath } from "./dragPath";
import { buildDragManifest, PathTooLongError, UnsafeNameError, type DragItem } from "./manifest";
import { promiseTargets } from "./promiseJobs";

const TOO_LONG = "경로가 너무 긴 항목이 있어 창 밖으로 끌 수 없어요";
const BAD_NAME = "이름이 올바르지 않은 항목이 있어 창 밖으로 끌 수 없어요";
const msg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : typeof e === "string" ? e : fallback);

/** 끌기 하나의 저장소와 받을 목록 */
type Drag = { libId: string; manifest: Promise<DragItem[]> };

/**
 * 창 밖으로 끌어 OS에 넘기고(Windows 가상 파일 · macOS 파일 약속) 놓은 뒤 받기 요청에 답한다.
 * Linux·브라우저에서는 아무것도 하지 않는다. onError는 사용자에게 보일 오류 문구를 받는다.
 */
export function useDragOut(libId: string | null, onError: (message: string) => void): { onActivate?: (items: Entry[]) => void; onLeaveWindow?: () => void } {
  const storage = useStorage();
  const enabled = isTauri() && !isLinux();
  // 끌기를 시작할 때(onActivate)마다 새로 만드는 준비물. 창 밖으로 나가면(onLeaveWindow) 그때 pinned로 고정한다
  const prepared = useRef<Drag | null>(null);
  // macOS 파일 약속 응답용: 가장 최근에 OS로 넘긴 끌기. Windows는 경로에 libId를 실어 보내므로 쓰지 않는다
  // ponytail: macOS는 한 번에 한 끌기만 — 앞 끌기의 약속 이벤트가 오기 전에 새 끌기를 OS로 넘기면 앞 것이 새 저장소·목록으로 풀린다. 필요하면 요청 번호별로 보관
  const pinned = useRef<Drag | null>(null);
  // 겹치는 끌기 막기. 끌기 중 플래그(setDragOutActive)는 manifest가 끝난 뒤에야 켜서, 목록 조회가 멈춰도 업로드가 막히지 않는다
  const busy = useRef(false);
  const latest = useRef({ storage, onError });
  useEffect(() => {
    latest.current = { storage, onError };
  });

  const onActivate = useCallback(
    (items: Entry[]) => {
      if (!enabled || !libId || isDragOutActive()) return;
      const manifest = buildDragManifest(items, (p) => latest.current.storage.listDir(libId, p));
      manifest.catch(() => {}); // 창 밖으로 안 나가면 아무도 기다리지 않는다 — 처리 안 된 거부로 남기지 않는다
      prepared.current = { libId, manifest };
    },
    [enabled, libId],
  );

  const onLeaveWindow = useCallback(
    async () => {
      const cur = prepared.current;
      if (!enabled || !cur || busy.current || isDragOutActive()) return;
      busy.current = true;
      pinned.current = cur;
      try {
        const items = await cur.manifest;
        const { invoke } = await import("@tauri-apps/api/core");
        setDragOutActive(true); // 놓은 뒤 앱 위로 돌아온 드롭이 업로드로 번지지 않게
        await invoke<boolean>("start_drag_out", { items: items.map((i) => ({ ...i, path: encodeDragPath(cur.libId, i.path) })) });
      } catch (err) {
        latest.current.onError(err instanceof PathTooLongError ? TOO_LONG : err instanceof UnsafeNameError ? BAD_NAME : msg(err, "창 밖으로 끌지 못했습니다"));
      } finally {
        busy.current = false;
        setDragOutActive(false);
      }
    },
    [enabled],
  );

  useEffect(() => {
    if (!enabled) return;
    const offs = Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/core")]).then(async ([{ listen }, { invoke }]) => {
      // Windows: 탐색기가 파일 내용을 읽을 때 받기 주소를 묻는다
      const offUrl = await listen<{ request: number; path: string }>("dragout-url", async ({ payload: { request, path } }) => {
        try {
          const t = decodeDragPath(path);
          if (!t) throw new Error("받을 항목을 찾지 못했습니다");
          await invoke("drag_out_url", { request, url: await latest.current.storage.downloadUrl(t.libId, t.path) });
        } catch (err) {
          await invoke("drag_out_url", { request, error: msg(err, "받기 주소를 얻지 못했습니다") });
        }
      });
      // macOS: Finder가 목적지(dest)를 주면 받기 큐로 받고, 끝나면(실패해도) 반드시 알린다
      const offPromise = isMac()
        ? await listen<{ request: number; dest: string; rel: string }>("dragout-promise", async ({ payload: { request, dest, rel } }) => {
            const cur = pinned.current; // 이벤트가 온 즉시 잡는다(기다리는 사이 다음 끌기가 바뀌어도 이 끌기 것)
            let error: string | undefined = "받기를 마치지 못했습니다";
            try {
              if (!cur) throw new Error("받을 항목을 찾지 못했습니다");
              const items = await cur.manifest;
              // 빈 폴더까지 만든다: free_path는 dir을 만들어 주므로 이름은 아무거나
              for (const d of items.filter((i) => i.dir && (i.rel === rel || i.rel.startsWith(rel + "/")))) await invoke("free_path", { dir: dest + d.rel.slice(rel.length), name: "x" });
              const jobs = promiseTargets(items, rel, dest);
              // Finder가 이미 이름을 정했으니 최상위 파일은 dest에 그대로, 폴더 안 파일은 위에서 만든 폴더 아래에 쓴다
              const ids = downloads.add(jobs.map(({ item, dir, name }) => ({ name, size: item.size, url: () => latest.current.storage.downloadUrl(cur.libId, item.path), path: `${dir}/${name}` })));
              const done = await waitSettled(downloads, ids, (s) => s === "done" || s === "failed");
              if (done.every((d) => d.status === "done")) error = undefined;
              else error = done.find((d) => d.error)?.error ?? error;
            } catch (err) {
              error = msg(err, "받기를 마치지 못했습니다");
            } finally {
              await invoke("drag_out_promise_done", { request, error }).catch(() => {});
            }
          })
        : undefined;
      return () => {
        offUrl();
        offPromise?.();
      };
    });
    return () => void offs.then((off) => off());
  }, [enabled]);

  // 꺼진 환경(Linux·브라우저)에서는 콜백을 아예 주지 않는다: useDragMove가 창 밖 끌기를 지원하는 것으로 오해하면 앱 안 끌기가 달라진다
  return enabled ? { onActivate, onLeaveWindow } : {};
}
