import { describe, expect, it } from "vitest";
import {
  applyCommand,
  createSession,
  physicalSize,
  snapshot,
} from "../src/index";
import type { Page, PageCommand, PerspectiveQuad } from "@printer/contracts";

const quad: PerspectiveQuad = [
  { x: 10, y: 10 },
  { x: 90, y: 20 },
  { x: 80, y: 90 },
  { x: 20, y: 80 },
];
const page: Page = {
  id: "p",
  assetId: "a",
  kind: "image",
  widthPx: 100,
  heightPx: 100,
  dpiX: 100,
  dpiY: 100,
  rotation: 0,
};
describe("perspective edits", () => {
  it("stores four independent corners and undo restores the original rectangular crop", () => {
    const before = applyCommand(createSession("s"), {
      type: "append",
      page: { ...page, crop: { x: 5, y: 5, width: 90, height: 90 } },
    });
    const after = applyCommand(before, {
      type: "perspective",
      pageId: "p",
      quad,
    } as unknown as PageCommand);
    expect(after.pages[0]).toMatchObject({ perspective: quad });
    expect(after.pages[0].crop).toBeUndefined();
    expect(applyCommand(after, { type: "undo" }).pages).toEqual(before.pages);
    expect(before.pages[0].crop).toBeDefined();
    const captured = snapshot(after);
    expect(Object.isFrozen((captured.pages[0] as any).perspective[0])).toBe(
      true,
    );
  });
  it("uses rectified edge lengths for physical output size before rotation", () => {
    const p = { ...page, perspective: quad };
    expect(physicalSize(p).widthPt).toBeCloseTo(
      Math.round(Math.hypot(80, 10)) * 0.72,
    );
    expect(physicalSize({ ...p, rotation: 90 }).heightPt).toBeCloseTo(
      Math.round(Math.hypot(80, 10)) * 0.72,
    );
  });
  it("rejects crossed, collapsed or out-of-bounds corners", () => {
    const before = applyCommand(createSession("s"), { type: "append", page });
    for (const invalid of [
      [quad[0], quad[2], quad[1], quad[3]],
      quad.map(() => ({ x: 1, y: 1 })),
      [{ x: -1, y: 0 }, ...quad.slice(1)],
    ])
      expect(() =>
        applyCommand(before, {
          type: "perspective",
          pageId: "p",
          quad: invalid,
        } as unknown as PageCommand),
      ).toThrow();
  });
});
