import { describe, expect, it } from "vitest";
import { outsideWindow } from "./outsideWindow";

describe("outsideWindow", () => {
  it("음수 좌표는 창 밖", () => expect(outsideWindow(-1, 5, 100, 100)).toBe(true));
  it("아래·오른쪽 끝(width·height 이상)은 창 밖", () => {
    expect(outsideWindow(5, 100, 100, 100)).toBe(true);
    expect(outsideWindow(100, 5, 100, 100)).toBe(true);
    expect(outsideWindow(5, -1, 100, 100)).toBe(true);
  });
  it("창 안은 false", () => {
    expect(outsideWindow(0, 0, 100, 100)).toBe(false);
    expect(outsideWindow(99, 99, 100, 100)).toBe(false);
  });
});
