import type {
  DocumentSnapshot,
  PaperSize,
  PrintCell,
  PrintLayout,
  PrintSettings,
  PrintSide,
  Rotation,
} from "@printer/contracts";
import { physicalSize, positive } from "./geometry";
import { resolvePrintSelection } from "./print-selection";

const A4: PaperSize = { id: "A4", name: "A4", widthMm: 210, heightMm: 297 };
const grids: Record<PrintSettings["pagesPerSide"], readonly [number, number]> =
  { 1: [1, 1], 2: [2, 1], 4: [2, 2], 6: [2, 3], 9: [3, 3], 16: [4, 4] };

export function validateCopies(copies: number): void {
  if (!Number.isSafeInteger(copies) || copies < 1)
    throw new Error("Copies must be a positive integer");
}

export function cloneSide(side: PrintSide): PrintSide {
  return { ...side, cells: side.cells.map((cell) => ({ ...cell })) };
}

/** Only composes a single document set. Copies are owned by the simplex/duplex pass planners. */
export function composePrintLayout(
  document: DocumentSnapshot,
  settings: PrintSettings,
  paper: PaperSize = A4,
): PrintLayout {
  validateCopies(settings.copies);
  if (paper.id !== settings.paperSizeId)
    throw new Error(
      "Selected paper size requires a matching supported paper definition",
    );
  positive(paper.widthMm, "Paper width");
  positive(paper.heightMm, "Paper height");
  if (
    settings.orientation !== "portrait" &&
    settings.orientation !== "landscape"
  )
    throw new Error("Invalid paper orientation");
  if (settings.scale !== "actual" && settings.scale !== "fit")
    throw new Error("Invalid print scale");
  const grid = grids[settings.pagesPerSide];
  if (!grid) throw new Error("Unsupported pages per side");
  const [columns, rows] = grid;
  const shortPt = (Math.min(paper.widthMm, paper.heightMm) * 72) / 25.4;
  const longPt = (Math.max(paper.widthMm, paper.heightMm) * 72) / 25.4;
  const widthPt = settings.orientation === "portrait" ? shortPt : longPt;
  const heightPt = settings.orientation === "portrait" ? longPt : shortPt;
  const portraitMargins = paper.marginsMm ?? {
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
  };
  const margins =
    settings.orientation === "portrait"
      ? portraitMargins
      : {
          left: portraitMargins.bottom,
          top: portraitMargins.left,
          right: portraitMargins.top,
          bottom: portraitMargins.right,
        };
  const inset = {
    left: (margins.left * 72) / 25.4,
    top: (margins.top * 72) / 25.4,
    right: (margins.right * 72) / 25.4,
    bottom: (margins.bottom * 72) / 25.4,
  };
  if (Object.values(inset).some((v) => !Number.isFinite(v) || v < 0))
    throw Error("Invalid printable margins");
  const contentWidthPt = widthPt - inset.left - inset.right,
    contentHeightPt = heightPt - inset.top - inset.bottom;
  positive(contentWidthPt, "Printable width");
  positive(contentHeightPt, "Printable height");
  const cellWidth = contentWidthPt / columns;
  const cellHeight = contentHeightPt / rows;
  const selectedPageIds = resolvePrintSelection(
    document,
    settings.pageSelection,
  );
  const byId = new Map(document.pages.map((page) => [page.id, page]));
  const sides: PrintSide[] = [];
  for (
    let start = 0;
    start < selectedPageIds.length;
    start += settings.pagesPerSide
  ) {
    const cells: PrintCell[] = [];
    for (let index = 0; index < settings.pagesPerSide; index++) {
      const pageId = selectedPageIds[start + index] ?? null;
      const xPt = inset.left + (index % columns) * cellWidth;
      const yPt = inset.top + Math.floor(index / columns) * cellHeight;
      if (!pageId) {
        cells.push({
          pageId: null,
          xPt,
          yPt,
          widthPt: cellWidth,
          heightPt: cellHeight,
          rotation: 0,
        });
        continue;
      }
      const page = byId.get(pageId)!;
      let { widthPt: pageWidth, heightPt: pageHeight } = physicalSize(page);
      let rotation = page.rotation;
      // PDF dimensions already include /Rotate and any edits. Turn only the
      // printed copy 90° counterclockwise before scaling and centering.
      if (
        page.kind === "pdf" &&
        settings.pagesPerSide === 1 &&
        ((pageWidth > pageHeight && cellWidth < cellHeight) ||
          (pageWidth < pageHeight && cellWidth > cellHeight))
      ) {
        [pageWidth, pageHeight] = [pageHeight, pageWidth];
        rotation = ((rotation + 270) % 360) as Rotation;
      }
      const scale =
        settings.pagesPerSide > 1 || settings.scale === "fit"
          ? Math.min(cellWidth / pageWidth, cellHeight / pageHeight)
          : 1;
      const contentWidth = pageWidth * scale;
      const contentHeight = pageHeight * scale;
      cells.push({
        pageId,
        xPt: xPt + (cellWidth - contentWidth) / 2,
        yPt: yPt + (cellHeight - contentHeight) / 2,
        widthPt: contentWidth,
        heightPt: contentHeight,
        rotation,
      });
    }
    sides.push({ widthPt, heightPt, rotation: 0, cells });
  }
  return { sides, selectedPageIds };
}

export function repeatCopies<T>(
  items: readonly T[],
  copies: number,
  collate: boolean,
  clone: (item: T) => T,
): T[] {
  validateCopies(copies);
  const result: T[] = [];
  if (collate) {
    for (let copy = 0; copy < copies; copy++)
      for (const item of items) result.push(clone(item));
  } else {
    for (const item of items)
      for (let copy = 0; copy < copies; copy++) result.push(clone(item));
  }
  return result;
}

export function expandSimplexCopies(
  layout: PrintLayout,
  settings: PrintSettings,
): PrintSide[] {
  if (settings.sides !== "simplex")
    throw new Error("Manual duplex requires physical-sheet copy planning");
  return repeatCopies(
    layout.sides,
    settings.copies,
    settings.collate,
    cloneSide,
  );
}
