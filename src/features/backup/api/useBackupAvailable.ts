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
  });
  return !!source && data === true;
}
