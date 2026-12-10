/**
 * run이 stallMs 동안 진행(onBytes)이 없으면 "응답 없음"으로 실패시킨다.
 * 다운로드 플러그인은 타임아웃도 취소도 없어서, 멈춘 연결 하나가 백업 전체를 붙잡지 않게 한다.
 * 버려진 시도는 뒤에서 계속 돌 수 있으므로 호출하는 쪽이 시도마다 다른 파일에 받는다.
 */
export function withStall(run: (onBytes: (n: number) => void) => Promise<void>, stallMs: number, onBytes: (n: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer = setTimeout(() => reject(new Error("응답 없음")), stallMs);
    const tick = (n: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => reject(new Error("응답 없음")), stallMs);
      onBytes(n);
    };
    run(tick).then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
