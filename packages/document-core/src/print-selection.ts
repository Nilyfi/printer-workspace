import type {
  DocumentSnapshot,
  PageId,
  PrintPageSelection,
} from "@printer/contracts";

export function resolvePrintSelection(
  document: DocumentSnapshot,
  selection: PrintPageSelection,
): PageId[] {
  if (selection.kind === "all") return document.pages.map((page) => page.id);
  if (selection.kind === "current") {
    if (!document.pages.some((page) => page.id === selection.pageId))
      throw new Error("The current page is not in this document snapshot");
    return [selection.pageId];
  }
  if (selection.kind !== "ranges" || !selection.value.trim())
    throw new Error("Enter a page range");
  const positions = new Set<number>();
  for (const token of selection.value.split(",")) {
    const match = /^\s*(\d+)\s*(?:[-–—]\s*(\d+)\s*)?$/.exec(token);
    if (!match)
      throw new Error("Invalid page range; use entries such as 1,3-5");
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 1 ||
      end < start ||
      end > document.pages.length
    )
      throw new Error("Page range is outside the document or reversed");
    for (let position = start; position <= end; position++)
      positions.add(position);
  }
  return document.pages
    .filter((_, index) => positions.has(index + 1))
    .map((page) => page.id);
}
