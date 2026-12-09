import { describe, expect, it } from "vitest";
import type { Entry } from "@/storage/StorageProvider";
import { buildDragManifest, PathTooLongError, subtreeOf, UnsafeNameError } from "./manifest";

const e = (path: string, type: "file" | "dir", size = 0): Entry => ({
  id: path,
  name: path.split("/").pop()!,
  type,
  size,
  mtime: 0,
  path,
});
const tree: Record<string, Entry[]> = { "/a": [e("/a/x.txt", "file", 3), e("/a/empty", "dir")], "/a/empty": [] };
const listDir = async (p: string) => tree[p] ?? [];

describe("buildDragManifest", () => {
  it("walks folders depth-first and keeps empty folders", async () => {
    expect(await buildDragManifest([e("/a", "dir"), e("/b.bin", "file", 9)], listDir)).toEqual([
      { rel: "a", path: "/a", size: 0, dir: true },
      { rel: "a/x.txt", path: "/a/x.txt", size: 3, dir: false },
      { rel: "a/empty", path: "/a/empty", size: 0, dir: true },
      { rel: "b.bin", path: "/b.bin", size: 9, dir: false },
    ]);
  });

  it("rejects a relative path longer than 259 chars", async () => {
    await expect(buildDragManifest([e("/" + "n".repeat(260), "file")], listDir)).rejects.toBeInstanceOf(
      PathTooLongError,
    );
  });

  it("accepts a relative path of exactly 259 chars", async () => {
    await expect(buildDragManifest([e("/" + "n".repeat(259), "file")], listDir)).resolves.toHaveLength(1);
  });
});

describe("subtreeOf", () => {
  it("returns the item and its descendants only", async () => {
    const m = await buildDragManifest([e("/a", "dir"), e("/ab", "file")], listDir);
    expect(subtreeOf(m, "a").map((i) => i.rel)).toEqual(["a", "a/x.txt", "a/empty"]);
  });
});

describe("buildDragManifest names", () => {
  const named = (name: string, type: "file" | "dir" = "file"): Entry => ({ ...e("/x", type), name });
  it.each(["..", ".", "", "a/b", "a\\b"])("rejects the name %j at the top level and in a child", async (name) => {
    await expect(buildDragManifest([named(name)], listDir)).rejects.toBeInstanceOf(UnsafeNameError);
    await expect(buildDragManifest([named("d", "dir")], async () => [named(name)])).rejects.toBeInstanceOf(UnsafeNameError);
  });
  it("accepts dots inside a name", async () => {
    expect((await buildDragManifest([named("..a")], listDir)).map((i) => i.rel)).toEqual(["..a"]);
  });
});
