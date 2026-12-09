# 창 밖으로 끌어서 받기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 파일 목록에서 끈 항목이 창 밖으로 나가면 OS 끌기로 넘겨, Windows는 탐색기가 놓은 뒤 가상 파일로 받아 가고 macOS는 Finder가 알려준 위치에 기존 받기 큐로 받는다.

**Architecture:** JS가 끌기 시작 때 받을 목록(manifest)을 만들고, 포인터가 창을 벗어나면 Rust 커맨드 `start_drag_out`을 부른다. Rust는 메인 스레드에서 OS 끌기를 시작하고(Windows `DoDragDrop` + 직접 구현한 `IDataObject`, macOS `NSFilePromiseProvider`), 받기 주소(Windows)·목적지(macOS)가 필요할 때 이벤트로 JS에 묻고 커맨드로 답을 받는다.

**Tech Stack:** Tauri 2, React 19/TS, Vitest, Rust 2024, `windows` 0.62 + `windows-core` 0.62, `reqwest` 0.12(blocking, rustls + OS 신뢰 저장소), `objc2` 0.6 / `objc2-app-kit` 0.3 / `block2`.

**Spec:** [docs/superpowers/specs/2026-12-09-drag-out-download-design.md](../specs/2026-12-09-drag-out-download-design.md)

**시험 프로그램 참고(Task 3 필독):** `C:\Users\chang\AppData\Local\Temp\claude\s\052455081704\scratchpad\dragspike\NOTES.md`, `...\dragspike\src\main.rs` — 탐색기와 실제로 동작이 확인된 `IDataObject`/`IStream`/`IDataObjectAsyncCapability` 구현.

## Global Constraints

- Windows는 `CFSTR_FILEDESCRIPTORW` + `CFSTR_FILECONTENTS`(`IStream`)만 내놓는다. **`CF_HDROP`은 내놓지 않는다.**
- `GetAsyncMode` 기본 TRUE, 허용 효과는 `DROPEFFECT_COPY`만.
- `IStream::Read`가 메인 스레드에서 불리면 기다리지 말고 실패(`STG_E_READFAULT`)를 돌려준다.
- 받기 주소 요청 대기 시간 제한 30초.
- macOS completion handler는 그 항목의 받기가 **모두 끝난 뒤** 부르고, 실패하면 error를 넘긴다.
- Linux에서는 창 밖 끌기를 시작하지 않는다(지금과 같음).
- 앱 안 폴더로 끌어 옮기기·드래그 선택·Esc 취소·끈 뒤 click 무시는 그대로.
- 읽기 전용 저장소: 앱 안 이동은 막고 창 밖 끌기는 허용.
- 창 밖 끌기 중 앱 창에 놓인 drop은 업로드하지 않는다.
- 새 커맨드는 `build.rs`의 `COMMANDS`와 `capabilities/default.json`에 함께 넣는다.
- 화면 문구는 한국어.

## Review Focus

- 상대경로가 259자를 넘는 항목(`FILEDESCRIPTORW.cFileName`은 260 WCHAR) → 끌기를 시작하지 않고 "경로가 너무 긴 항목이 있어 창 밖으로 끌 수 없어요" 토스트. (Task 1 테스트)
- 빈 폴더 → Windows에서 빈 폴더로 생긴다(manifest에 폴더 항목이 들어간다). (Task 1 테스트)
- 복사 중 받기 주소 실패·만료·네트워크 끊김, 또는 JS가 답하지 않음 → 탐색기 오류 창, 앱은 멈추지 않음. (Task 3 테스트: 대기 시간 초과·오류 응답)
- 창 밖으로 끌었다가 앱 창 위에 다시 놓음 → 업로드되지 않음. (Task 5 테스트)
- 아주 큰 폴더라 목록 준비 중에 사용자가 이미 버튼을 놓음 → 아무 일도 없고 상태가 남지 않음(끌기 플래그 해제). (Task 5 수동 확인)

---

### Task 1: 받을 목록(manifest) 만들기

**Files:**
- Create: `src/features/dragout/manifest.ts`
- Test: `src/features/dragout/manifest.test.ts`

**Interfaces:**
- Produces:
  - `export type DragItem = { rel: string; path: string; size: number; dir: boolean }` — `rel`은 `/` 구분 상대경로(최상위 항목 이름부터), `path`는 서버 경로
  - `export class PathTooLongError extends Error`
  - `export async function buildDragManifest(entries: Entry[], listDir: (path: string) => Promise<Entry[]>): Promise<DragItem[]>` — 깊이 우선, 폴더는 자기 항목 다음에 하위 항목. `rel`이 259자를 넘으면 `PathTooLongError`
  - `export function subtreeOf(items: DragItem[], topRel: string): DragItem[]` — `topRel` 자신과 그 아래 항목(`topRel + "/"`로 시작)만

- [ ] **Step 1: 실패하는 테스트**

```ts
const e = (path: string, type: "file" | "dir", size = 0): Entry => ({ id: path, name: path.split("/").pop()!, type, size, mtime: 0, path });
const tree: Record<string, Entry[]> = { "/a": [e("/a/x.txt", "file", 3), e("/a/empty", "dir")], "/a/empty": [] };
const listDir = async (p: string) => tree[p] ?? [];

it("walks folders depth-first and keeps empty folders", async () => {
  expect(await buildDragManifest([e("/a", "dir"), e("/b.bin", "file", 9)], listDir)).toEqual([
    { rel: "a", path: "/a", size: 0, dir: true },
    { rel: "a/x.txt", path: "/a/x.txt", size: 3, dir: false },
    { rel: "a/empty", path: "/a/empty", size: 0, dir: true },
    { rel: "b.bin", path: "/b.bin", size: 9, dir: false },
  ]);
});

it("rejects a relative path longer than 259 chars", async () => {
  await expect(buildDragManifest([e("/" + "n".repeat(260), "file")], listDir)).rejects.toBeInstanceOf(PathTooLongError);
});

it("subtreeOf returns the item and its descendants only", async () => {
  const m = await buildDragManifest([e("/a", "dir"), e("/ab", "file")], listDir);
  expect(subtreeOf(m, "a").map((i) => i.rel)).toEqual(["a", "a/x.txt", "a/empty"]);
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run src/features/dragout/manifest.test.ts` → FAIL (모듈 없음)
- [ ] **Step 3: 위 Interfaces 구현** (`Entry`는 `@/storage/StorageProvider`)
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(dragout): 창 밖으로 끌 항목 목록 만들기`

### Task 2: 앱 안 끌기에서 창 밖으로 나가는 순간 알리기

**Files:**
- Modify: `src/features/browse/useDragMove.ts`
- Create: `src/features/browse/outsideWindow.ts`
- Test: `src/features/browse/outsideWindow.test.ts`

**Interfaces:**
- Produces:
  - `export function outsideWindow(x: number, y: number, width: number, height: number): boolean` — `x < 0 || y < 0 || x >= width || y >= height`
  - `useDragMove(entries, selected, onStart, onDrop, opts: DragMoveOptions)` — 마지막 인자가 `disabled: boolean`에서 바뀐다:
    ```ts
    export type DragMoveOptions = {
      /** 앱 안 폴더로 옮기기를 막는다(읽기 전용). 창 밖 끌기는 막지 않는다 */
      moveDisabled: boolean;
      /** 문턱을 넘어 끌기가 시작된 순간(목록 미리 만들기용) */
      onActivate?: (items: Entry[]) => void;
      /** 끌던 포인터가 창 밖으로 나간 순간. 이 훅의 끌기는 여기서 끝난다 */
      onLeaveWindow?: (items: Entry[]) => void;
    };
    ```

- [ ] **Step 1: 실패하는 테스트** — `outsideWindow(-1, 5, 100, 100) === true`, `outsideWindow(5, 100, 100, 100) === true`, `outsideWindow(0, 0, 100, 100) === false`, `outsideWindow(99, 99, 100, 100) === false`
- [ ] **Step 2: 실패 확인** — `npx vitest run src/features/browse/outsideWindow.test.ts` → FAIL
- [ ] **Step 3: 구현**
  - `outsideWindow` 작성.
  - `useDragMove`: `onLeaveWindow`도 `moveDisabled`도 없으면 지금처럼 시작하지 않는다(즉 `moveDisabled && !opts.onLeaveWindow`일 때만 `false`). 활성화되는 순간 `onActivate(items)` 한 번. `move`에서 `outsideWindow(ev.clientX, ev.clientY, innerWidth, innerHeight)`이고 `onLeaveWindow`가 있으면 `stop()` 후 `onLeaveWindow(items)` — **pointer capture 해제는 하지 않는다**(OS 끌기가 버튼 눌린 상태를 이어받아야 함; `stop()`의 `releasePointerCapture`는 이 경로에서만 건너뛴다). `moveDisabled`면 `folderAt`이 항상 `null`(폴더 위에 놓기 없음).
  - [MainScreen.tsx](../../../src/features/browse/MainScreen.tsx) 호출부는 `{ moveDisabled: readOnly }`로만 바꾼다(창 밖 연결은 Task 5).
- [ ] **Step 4: 확인** — `npx vitest run && npx tsc --noEmit && npm run lint` 통과
- [ ] **Step 5: 커밋** — `feat(browse): 끌던 포인터가 창 밖으로 나가면 알린다`

### Task 3: Windows 가상 파일 끌기 (Rust)

**Files:**
- Create: `src-tauri/src/dragout/mod.rs` (커맨드, 상태, 이벤트, 플랫폼 분기), `src-tauri/src/dragout/windows.rs` (COM 객체), `src-tauri/src/dragout/descriptor.rs` (FILEGROUPDESCRIPTORW 바이트 만들기 — 순수 함수, 모든 OS에서 컴파일)
- Modify: `src-tauri/src/lib.rs` (`mod dragout;`, `.manage(...)`, `generate_handler!`), `src-tauri/build.rs` (`COMMANDS`), `src-tauri/capabilities/default.json`, `src-tauri/Cargo.toml`

**Interfaces:**
- Produces (JS가 쓴다):
  - 커맨드 `start_drag_out(items: Vec<DragItem>) -> Result<bool, String>` — async. 메인 스레드에서 끌기를 돌리고, 끌기가 끝나면(놓음/취소) 돌아온다. 놓았으면 `true`, 취소면 `false`. Linux는 바로 `Ok(false)`.
  - 커맨드 `drag_out_url(request: u64, url: Option<String>, error: Option<String>)`
  - 이벤트 `dragout-url` payload `{ request: u64, path: String }` — JS는 `storage.downloadUrl(libId, path)`로 답한다
  - `DragItem` serde: `{ rel: String, path: String, size: u64, dir: bool }` (Task 1과 같은 모양)
- Cargo: `windows`에 `Win32_System_Ole`, `Win32_System_Com_StructuredStorage`, `Win32_System_Memory`, `Win32_System_SystemServices`, `Win32_Foundation` 등 시험 프로그램이 쓴 feature 추가, `windows-core = "0.62"`(윈도우 전용), `reqwest = { version = "0.12", default-features = false, features = ["blocking", "rustls-tls-native-roots"] }`(윈도우 전용).

- [ ] **Step 1: 실패하는 테스트** (`descriptor.rs` 안 `#[cfg(test)]`)
  - `group_descriptor(&items)`: 앞 4바이트가 항목 수, 항목당 592바이트, 폴더 항목은 `dwFileAttributes`에 `FILE_ATTRIBUTE_DIRECTORY`(0x10), 파일 항목은 `FD_FILESIZE` 플래그와 크기(상·하위 32비트), 이름은 `rel`의 `/`를 `\`로 바꾼 UTF-16 + NUL.
  - `wait_url(rx, timeout)`: 응답 오기 전 시간 초과면 `Err`, 오류 응답(`error: Some`)이면 `Err`, URL이면 `Ok(url)`.
- [ ] **Step 2: 실패 확인** — `cd src-tauri && cargo test dragout` → FAIL
- [ ] **Step 3: 구현**
  - `descriptor.rs`: `group_descriptor(items: &[DragItem]) -> Vec<u8>`(packed 구조체를 바이트로 직접 씀), `wait_url(rx: &Receiver<UrlReply>, timeout: Duration) -> Result<String, String>`.
  - `mod.rs`: 상태 `DragOut { next: AtomicU64, pending: Mutex<HashMap<u64, Sender<UrlReply>>> }`, `start_drag_out`은 `app.run_on_main_thread`로 끌기를 실행하고 oneshot으로 결과를 기다린다. `request_url(app, path) -> Result<String, String>`: 메인 스레드면 즉시 `Err`, 아니면 이벤트를 보내고 `wait_url(.., 30초)`.
  - `windows.rs`: 시험 프로그램 구조를 따른다 — `IDataObject`(FileGroupDescriptorW, FileContents `lindex`별, `SetData`로 들어온 HGLOBAL 형식 저장 후 `GetData`로 반환, `EnumFormatEtc`), `IDataObjectAsyncCapability`(기본 async TRUE), `IDropSource`, `IStream`(첫 `Read`에 `request_url` → reqwest blocking GET, 이후 본문 그대로; HTTP 오류·주소 오류는 `STG_E_READFAULT`). 폴더 항목의 `FileContents` 요청은 `DV_E_FORMATETC`.
  - 커맨드 등록·`COMMANDS`·capabilities에 `allow-start-drag-out`, `allow-drag-out-url` 추가.
- [ ] **Step 4: 확인** — `cd src-tauri && cargo test dragout && cargo clippy --all-targets` 오류 없음, `cargo build` 성공
- [ ] **Step 5: 커밋** — `feat(dragout): Windows 탐색기로 끌어 받기(가상 파일)`

### Task 4: macOS 파일 약속 끌기 (Rust)

**Files:**
- Create: `src-tauri/src/dragout/macos.rs`
- Modify: `src-tauri/src/dragout/mod.rs` (macOS 분기, 커맨드 하나 추가), `src-tauri/Cargo.toml`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`, `src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: Task 3의 `DragOut` 상태, `start_drag_out` 커맨드(같은 이름, macOS 분기).
- Produces:
  - 이벤트 `dragout-promise` payload `{ request: u64, dest: String, rel: String }` — `dest`는 Finder가 준 목적지 경로(그 항목 이름까지 포함), `rel`은 최상위 항목의 `rel`
  - 커맨드 `drag_out_promise_done(request: u64, error: Option<String>)` — completion handler를 부른다(`error`면 `NSError`)
- Cargo(macOS 전용): `objc2-app-kit` feature에 `NSFilePromiseProvider`, `NSDraggingItem`, `NSDraggingSession`, `NSDraggingSource`(프로토콜), `NSView`, `NSResponder`, `NSEvent`, `NSApplication`, `NSWindow`, `NSPasteboard` 등 필요한 것, `objc2-foundation`에 `NSURL`, `NSError`, `NSOperation` 등, `block2 = "0.6"`.

- [ ] **Step 1: 구현**
  - 최상위 항목마다 `NSFilePromiseProvider`(파일은 확장자로 UTType, 폴더는 `public.folder`), 델리게이트는 `define_class!`로: `fileNameForType`은 최상위 이름, `writePromiseToURL:completionHandler:`는 completion block을 `request` id로 보관하고 `dragout-promise` 이벤트를 보낸다. 쓰기 작업 큐는 메인 큐가 아닌 `NSOperationQueue`.
  - `start_drag_out`(macOS): 메인 창 webview `NSView`에서 `NSApp.currentEvent`로 `beginDraggingSessionWithItems`. `NSDraggingSource`의 `sourceOperationMaskForDraggingContext` → Copy, `draggingSession:endedAtPoint:operation:`에서 커맨드 결과를 돌려준다(operation이 none이면 `false`).
  - `drag_out_promise_done`: 보관한 block을 꺼내 부른다.
- [ ] **Step 2: 확인** — Windows에서: `rustup target add aarch64-apple-darwin` 후 `cd src-tauri && cargo check --target aarch64-apple-darwin` 성공(링크 없이 컴파일 확인). Windows `cargo build`도 깨지지 않음.
- [ ] **Step 3: 커밋** — `feat(dragout): macOS Finder로 끌어 받기(파일 약속)`

### Task 5: JS 연결 (끌기 시작·주소 응답·macOS 받기·업로드 막기)

**Files:**
- Create: `src/features/dragout/dragOutState.ts`, `src/features/dragout/useDragOut.ts`, `src/features/dragout/promiseJobs.ts`
- Test: `src/features/dragout/promiseJobs.test.ts`, `src/features/dragout/dragOutState.test.ts`
- Modify: `src/features/browse/MainScreen.tsx`, `src/features/upload/DropZone.tsx`

**Interfaces:**
- Consumes: Task 1 `DragItem`, `buildDragManifest`, `subtreeOf`, `PathTooLongError`; Task 2 `DragMoveOptions`; Task 3·4 커맨드·이벤트 이름.
- Produces:
  - `dragOutState.ts`: `isDragOutActive(): boolean`, `setDragOutActive(v: boolean): void`
  - `promiseJobs.ts`: `promiseTargets(items: DragItem[], topRel: string, dest: string): { item: DragItem; dir: string; name: string }[]` — 파일 항목만, `dir`은 `dest` 아래 상대 폴더(최상위 파일이면 `dest`의 부모 폴더, `name`은 `dest`의 마지막 이름), 경로 구분자는 `dest`가 쓰는 것(`/`)
  - `useDragOut(libId: string | null): { onActivate(items: Entry[]): void; onLeaveWindow(items: Entry[]): void }`

- [ ] **Step 1: 실패하는 테스트**

```ts
it("maps a dropped folder's files under the Finder destination", () => {
  const items = [
    { rel: "a", path: "/a", size: 0, dir: true },
    { rel: "a/x.txt", path: "/a/x.txt", size: 3, dir: false },
    { rel: "a/s/y.txt", path: "/a/s/y.txt", size: 1, dir: false },
  ];
  expect(promiseTargets(items, "a", "/Users/me/Desktop/a").map(({ dir, name }) => [dir, name])).toEqual([
    ["/Users/me/Desktop/a", "x.txt"],
    ["/Users/me/Desktop/a/s", "y.txt"],
  ]);
});
it("maps a single dropped file to its destination", () => {
  const items = [{ rel: "b.bin", path: "/b.bin", size: 9, dir: false }];
  expect(promiseTargets(items, "b.bin", "/Users/me/Desktop/b.bin").map(({ dir, name }) => [dir, name])).toEqual([["/Users/me/Desktop", "b.bin"]]);
});
it("drag-out flag toggles", () => {
  setDragOutActive(true);
  expect(isDragOutActive()).toBe(true);
  setDragOutActive(false);
  expect(isDragOutActive()).toBe(false);
});
```

- [ ] **Step 2: 실패 확인** — `npx vitest run src/features/dragout` → FAIL
- [ ] **Step 3: 구현**
  - `useDragOut`: `isTauri() && !isLinux()`가 아니면 두 콜백 모두 아무것도 안 함. `onActivate`에서 `buildDragManifest(items, (p) => storage.listDir(libId, p))` 프로미스를 ref에 보관. `onLeaveWindow`에서 `setDragOutActive(true)` → 프로미스 대기(`PathTooLongError`면 `toast.error("경로가 너무 긴 항목이 있어 창 밖으로 끌 수 없어요")`, 그 밖의 오류는 `toast.error(toUserMessage(err))`) → `invoke("start_drag_out", { items })` → `finally`에서 `setDragOutActive(false)`.
  - 같은 훅에서 마운트 동안 `listen("dragout-url")` → `storage.downloadUrl(libId, path)` 결과로 `invoke("drag_out_url", { request, url })`, 실패면 `{ request, error }`. macOS면 `listen("dragout-promise")` → `promiseTargets(마지막 manifest, rel, dest)`마다 `invoke("free_path", { dir, name })`로 경로를 정해 `downloads.add(...)` → `waitSettled(downloads, ids, s => s === "done" || s === "failed")` → 하나라도 실패면 `drag_out_promise_done({ request, error })`, 아니면 `{ request }`. 받기 주소 응답을 위한 `libId`는 끌기를 시작할 때의 값을 ref로 고정한다.
  - `DropZone`: `onDrop` 맨 앞에서 `isDragOutActive()`면 무시.
  - `MainScreen`: `const dragOut = useDragOut(loc.libId)`, `useDragMove(..., { moveDisabled: readOnly, onActivate: dragOut.onActivate, onLeaveWindow: dragOut.onLeaveWindow })`.
- [ ] **Step 4: 확인** — `npx vitest run && npx tsc --noEmit && npm run lint` 통과. Playwright(브라우저 모드, `npm run dev`, mock 저장소)로 앱 안 끌어 옮기기가 그대로인지 1280px에서 확인(폴더 위에 놓으면 옮겨짐, 빈 곳에서는 드래그 선택), 스크린샷 저장.
- [ ] **Step 5: 커밋** — `feat(dragout): 창 밖으로 끌면 OS 끌기로 넘기고 받기 연결`

### 사람 확인 (Task 5 뒤, 사용자가 실제 앱에서)

`npm run tauri dev`로:
1. 파일 하나 → 바탕화면: 놓자마자 끌기가 끝나고 탐색기 복사 창 → 파일 생성.
2. 폴더(하위 폴더·빈 폴더 포함) → 탐색기 폴더 창: 구조 그대로.
3. 끌다가 Esc / 창 밖에서 다시 앱 위로 와서 놓기: 아무 일 없음, 업로드 안 됨.
4. 읽기 전용 저장소에서 창 밖 끌기 됨, 앱 안 폴더로는 안 옮겨짐.
5. (Mac이 있으면) Finder·Mail에 놓기.
