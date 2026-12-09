const FULL_WIDTH: Record<string, string> = { ":": "：", "*": "＊", "?": "？", '"': "＂", "<": "＜", ">": "＞", "|": "｜" };

/** Windows에 저장할 수 없는 파일·폴더 이름을 저장할 수 있게 바꾼다. 보통 이름은 그대로 */
export function safeName(name: string): string {
  let s = name
    .replace(/[:*?"<>|]/g, (c) => FULL_WIDTH[c])
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f]/g, "_")
    .replace(/[. ]+$/, "_");
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)) s = `_${s}`;
  return s;
}
