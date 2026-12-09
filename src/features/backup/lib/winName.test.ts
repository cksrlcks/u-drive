import { describe, expect, it } from "vitest";
import { safeName } from "./winName";

describe("safeName", () => {
  it("replaces characters Windows forbids with full-width ones", () => {
    expect(safeName("회의록: 12월?.hwp")).toBe("회의록： 12월？.hwp");
    expect(safeName('a*b"c<d>e|f')).toBe("a＊b＂c＜d＞e｜f");
  });

  it("replaces trailing spaces and dots with one underscore", () => {
    expect(safeName("끝.  ")).toBe("끝_");
    expect(safeName("a.")).toBe("a_");
  });

  it("prefixes reserved device names", () => {
    expect(safeName("CON")).toBe("_CON");
    expect(safeName("com1.txt")).toBe("_com1.txt");
    expect(safeName("CONSOLE")).toBe("CONSOLE");
  });

  it("replaces control characters", () => {
    expect(safeName("a\u0001b")).toBe("a_b");
  });

  it("keeps ordinary names", () => {
    expect(safeName("정상 이름.psd")).toBe("정상 이름.psd");
  });
});
