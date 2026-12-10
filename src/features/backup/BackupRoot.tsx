import { useEffect, useRef, useState } from "react";
import { getPrefs, useAppPrefs } from "@/features/settings/appPrefs";
import { isTauri } from "@/features/shell/platform";
import { useSession, useStorage } from "@/storage/StorageContext";
import { useBackupAvailable } from "./api/useBackupAvailable";
import { getLastRunSlot, loadLastResult, setLastRunSlot, startBackup, useBackupState } from "./backupStore";
import { isDue, lastSlot } from "./lib/schedule";
import { trayText } from "./lib/trayText";
import { setTrayTooltip } from "./native";

const TICK_MS = 60_000;
const state0 = { running: false, progress: null, last: null, lastSuccessAt: null };

/** 매일 백업 예약 실행과 트레이 툴팁. 관리자 계정·설치된 앱에서만 */
export function BackupRoot() {
  const storage = useStorage();
  const { onUnauthorized } = useSession();
  const unauth = useRef(onUnauthorized);
  unauth.current = onUnauthorized;
  const on = useBackupAvailable() && isTauri();
  const state = useBackupState();
  const { backupDaily } = useAppPrefs();
  // 1분마다 바뀌어 트레이의 "36시간 넘게 성공 없음"이 시간만 지나도 갱신된다
  const [clock, setClock] = useState(() => Date.now());

  useEffect(() => {
    if (!on) return;
    void loadLastResult();
    const source = storage.backupSource!();
    // 숨긴 창에서 타이머가 늦게 와도 "가장 최근 예약 시각을 돌았나"로 판단하므로 결과는 맞다
    const tick = () => {
      const { backupTime, backupDaily: daily } = getPrefs();
      const now = new Date();
      setClock(now.getTime());
      if (!isDue(now, backupTime, daily, getLastRunSlot())) return;
      setLastRunSlot(lastSlot(now, backupTime));
      void startBackup(source).then((r) => r?.error === "다시 로그인 필요" && unauth.current());
    };
    tick();
    const id = setInterval(tick, TICK_MS);
    return () => clearInterval(id);
  }, [on, storage]);

  // 동작하지 않을 때(관리자 확인 실패·로그아웃)도 매일 백업이 켜져 있으면 "멈춤"을 남긴다
  useEffect(() => {
    if (isTauri()) void setTrayTooltip(trayText(state, backupDaily, new Date(clock), on));
  }, [on, state, backupDaily, clock]);
  useEffect(() => () => void setTrayTooltip(trayText(state0, getPrefs().backupDaily, new Date(), false)), []);

  return null;
}
