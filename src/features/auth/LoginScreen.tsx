import { IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CloudMark } from "@/components/ui/cloud-mark";
import { Input } from "@/components/ui/input";
import { useSession } from "@/storage/StorageContext";
import { connectionFor, loadPrefs, loadRecentServers, recordRecentServer, sameServer, savePrefs, type RecentServer } from "@/storage/session";
import { isMac, isTauri, showWindowControls } from "@/features/shell/platform";
import { checkForUpdate } from "@/features/shell/updater";
import { UpdateNotice } from "@/features/shell/UpdateNotice";
import { VersionCheck } from "@/features/shell/VersionCheck";
import { WindowControls } from "@/features/shell/WindowControls";
import { loginErrorMessage } from "./loginError";

export function LoginScreen() {
  const { session, login } = useSession();
  const prefs = loadPrefs();
  const [baseUrl, setBaseUrl] = useState(session.connection.baseUrl);
  const [showServer, setShowServer] = useState(false);
  const [username, setUsername] = useState(prefs.username ?? "");
  const [password, setPassword] = useState("");
  const [autoLogin, setAutoLogin] = useState(prefs.autoLogin);
  const [otp, setOtp] = useState("");
  const [otpRequired, setOtpRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recent] = useState(() => loadRecentServers());
  const passwordRef = useRef<HTMLInputElement>(null);
  // 로그인이 풀려 있어도 새 버전을 받을 수 있게 여기서도 한 번 조용히 확인한다
  useEffect(() => void checkForUpdate(), []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      savePrefs({ username: autoLogin ? username : null, autoLogin });
      const conn = connectionFor(baseUrl);
      await login(conn, username, password, otp || undefined, { persistent: autoLogin });
      // 기록 실패(저장 공간 부족 등)가 성공한 로그인을 오류로 보이게 하면 안 된다
      try {
        recordRecentServer({ baseUrl: conn.baseUrl, username: autoLogin ? username : null });
      } catch (recordErr) {
        console.warn("최근 서버 기록 실패", recordErr);
      }
    } catch (err) {
      const info = loginErrorMessage(err);
      setError(info.message);
      if (info.otpRequired) setOtpRequired(true);
    } finally {
      setBusy(false);
    }
  }

  const host = baseUrl.replace(/^https?:\/\//, "");
  // 지금 입력칸에 있는 서버는 빼고 보여준다
  const otherServers = recent.filter((s) => !sameServer(s.baseUrl, baseUrl));

  function pickServer(s: RecentServer) {
    setBaseUrl(s.baseUrl);
    if (s.username) setUsername(s.username);
    setError(null);
    // 서버를 바꾸면 2단계 인증도 처음부터
    setOtp("");
    setOtpRequired(false);
    passwordRef.current?.focus();
  }

  const drag = isTauri() ? { "data-tauri-drag-region": true } : {};
  return (
    <div className="relative flex h-screen flex-col bg-linear-to-b from-background to-sidebar">
      {/* 기본 제목 표시줄이 없으므로 로그인 화면에도 드래그 영역과 창 버튼을 둔다 */}
      <div {...drag} className={isMac() && isTauri() ? "flex h-9 shrink-0 pl-20" : "flex h-9 shrink-0"}>
        <div {...drag} className="flex-1" />
        {showWindowControls() && <WindowControls />}
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 pb-9">
      <form onSubmit={submit} className="flex w-88 flex-col gap-4 rounded-xl border border-border bg-card p-8 text-sm shadow-float">
        <div className="flex flex-col items-center gap-2 pb-2">
          <CloudMark className="size-14" />
          <h1 className="text-xl font-semibold tracking-tight">U-Drive</h1>
          <p className="text-xs tracking-normal text-muted-foreground">저장소에 연결하려면 로그인하세요</p>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium">아이디</span>
          <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" placeholder="이메일" className="h-9" required autoFocus={!prefs.username} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium">비밀번호</span>
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className="h-9" required autoFocus={!!prefs.username} ref={passwordRef} />
        </label>
        {otpRequired && (
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium">2단계 인증 코드</span>
            <Input value={otp} onChange={(e) => setOtp(e.target.value)} inputMode="numeric" className="h-9" autoFocus />
          </label>
        )}

        <div className="flex items-center gap-5 text-xs">
          <label className="flex cursor-default items-center gap-2">
            <Checkbox checked={autoLogin} onCheckedChange={(v) => setAutoLogin(!!v)} />
            자동 로그인
          </label>
        </div>

        {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}

        <Button type="submit" disabled={busy} className="h-9 w-full">
          {busy ? "로그인 중..." : "로그인"}
        </Button>

        <div className="flex flex-col gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
          <button type="button" onClick={() => setShowServer((v) => !v)} className="flex w-full items-center justify-between gap-2 rounded py-0.5 hover:text-foreground">
            <span className="shrink-0">서버</span>
            <span className="flex min-w-0 items-center gap-1">
              <span className="truncate text-foreground">{host}</span>
              {showServer ? <IconChevronUp className="size-3.5 shrink-0" /> : <IconChevronDown className="size-3.5 shrink-0" />}
            </span>
          </button>
          {showServer && <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://..." className="h-8 md:text-xs" required />}
          {showServer && otherServers.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {otherServers.map((s) => (
                <Button key={s.baseUrl} type="button" variant="secondary" size="xs" title={s.baseUrl} onClick={() => pickServer(s)} className="max-w-full">
                  {/* 버튼은 flex 라 글자 줄임은 안쪽 span 에서 한다 */}
                  <span className="truncate">{s.baseUrl.replace(/^https?:\/\//, "")}</span>
                </Button>
              ))}
            </div>
          )}
        </div>
      </form>
      <VersionCheck />
      </div>
      <div className="absolute right-3 bottom-3 z-20">
        <UpdateNotice />
      </div>
    </div>
  );
}
