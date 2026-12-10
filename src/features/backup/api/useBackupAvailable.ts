import { useQuery } from "@tanstack/react-query";
import { useStorage } from "@/storage/StorageContext";

/** 서버 전체 백업을 쓸 수 있는 계정인가: 백업을 지원하는 서버 + 시스템 관리자 */
export function useBackupAvailable(): boolean {
  const source = useStorage().backupSource?.();
  const { data } = useQuery({
    queryKey: ["backup", "isAdmin"],
    queryFn: () => source!.isAdmin(),
    enabled: !!source,
    staleTime: Infinity,
    // 정전 뒤 서버보다 앱이 먼저 뜨면 첫 확인이 실패한다. 숨은 창이라 포커스로 다시 묻지 않으므로 실패면 1분마다 다시 확인
    refetchInterval: (q) => (q.state.status === "error" ? 60_000 : false),
  });
  return !!source && data === true;
}
