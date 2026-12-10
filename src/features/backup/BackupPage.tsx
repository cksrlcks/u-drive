import { useEffect, useState } from "react";
import { cn } from "cn";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { setPrefs, useAppPrefs } from "@/features/settings/appPrefs";
import { btnOutline } from "@/features/settings/buttonStyles";
import { Row } from "@/features/settings/SettingsRow";
import { Section } from "@/features/settings/SettingsSection";
import { isTauri } from "@/features/shell/platform";
import { formatSize } from "@/lib/format";
import { useSession, useStorage } from "@/storage/StorageContext";
import { BackupConfirmDialog } from "./BackupConfirmDialog";
import { BackupLogDialog } from "./BackupLogDialog";
import { backupRoot, forgetLibrary, loadLastResult, setLastRunSlot, startBackup, stopBackup, useBackupState } from "./backupStore";
import { resultText } from "./lib/resultText";
import { isStale, lastSlot } from "./lib/schedule";
import type { LibOutcome } from "./type";

const NOT_APP = "설치된 앱에서만 실행할 수 있습니다";

/** 설정 → 백업: 서버 전체를 이 PC에 받아 둔다(관리자만) */
export function BackupPage() {
  const source = useStorage().backupSource?.();
  const { onUnauthorized } = useSession();
  const prefs = useAppPrefs();
  const st = useBackupState();
  const app = isTauri();
  const [confirm, setConfirm] = useState<LibOutcome | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const root = backupRoot();

  useEffect(() => {
    void loadLastResult();
  }, [prefs.backupDir]);

  const run = (opts?: { confirm?: string }) => source && void startBackup(source, opts).then((r) => r?.error === "다시 로그인 필요" && onUnauthorized());

  async function pickDir() {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const dir = await open({ title: "백업 위치", directory: true, defaultPath: root });
    if (typeof dir === "string") setPrefs({ backupDir: dir });
  }

  // 켜거나 시각을 바꾼 순간 이미 지난 시각이면 바로 돌지 않고 다음 예약부터
  const setDaily = (on: boolean) => {
    if (on) setLastRunSlot(lastSlot(new Date(), prefs.backupTime));
    setPrefs({ backupDaily: on });
  };
  const setTime = (time: string) => {
    if (!/^\d{2}:\d{2}$/.test(time)) return;
    if (prefs.backupDaily) setLastRunSlot(lastSlot(new Date(), time));
    setPrefs({ backupTime: time });
  };

  const last = st.last;
  const stale = isStale(new Date(), st.lastSuccessAt, prefs.backupDaily);
  const held = last?.libraries.filter((l) => l.status === "needsConfirm" || l.status === "serverMissing") ?? [];
  const hasLog = !!last && (last.failures.length > 0 || last.libraries.some((l) => l.status === "encrypted"));
  const p = st.progress;

  return (
    <>
      <Section title="백업 위치">
        <Row
          title="백업 위치"
          desc={
            <>
              <span className="break-all text-foreground">{root}</span>
              <br />
              모든 사람의 파일이 들어갑니다. 이 폴더는 관리자만 열 수 있게 권한을 설정하세요
            </>
          }
        >
          <button type="button" disabled={!app || st.running} onClick={() => void pickDir()} className={btnOutline}>
            변경
          </button>
        </Row>
      </Section>

      <Section title="실행">
        <Row title="지금 백업" desc={app ? "바뀐 파일만 받습니다. 처음에는 전체를 받아 오래 걸립니다" : NOT_APP}>
          {st.running ? (
            <button type="button" onClick={stopBackup} className={btnOutline}>
              중지
            </button>
          ) : (
            <button type="button" disabled={!app || !source} onClick={() => run()} className={btnOutline}>
              이 PC에 백업받기
            </button>
          )}
        </Row>
        <Row title="주기적으로 백업" desc={app ? "앱이 켜져 있어야 실행됩니다. 일반 → 'U-Drive 자동 실행'을 켜 두세요" : NOT_APP}>
          <span className="flex shrink-0 items-center gap-3">
            <Input type="time" aria-label="백업 시각" value={prefs.backupTime} disabled={!app} onChange={(e) => setTime(e.target.value)} className="h-8 w-28" />
            <Checkbox aria-label="주기적으로 백업" checked={prefs.backupDaily} disabled={!app} onCheckedChange={(v) => setDaily(!!v)} />
          </span>
        </Row>
        {st.running && (
          <Row title="진행 중" desc={<span className="block truncate">{p ? `${p.libName} (${p.libIndex}/${p.libTotal})${p.path ? ` · ${p.path}` : ""}` : "준비 중…"}</span>}>
            <span className="flex w-44 shrink-0 flex-col items-end gap-1.5">
              <Progress value={p ? Math.max(1.5, ((p.libIndex - 1) / p.libTotal) * 100) : 1.5} className="w-full **:data-[slot=progress-track]:h-1.5 **:data-[slot=progress-track]:bg-foreground/15" />
              <span className="text-xs text-muted-foreground">
                파일 {(p?.files ?? 0).toLocaleString()}개 · {formatSize(p?.bytes ?? 0)} 받음
              </span>
            </span>
          </Row>
        )}
      </Section>

      <Section title="마지막 백업">
        <Row
          title={last ? resultText(last) : "아직 백업하지 않았습니다"}
          desc={stale ? <span className="text-destructive">주기적 백업이 36시간 넘게 성공하지 못했습니다. 앱이 켜져 있고 로그인되어 있는지 확인하세요</span> : last ? `받은 파일 ${last.files.toLocaleString()}개 · ${formatSize(last.bytes)}` : undefined}
        >
          {hasLog && (
            <button type="button" onClick={() => setLogOpen(true)} className={btnOutline}>
              로그 보기
            </button>
          )}
        </Row>
        {held.map((l) => (
          <Row
            key={l.id}
            title={`${l.owner}/${l.name}`}
            desc={
              <span className={cn(l.status === "needsConfirm" && "text-destructive")}>
                {l.status === "needsConfirm" ? `바뀌거나 사라진 파일 ${l.pending}개 — 대량 변경이라 멈췄습니다` : "서버에서 찾을 수 없습니다. 백업 사본은 그대로 둡니다. 이 줄이 남아 있으면 30일 정리를 하지 않으니, 확인했으면 목록에서 빼세요"}
              </span>
            }
          >
            {l.status === "needsConfirm" ? (
              <button type="button" disabled={!app || st.running} onClick={() => setConfirm(l)} className={btnOutline}>
                확인하고 계속
              </button>
            ) : (
              <button type="button" disabled={!app || st.running} onClick={() => void forgetLibrary(l.id)} className={btnOutline}>
                목록에서 빼기
              </button>
            )}
          </Row>
        ))}
      </Section>

      <BackupConfirmDialog
        lib={confirm}
        onCancel={() => setConfirm(null)}
        onConfirm={(l) => {
          setConfirm(null);
          run({ confirm: l.id });
        }}
      />
      <BackupLogDialog result={last} open={logOpen} onClose={() => setLogOpen(false)} />
    </>
  );
}
