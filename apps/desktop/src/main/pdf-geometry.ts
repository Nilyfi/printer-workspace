import type { PDFPage } from "pdf-lib";

/** The visible page box in the PDF's unrotated coordinate system. */
export function visiblePdfBox(page: PDFPage) {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  const left = Math.max(media.x, crop.x);
  const bottom = Math.max(media.y, crop.y);
  const right = Math.min(media.x + media.width, crop.x + crop.width);
  const top = Math.min(media.y + media.height, crop.y + crop.height);
  if (
    ![left, bottom, right, top].every(Number.isFinite) ||
    right <= left ||
    top <= bottom
  )
    throw new Error("PDF page has an empty or invalid visible box");
  return {
    left,
    bottom,
    right,
    top,
    width: right - left,
    height: top - bottom,
  };
}

/** Visible dimensions after the page's clockwise /Rotate metadata is applied. */
export function visiblePdfSize(page: PDFPage) {
  const { width, height } = visiblePdfBox(page);
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  return angle === 90 || angle === 270
    ? { width: height, height: width }
    : { width, height };
}
