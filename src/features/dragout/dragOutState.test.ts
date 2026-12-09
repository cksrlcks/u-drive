import { describe, expect, it } from "vitest";
import { isDragOutActive, setDragOutActive } from "./dragOutState";

describe("dragOutState", () => {
  it("drag-out flag toggles", () => {
    setDragOutActive(true);
    expect(isDragOutActive()).toBe(true);
    setDragOutActive(false);
    expect(isDragOutActive()).toBe(false);
  });
});
