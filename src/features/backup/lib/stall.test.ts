import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withStall } from "./stall";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("withStall", () => {
  it("rejects when nothing arrives for the stall time", async () => {
    const p = withStall(() => new Promise<void>(() => {}), 1000, () => {});
    const check = expect(p).rejects.toThrow("응답 없음");
    await vi.advanceTimersByTimeAsync(1000);
    await check;
  });

  it("keeps waiting while bytes keep arriving", async () => {
    const seen: number[] = [];
    const p = withStall(
      (onBytes) =>
        new Promise<void>((resolve) => {
          let n = 0;
          const id = setInterval(() => {
            onBytes(++n);
            if (n === 5) {
              clearInterval(id);
              resolve();
            }
          }, 600);
        }),
      1000,
      (n) => seen.push(n),
    );
    await vi.advanceTimersByTimeAsync(3000);
    await expect(p).resolves.toBeUndefined();
    expect(seen).toEqual([1, 2, 3, 4, 5]);
  });

  it("passes through the download's own error", async () => {
    await expect(withStall(() => Promise.reject(new Error("404")), 1000, () => {})).rejects.toThrow("404");
  });
});
