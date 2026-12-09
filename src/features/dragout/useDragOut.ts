import { useCallback, useEffect, useRef } from "react";
import { downloads } from "@/features/download/useDownloads";
import { waitSettled } from "@/features/mcp/waitSettled";
import { isLinux, isMac, isTauri } from "@/features/shell/platform";
import { useStorage } from "@/storage/StorageContext";
import type { Entry } from "@/storage/StorageProvider";
import { setDragOutActive, isDragOutActive } from "./dragOutState";
import { buildDragManifest, PathTooLongError, type DragItem } from "./manifest";
import { promiseTargets } from "./promiseJobs";

const TOO_LONG = "경로가 너무 긴 항목이 있어 창 밖으로 끌 수 없어요";
const msg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : typeof e === "string" ? e : fallback);

/** 지금(가장 최근 시작한) 끌기의 저장소와 받을 목록 */
type Drag = { libId: string; manifest: Promise<DragItem[]> };

/**
 * 창 밖으로 끌어 OS에 넘기고(Windows 가상 파일 · macOS 파일 약속) 놓은 뒤 받기 요청에 답한다.
 * Linux·브라우저에서는 아무것도 하지 않는다. onError는 사용자에게 보일 오류 문구를 받는다.
 */
export function useDragOut(libId: string | null, onError: (message: string) => void) {
  const storage = useStorage();
  const enabled = isTauri() && !isLinux();
  // ponytail: 받기 주소·약속 응답은 가장 최근 끌기의 libId·목록을 쓴다 — 한 번에 하나만 끌 수 있다(start_drag_out이 끝나기 전 새 끌기 없음)
  const drag = useRef<Drag | null>(null);
  const latest = useRef({ storage, onError });
  useEffect(() => {
    latest.current = { storage, onError };
  });

  const onActivate = useCallback(
    (items: Entry[]) => {
      if (!enabled || !libId || isDragOutActive()) return;
      const manifest = buildDragManifest(items, (p) => latest.current.storage.listDir(libId, p));
      manifest.catch(() => {}); // 창 밖으로 안 나가면 아무도 기다리지 않는다 — 처리 안 된 거부로 남기지 않는다
      drag.current = { libId, manifest };
    },
    [enabled, libId],
  );

  const onLeaveWindow = useCallback(
    async () => {
      const cur = drag.current;
      if (!enabled || !cur || isDragOutActive()) return;
      setDragOutActive(true); // 놓은 뒤 앱 위로 돌아온 드롭이 업로드로 번지지 않게
      try {
        const items = await cur.manifest;
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke<boolean>("start_drag_out", { items });
      } catch (err) {
        latest.current.onError(err instanceof PathTooLongError ? TOO_LONG : msg(err, "창 밖으로 끌지 못했습니다"));
      } finally {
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
          const cur = drag.current;
          if (!cur) throw new Error("받을 항목을 찾지 못했습니다");
          await invoke("drag_out_url", { request, url: await latest.current.storage.downloadUrl(cur.libId, path) });
        } catch (err) {
          await invoke("drag_out_url", { request, error: msg(err, "받기 주소를 얻지 못했습니다") });
        }
      });
      // macOS: Finder가 목적지(dest)를 주면 받기 큐로 받고, 끝나면(실패해도) 반드시 알린다
      const offPromise = isMac()
        ? await listen<{ request: number; dest: string; rel: string }>("dragout-promise", async ({ payload: { request, dest, rel } }) => {
            let error: string | undefined = "받기를 마치지 못했습니다";
            try {
              const cur = drag.current;
              if (!cur) throw new Error("받을 항목을 찾지 못했습니다");
              const items = await cur.manifest;
              // 빈 폴더까지 만든다: free_path는 dir을 만들어 주므로 이름은 아무거나
              for (const d of items.filter((i) => i.dir && (i.rel === rel || i.rel.startsWith(rel + "/")))) await invoke("free_path", { dir: dest + d.rel.slice(rel.length), name: "x" });
              const jobs = promiseTargets(items, rel, dest);
              // Finder가 이미 이름을 정했으니 최상위 파일은 dest에 그대로, 폴더 안 파일은 dest 아래에 쓴다(free_path는 부모 폴더 만들기용)
              const ids = downloads.add(
                await Promise.all(
                  jobs.map(async ({ item, dir, name }) => {
                    if (item.rel !== rel) await invoke("free_path", { dir, name });
                    return { name, size: item.size, url: () => latest.current.storage.downloadUrl(cur.libId, item.path), path: `${dir}/${name}` };
                  }),
                ),
              );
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

  return { onActivate, onLeaveWindow };
}
