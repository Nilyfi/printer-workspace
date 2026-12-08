import { describe, expect, it } from "vitest";
import type { Page, Rotation } from "@printer/contracts";
import { clampCrop, physicalSize, viewToSource } from "../src/index";

describe("source pixel geometry", () => {
  it("quantizes a fractional dragged crop outwards to complete source pixels", () => {
    expect(
      clampCrop(
        { x: 0.25, y: 0.5, width: 10.5, height: 11.25 },
        { width: 100, height: 100 },
      ),
    ).toEqual({ x: 0, y: 0, width: 11, height: 12 });
  });
  it("clamps a crop to source bounds while retaining at least one pixel", () => {
    expect(
      clampCrop(
        { x: -10, y: 20, width: 40, height: 200 },
        { width: 100, height: 100 },
      ),
    ).toEqual({ x: 0, y: 20, width: 30, height: 80 });
    expect(
      clampCrop(
        { x: 120, y: -20, width: 0, height: 0 },
        { width: 100, height: 100 },
      ),
    ).toEqual({ x: 99, y: 0, width: 1, height: 1 });
    expect(
      clampCrop(
        { x: 60, y: 50, width: -20, height: -10 },
        { width: 100, height: 100 },
      ),
    ).toEqual({ x: 40, y: 40, width: 20, height: 10 });
    expect(() =>
      clampCrop(
        { x: NaN, y: 0, width: 10, height: 10 },
        { width: 100, height: 100 },
      ),
    ).toThrow();
    expect(() =>
      clampCrop(
        { x: 0, y: 0, width: 10, height: 10 },
        { width: 0, height: 100 },
      ),
    ).toThrow();
  });

  // Removing any inverse rotation branch, pan subtraction, zoom, or crop offset breaks these hand-derived points.
  it.each([
    [0, { x: 30, y: 50 }],
    [90, { x: 550, y: 30 }],
    [180, { x: 370, y: 550 }],
    [270, { x: 50, y: 370 }],
  ] as const)(
    "maps rotated crop coordinates at rotation %i back to original pixels",
    (rotation, rotated) => {
      for (const zoom of [0.5, 1, 2]) {
        const result = viewToSource(
          { x: 11 + rotated.x * zoom, y: -7 + rotated.y * zoom },
          {
            widthPx: 1200,
            heightPx: 1800,
            crop: { x: 100, y: 200, width: 400, height: 600 },
            rotation: rotation as Rotation,
            zoom,
            pan: { x: 11, y: -7 },
          },
        );
        expect(result.x).toBeCloseTo(130, 8);
        expect(result.y).toBeCloseTo(250, 8);
      }
    },
  );

  it("converts source DPI and cropped dimensions to points before rotating", () => {
    const p: Page = {
      id: "p",
      assetId: "a",
      kind: "image",
      widthPx: 1200,
      heightPx: 1800,
      dpiX: 300,
      dpiY: 300,
      crop: { x: 100, y: 200, width: 600, height: 900 },
      rotation: 0,
    };
    expect(physicalSize(p)).toEqual({ widthPt: 144, heightPt: 216 });
    expect(physicalSize({ ...p, rotation: 90 })).toEqual({
      widthPt: 216,
      heightPt: 144,
    });
    expect(physicalSize({ ...p, rotation: 180 })).toEqual({
      widthPt: 144,
      heightPt: 216,
    });
    expect(physicalSize({ ...p, rotation: 270, dpiY: 150 })).toEqual({
      widthPt: 432,
      heightPt: 144,
    });
    expect(() => physicalSize({ ...p, dpiX: 0 })).toThrow(/dpi/i);
  });

  it("rejects a nonpositive zoom rather than producing invalid crop coordinates", () => {
    expect(() =>
      viewToSource(
        { x: 1, y: 1 },
        {
          widthPx: 100,
          heightPx: 100,
          rotation: 0,
          zoom: 0,
          pan: { x: 0, y: 0 },
        },
      ),
    ).toThrow(/zoom/i);
  });
});
