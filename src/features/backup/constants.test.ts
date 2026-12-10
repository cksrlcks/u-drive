import { expect, it } from "vitest";
import { DEFAULT_DIR } from "./constants";

it("default backup folder is a real Windows path", () => {
  expect(DEFAULT_DIR.split("\\")).toEqual(["D:", "backup", "files"]);
});
