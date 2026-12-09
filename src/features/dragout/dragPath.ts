/** start_drag_out에 넘기는 path에 저장소 id를 실어 둔다. Rust는 path를 받기 주소 요청(dragout-url)에 그대로 되돌려 줄 뿐이다 */
export const encodeDragPath = (libId: string, path: string) => `${libId}:${path}`;

/** 첫 ':'까지가 저장소 id(UUID라 ':'가 없다). 형식이 아니면 null */
export function decodeDragPath(encoded: string): { libId: string; path: string } | null {
  const i = encoded.indexOf(":");
  return i > 0 ? { libId: encoded.slice(0, i), path: encoded.slice(i + 1) } : null;
}
