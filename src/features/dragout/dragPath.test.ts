import { describe, expect, it } from "vitest";
import { decodeDragPath, encodeDragPath } from "./dragPath";

describe("dragPath", () => {
  it("round-trips, even when the path contains ':'", () => {
    const id = "3f2c1a9e-5b7d-4c11-8a02-0e9d6b7c4a10";
    expect(decodeDragPath(encodeDragPath(id, "/a:b/c.txt"))).toEqual({ libId: id, path: "/a:b/c.txt" });
  });
  it("rejects a value without a library id", () => {
    expect(decodeDragPath("/a.txt")).toBeNull();
    expect(decodeDragPath(":/a.txt")).toBeNull();
  });
});
