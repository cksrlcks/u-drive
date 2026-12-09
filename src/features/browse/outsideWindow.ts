/** 포인터 좌표가 창(뷰포트) 밖인지 */
export function outsideWindow(x: number, y: number, width: number, height: number): boolean {
  return x < 0 || y < 0 || x >= width || y >= height;
}
