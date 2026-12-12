import { describe, expect, it } from "vitest";
import { defaultPrintSettings } from "@printer/contracts";
import type { DocumentSnapshot, PrintSettings } from "@printer/contracts";
import { composePrintLayout, expandSimplexCopies } from "../src/index";

const document: DocumentSnapshot = {
  id: "d",
  revision: 2,
  pages: [1, 2, 3, 4, 5].map((n) => ({
    id: `p${n}`,
    assetId: `a${n}`,
    kind: "image",
    widthPx: 300,
    heightPx: 600,
    dpiX: 300,
    dpiY: 300,
    rotation: n === 2 ? 90 : 0,
  })),
};
const settings = (extra: Partial<PrintSettings> = {}): PrintSettings => ({
  ...defaultPrintSettings(),
  ...extra,
});

describe("print layout", () => {
  it("fits content inside driver printable margins rather than clipping it at the paper edge", () => {
    const paper = {
      id: "A4",
      name: "A4",
      widthMm: 210,
      heightMm: 297,
      marginsMm: { left: 5, top: 5, right: 5, bottom: 5 },
    };
    const cell = composePrintLayout(document, settings(), paper).sides[0]
      .cells[0];
    expect(cell.yPt).toBeCloseTo((5 * 72) / 25.4, 6);
    expect(cell.heightPt).toBeCloseTo((287 * 72) / 25.4, 6);
    expect(cell.xPt).toBeCloseTo((33.25 * 72) / 25.4, 6);
  });
  it("changes output paper orientation without mutating page rotation or expanding copies", () => {
    const portrait = composePrintLayout(document, settings({ copies: 2 }));
    const landscape = composePrintLayout(
      document,
      settings({ orientation: "landscape" }),
    );
    expect(portrait.sides).toHaveLength(5);
    expect(portrait.sides[0].widthPt).toBeCloseTo(595.27559, 4);
    expect(portrait.sides[0].heightPt).toBeCloseTo(841.88976, 4);
    expect(landscape.sides[0].widthPt).toBeCloseTo(841.88976, 4);
    expect(landscape.sides[0].heightPt).toBeCloseTo(595.27559, 4);
    expect(landscape.sides[1].cells[0].rotation).toBe(90);
    expect(document.pages[1].rotation).toBe(90);
  });

  it.each([
    ["portrait", "actual", 500, 700, 38, 46, [0, 270]],
    ["landscape", "actual", 700, 500, 46, 38, [270, 0]],
    ["portrait", "fit", 540, 756, 18, 18, [0, 270]],
    ["landscape", "fit", 756, 540, 18, 18, [270, 0]],
  ] as const)(
    "orients each PDF page before centering on %s paper at %s scale",
    (orientation, scale, width, height, x, y, rotations) => {
      const page = {
        id: "portrait",
        assetId: "pdf",
        kind: "pdf",
        rotation: 0,
        widthPx: 500,
        heightPx: 700,
        dpiX: 72,
        dpiY: 72,
      } as const;
      const mixed = {
        ...document,
        pages: [
          page,
          { ...page, id: "landscape", widthPx: 700, heightPx: 500 },
        ],
      };
      // Letter with a 540 x 756 pt printable area and a wider right margin.
      const paper = {
        id: "Letter",
        name: "Letter",
        widthMm: 215.9,
        heightMm: 279.4,
        marginsMm: { left: 6.35, top: 6.35, right: 19.05, bottom: 6.35 },
      };
      const layout = composePrintLayout(
        mixed,
        settings({ orientation, scale, paperSizeId: paper.id }),
        paper,
      );
      expect(layout.sides.map((s) => s.cells[0].rotation)).toEqual(rotations);
      for (const side of layout.sides) {
        const cell = side.cells[0];
        expect(cell.widthPt).toBeCloseTo(width);
        expect(cell.heightPt).toBeCloseTo(height);
        expect(cell.xPt).toBeCloseTo(x);
        expect(cell.yPt).toBeCloseTo(y);
      }
      expect(mixed.pages.map((p) => p.rotation)).toEqual([0, 0]);
    },
  );

  it.each([
    [1, 5, 5],
    [2, 3, 6],
    [4, 2, 8],
    [6, 1, 6],
    [9, 1, 9],
    [16, 1, 16],
  ] as const)(
    "lays out N-up %i in reading order with explicit blank cells",
    (pagesPerSide, sideCount, cellCount) => {
      const layout = composePrintLayout(document, settings({ pagesPerSide }));
      const ids = layout.sides.flatMap((side) =>
        side.cells.map((cell) => cell.pageId),
      );
      expect(layout.sides).toHaveLength(sideCount);
      expect(ids).toHaveLength(cellCount);
      expect(ids.slice(0, 5)).toEqual(["p1", "p2", "p3", "p4", "p5"]);
      expect(ids.slice(5)).toEqual(Array(ids.length - 5).fill(null));
      expect(
        layout.sides.every((side) => side.cells.length === pagesPerSide),
      ).toBe(true);
      for (const side of layout.sides) {
        for (const cell of side.cells) {
          expect(cell.xPt).toBeGreaterThanOrEqual(0);
          expect(cell.yPt).toBeGreaterThanOrEqual(0);
          expect(cell.xPt + cell.widthPt).toBeLessThanOrEqual(
            side.widthPt + 1e-8,
          );
          expect(cell.yPt + cell.heightPt).toBeLessThanOrEqual(
            side.heightPt + 1e-8,
          );
        }
      }
    },
  );

  it("uses actual physical size for 1-up and fits proportionally within N-up cells", () => {
    const actual = composePrintLayout(document, settings({ scale: "actual" }));
    expect(actual.sides[0].cells[0].widthPt).toBe(72);
    expect(actual.sides[0].cells[0].heightPt).toBe(144);
    const nupActual = composePrintLayout(
      document,
      settings({ scale: "actual", pagesPerSide: 4 }),
    );
    const nupFit = composePrintLayout(
      document,
      settings({ scale: "fit", pagesPerSide: 4 }),
    );
    expect(nupActual).toEqual(nupFit);
    expect(
      nupFit.sides[0].cells[0].widthPt / nupFit.sides[0].cells[0].heightPt,
    ).toBeCloseTo(0.5);
    expect(nupFit.sides[0].cells[0].xPt).toBeLessThan(
      nupFit.sides[0].cells[1].xPt,
    );
    expect(nupFit.sides[0].cells[0].yPt).toBeLessThan(
      nupFit.sides[0].cells[2].yPt,
    );
  });

  it("uses selected source pages with crop and rotated anisotropic DPI size", () => {
    const cropped = {
      ...document,
      pages: [
        {
          ...document.pages[0],
          widthPx: 1200,
          heightPx: 1800,
          dpiX: 300,
          dpiY: 150,
          rotation: 90 as const,
          crop: { x: 100, y: 200, width: 600, height: 900 },
        },
      ],
    };
    const result = composePrintLayout(cropped, settings({ scale: "actual" }));
    expect(result.sides[0].cells[0]).toMatchObject({
      pageId: "p1",
      widthPt: 432,
      heightPt: 144,
      rotation: 90,
    });
    expect(
      composePrintLayout(
        document,
        settings({ pageSelection: { kind: "ranges", value: "2-4" } }),
      ).selectedPageIds,
    ).toEqual(["p2", "p3", "p4"]);
  });

  it("requires the selected non-A4 paper and rejects invalid copy counts", () => {
    expect(() =>
      composePrintLayout(document, settings({ paperSizeId: "Letter" })),
    ).toThrow(/paper/i);
    const letter = composePrintLayout(
      document,
      settings({ paperSizeId: "Letter" }),
      { id: "Letter", name: "Letter", widthMm: 215.9, heightMm: 279.4 },
    );
    expect(letter.sides[0].widthPt).toBeCloseTo(612);
    expect(letter.sides[0].heightPt).toBeCloseTo(792);
    expect(() =>
      composePrintLayout(document, settings(), {
        id: "Letter",
        name: "Letter",
        widthMm: 215.9,
        heightMm: 279.4,
      }),
    ).toThrow(/paper/i);
    for (const copies of [0, -1, 1.5, Infinity])
      expect(() => composePrintLayout(document, settings({ copies }))).toThrow(
        /cop/i,
      );
  });

  it("expands simplex copies once at physical-side level with collated and uncollated order", () => {
    const layout = composePrintLayout(document, settings({ pagesPerSide: 2 }));
    const ids = (sides: typeof layout.sides) =>
      sides.map((s) => s.cells.map((c) => c.pageId));
    expect(
      ids(expandSimplexCopies(layout, settings({ copies: 2, collate: true }))),
    ).toEqual([
      ["p1", "p2"],
      ["p3", "p4"],
      ["p5", null],
      ["p1", "p2"],
      ["p3", "p4"],
      ["p5", null],
    ]);
    expect(
      ids(expandSimplexCopies(layout, settings({ copies: 2, collate: false }))),
    ).toEqual([
      ["p1", "p2"],
      ["p1", "p2"],
      ["p3", "p4"],
      ["p3", "p4"],
      ["p5", null],
      ["p5", null],
    ]);
  });
});
