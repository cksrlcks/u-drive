# 로그인 화면 최근 서버 버튼 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 예전에 로그인에 성공한 서버를 로그인 카드의 서버 입력칸 아래 버튼으로 보여주고, 누르면 서버 주소(와 아이디)를 채운다.

**Architecture:** [session.ts](../../../src/storage/session.ts)에 최근 서버 목록 읽기·기록 함수를 추가하고(localStorage 새 키, `Storage` 주입으로 테스트), [LoginScreen.tsx](../../../src/features/auth/LoginScreen.tsx)가 로그인 성공 뒤 기록하고 펼친 서버 영역에 버튼을 그린다.

**Tech Stack:** React 19, TypeScript, Vitest, Tailwind, 기존 `@/components/ui/button`.

**Spec:** [docs/superpowers/specs/2026-12-09-recent-servers-design.md](../specs/2026-12-09-recent-servers-design.md)

## Global Constraints

- 비밀번호·토큰은 저장하지 않는다.
- 로그인에 **성공**했을 때만 기록한다.
- 최대 5개, 같은 서버는 하나(주소 기준, 대소문자·끝 `/` 무시), 새 기록이 맨 앞.
- 자동 로그인이 꺼져 있으면 `username`은 `null`.
- 저장 키: `seadrive.recentServers`.
- 모든 화면 문구는 한국어.

## Review Focus

- localStorage 값이 깨졌거나(JSON 아님, 배열 아님, 항목 모양이 다름) 비어 있을 때 → 빈 목록으로 읽고 화면이 죽지 않는다. (Task 1 테스트)
- 같은 서버를 `https://A.com/`과 `https://a.com`으로 기록 → 하나만 남고 맨 앞으로 온다. (Task 1 테스트)
- 같은 서버를 자동 로그인 끄고 다시 로그인 → 예전에 기록된 아이디를 `null`로 덮어쓰지 않는다(아이디를 지우면 버튼의 쓸모가 줄어든다). (Task 1 테스트)
- 입력칸에 주소를 직접 고치는 중 → 지금 입력칸과 같은 서버의 버튼만 빠지고 나머지는 그대로 보인다. (Task 2 화면 확인)
- 목록이 5개일 때 좁은 카드(w-88) 안에서 버튼이 줄바꿈되고 긴 호스트는 잘린다. (Task 2 화면 확인)

---

### Task 1: 최근 서버 저장소 함수

**Files:**
- Modify: `src/storage/session.ts`
- Test: `src/storage/session.test.ts`

**Interfaces:**
- Produces:
  - `export interface RecentServer { baseUrl: string; username: string | null }`
  - `export function loadRecentServers(local?: Storage): RecentServer[]` — 기본값 `localStorage`, 깨진 값이면 `[]`
  - `export function recordRecentServer(entry: RecentServer, local?: Storage): void`
  - `export function sameServer(a: string, b: string): boolean` — 대소문자·끝 `/` 무시 비교

- [ ] **Step 1: 실패하는 테스트 작성** (`session.test.ts`의 기존 `memStorage()` 재사용, 새 `describe("recentServers")`)

```ts
it("returns [] for missing or broken data", () => {
  const l = memStorage();
  expect(loadRecentServers(l)).toEqual([]);
  l.setItem("seadrive.recentServers", "{not json");
  expect(loadRecentServers(l)).toEqual([]);
  l.setItem("seadrive.recentServers", JSON.stringify({ a: 1 }));
  expect(loadRecentServers(l)).toEqual([]);
  l.setItem("seadrive.recentServers", JSON.stringify([{ baseUrl: 3 }, { baseUrl: "https://a.com", username: null }]));
  expect(loadRecentServers(l)).toEqual([{ baseUrl: "https://a.com", username: null }]);
});

it("puts the newest first, dedupes by address and keeps 5", () => {
  const l = memStorage();
  for (const h of ["a", "b", "c", "d", "e", "f"]) recordRecentServer({ baseUrl: `https://${h}.com`, username: h }, l);
  expect(loadRecentServers(l).map((s) => s.baseUrl)).toEqual(["https://f.com", "https://e.com", "https://d.com", "https://c.com", "https://b.com"]);
  recordRecentServer({ baseUrl: "https://C.com/", username: "c2" }, l);
  expect(loadRecentServers(l)[0]).toEqual({ baseUrl: "https://C.com/", username: "c2" });
  expect(loadRecentServers(l).filter((s) => sameServer(s.baseUrl, "https://c.com"))).toHaveLength(1);
});

it("keeps the known username when the new record has none", () => {
  const l = memStorage();
  recordRecentServer({ baseUrl: "https://a.com", username: "kim" }, l);
  recordRecentServer({ baseUrl: "https://a.com", username: null }, l);
  expect(loadRecentServers(l)[0]).toEqual({ baseUrl: "https://a.com", username: "kim" });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run src/storage/session.test.ts`
Expected: FAIL (`loadRecentServers` is not exported)

- [ ] **Step 3: `session.ts`에 위 Interfaces 구현**

키 `seadrive.recentServers`, 최대 5개. `sameServer`는 양쪽을 `trim().replace(/\/+$/, "").toLowerCase()` 해서 비교. 저장된 주소는 마지막으로 기록한 그대로 둔다.

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run src/storage/session.test.ts`
Expected: PASS (기존 테스트 포함)

- [ ] **Step 5: 커밋**

```bash
git add src/storage/session.ts src/storage/session.test.ts
git commit -m "feat(auth): 로그인 성공한 서버를 최근 목록에 기록"
```

### Task 2: 로그인 화면 버튼

**Files:**
- Modify: `src/features/auth/LoginScreen.tsx`

**Interfaces:**
- Consumes: Task 1의 `loadRecentServers`, `recordRecentServer`, `sameServer`, `RecentServer`

- [ ] **Step 1: 로그인 성공 뒤 기록**

`submit()`에서 `connectionFor(baseUrl)` 결과를 변수로 받아 `login(...)`에 넘기고, `await login(...)`이 끝난 직후 `recordRecentServer({ baseUrl: conn.baseUrl, username: autoLogin ? username : null })`. 실패(throw)하면 기록하지 않는다.

- [ ] **Step 2: 버튼 렌더링**

- `recent` 상태는 `useState(() => loadRecentServers())`로 한 번 읽는다.
- `showServer`일 때 서버 `Input` 바로 아래에 `recent.filter((s) => !sameServer(s.baseUrl, baseUrl))`를 `flex flex-wrap gap-1.5`로 그린다. 하나도 없으면 아무것도 그리지 않는다.
- 각 버튼: `<Button type="button" variant="secondary" size="xs">`, 글자는 `s.baseUrl.replace(/^https?:\/\//, "")`, `max-w-full truncate`, `title`에 전체 주소.
- 누르면 `setBaseUrl(s.baseUrl)`, `s.username`이 있으면 `setUsername(s.username)`, `setError(null)`, 비밀번호 칸에 포커스(비밀번호 `Input`에 `ref`).

- [ ] **Step 3: 타입·테스트·린트**

Run: `npx tsc --noEmit && npx vitest run && npm run lint`
Expected: 오류 없음

- [ ] **Step 4: 화면 확인 (Playwright, `npm run dev`의 브라우저 모드)**

로그인 화면에서 localStorage `seadrive.recentServers`에 5개를 넣고 새로고침 → 서버 영역 펼치기 → 다음을 PC(1280px)·좁은 창(720px) 둘 다 확인하고 스크린샷을 남긴다.
- 버튼이 서버 입력칸 아래에 있고 카드 밖으로 넘치지 않는다(긴 호스트는 잘림).
- 입력칸과 같은 서버의 버튼은 보이지 않는다.
- 버튼을 누르면 서버 칸·아이디 칸이 채워지고 비밀번호 칸에 포커스가 간다.
- 서버 영역을 접으면 버튼이 사라진다.

- [ ] **Step 5: 커밋**

```bash
git add src/features/auth/LoginScreen.tsx
git commit -m "feat(auth): 로그인 화면 서버 칸 아래 최근 서버 버튼"
```
