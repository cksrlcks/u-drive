/** 한 라이브러리에서 바뀌거나 사라질 파일이 이 비율을 넘고 MASS_CHANGE_MIN개 이상이면 멈추고 확인을 받는다 */
export const MASS_CHANGE_RATIO = 0.3;
export const MASS_CHANGE_MIN = 50;
/** _변경전·_삭제됨 보관 일수 */
export const KEEP_DAYS = 30;
/** 파일 몇 개마다 매니페스트를 저장할지(끊겨도 이만큼만 다시 받는다) */
export const FLUSH_EVERY = 50;
/** 받기 실패 시 다시 시도 횟수. 간격은 2s·4s·8s */
export const RETRIES = 3;
export const CONCURRENCY = 3;
/** 주기 백업이 켜져 있는데 마지막 성공이 이보다 오래되면 경고 */
export const STALE_HOURS = 36;
export const DEFAULT_DIR = "D:\\backup\\files";
export const DEFAULT_TIME = "02:00";
/** 받는 중 이만큼 아무것도 오지 않으면 그 시도를 실패로 보고 다시 시도한다 */
export const STALL_MS = 5 * 60_000;
