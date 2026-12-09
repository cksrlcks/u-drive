import { describe, expect, it } from "vitest";
import { promiseTargets } from "./promiseJobs";

const pair = ({ dir, name }: { dir: string; name: string }) => [dir, name];

describe("promiseTargets", () => {
  it("maps a dropped folder's files under the Finder destination", () => {
    const items = [
      { rel: "a", path: "/a", size: 0, dir: true },
      { rel: "a/x.txt", path: "/a/x.txt", size: 3, dir: false },
      { rel: "a/s/y.txt", path: "/a/s/y.txt", size: 1, dir: false },
      { rel: "ab.txt", path: "/ab.txt", size: 1, dir: false },
    ];
    expect(promiseTargets(items, "a", "/Users/me/Desktop/a").map(pair)).toEqual([
      ["/Users/me/Desktop/a", "x.txt"],
      ["/Users/me/Desktop/a/s", "y.txt"],
    ]);
  });

  it("maps a single dropped file to its destination", () => {
    const items = [{ rel: "b.bin", path: "/b.bin", size: 9, dir: false }];
    expect(promiseTargets(items, "b.bin", "/Users/me/Desktop/b.bin").map(pair)).toEqual([["/Users/me/Desktop", "b.bin"]]);
  });
});
