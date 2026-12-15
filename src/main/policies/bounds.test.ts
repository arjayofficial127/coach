import { describe, expect, it } from "vitest";
import { constrainBrowserBounds, scaleBrowserBounds } from "./bounds";

describe("browser bounds policy", () => {
  it("keeps the native view inside the trusted window content", () => {
    expect(
      constrainBrowserBounds(
        { x: 200, y: 100, width: 2_000, height: 2_000 },
        { width: 1_200, height: 800 },
      ),
    ).toEqual({ x: 200, y: 100, width: 1_000, height: 700 });
  });

  it("rejects non-finite values", () => {
    expect(() =>
      constrainBrowserBounds(
        { x: Number.NaN, y: 0, width: 10, height: 10 },
        { width: 100, height: 100 },
      ),
    ).toThrow("finite");
  });
});

describe("scaleBrowserBounds", () => {
  it("leaves 100% zoom alone and scales edges with the shell zoom", () => {
    const rect = { x: 48, y: 130, width: 632, height: 646 };
    expect(scaleBrowserBounds(rect, 1)).toBe(rect);
    expect(scaleBrowserBounds(rect, 1.5)).toEqual({ x: 72, y: 195, width: 948, height: 969 });
    // Adjacent rectangles still meet after rounding.
    const left = scaleBrowserBounds({ x: 0, y: 0, width: 233, height: 10 }, 1.1);
    const right = scaleBrowserBounds({ x: 233, y: 0, width: 100, height: 10 }, 1.1);
    expect(left.x + left.width).toBe(right.x);
    expect(scaleBrowserBounds(rect, Number.NaN)).toBe(rect);
  });
});
