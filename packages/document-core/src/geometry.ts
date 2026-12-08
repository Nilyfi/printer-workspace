import type {
  CropRect,
  Page,
  Rotation,
  PerspectiveQuad,
} from "@printer/contracts";

export type Point = { x: number; y: number };
export function cropToQuad(rect: CropRect): PerspectiveQuad {
  return [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ];
}
export function validateQuad(quad: PerspectiveQuad, bounds: CropBounds): void {
  const width = "width" in bounds ? bounds.width : bounds.widthPx;
  const height = "height" in bounds ? bounds.height : bounds.heightPx;
  if (
    !Array.isArray(quad) ||
    quad.length !== 4 ||
    quad.some(
      (p) =>
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.y) ||
        p.x < 0 ||
        p.y < 0 ||
        p.x > width ||
        p.y > height,
    )
  )
    throw Error("Perspective corners must lie within the original image");
  for (let i = 0; i < 4; i++) {
    const a = quad[i],
      b = quad[(i + 1) % 4],
      c = quad[(i + 2) % 4];
    if (
      (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < 1 ||
      Math.hypot(b.x - a.x, b.y - a.y) < 1
    )
      throw Error(
        "Perspective corners must form a convex clockwise quadrilateral",
      );
  }
}
export function perspectiveSize(quad: PerspectiveQuad): {
  width: number;
  height: number;
} {
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  return {
    width: Math.max(
      1,
      Math.round(
        Math.max(distance(quad[0], quad[1]), distance(quad[3], quad[2])),
      ),
    ),
    height: Math.max(
      1,
      Math.round(
        Math.max(distance(quad[0], quad[3]), distance(quad[1], quad[2])),
      ),
    ),
  };
}
export type CropBounds =
  { width: number; height: number } | { widthPx: number; heightPx: number };
/** Pan is the screen position of the rotated crop's top-left corner; zoom is screen px/source px. */
export type ViewTransform = {
  widthPx: number;
  heightPx: number;
  rotation: Rotation;
  zoom: number;
  pan: Point;
  crop?: CropRect;
};

export function positive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0)
    throw new Error(`${name} must be finite and positive`);
}

function finite(values: number[], name: string): void {
  if (values.some((value) => !Number.isFinite(value)))
    throw new Error(`${name} must contain finite numbers`);
}

export function validRotation(rotation: number): asserts rotation is Rotation {
  if (![0, 90, 180, 270].includes(rotation))
    throw new Error("Rotation must be 0, 90, 180 or 270");
}

/** Intersect a dragged rectangle with source bounds, normalizing reversed handles and retaining one pixel. */
export function clampCrop(rect: CropRect, bounds: CropBounds): CropRect {
  const width = Math.floor("width" in bounds ? bounds.width : bounds.widthPx);
  const height = Math.floor(
    "height" in bounds ? bounds.height : bounds.heightPx,
  );
  positive(width, "Source width");
  positive(height, "Source height");
  if (width < 1 || height < 1)
    throw new Error("Source bounds must contain at least one pixel");
  finite(
    [
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      rect.x + rect.width,
      rect.y + rect.height,
    ],
    "Crop",
  );
  const x = Math.max(
    0,
    Math.min(width - 1, Math.floor(Math.min(rect.x, rect.x + rect.width))),
  );
  const y = Math.max(
    0,
    Math.min(height - 1, Math.floor(Math.min(rect.y, rect.y + rect.height))),
  );
  const right = Math.max(
    x + 1,
    Math.min(width, Math.ceil(Math.max(rect.x, rect.x + rect.width))),
  );
  const bottom = Math.max(
    y + 1,
    Math.min(height, Math.ceil(Math.max(rect.y, rect.y + rect.height))),
  );
  return { x, y, width: right - x, height: bottom - y };
}

export function viewToSource(point: Point, transform: ViewTransform): Point {
  positive(transform.zoom, "Zoom");
  validRotation(transform.rotation);
  finite(
    [point.x, point.y, transform.pan.x, transform.pan.y],
    "View coordinates",
  );
  const crop = clampCrop(
    transform.crop ?? {
      x: 0,
      y: 0,
      width: transform.widthPx,
      height: transform.heightPx,
    },
    transform,
  );
  const x = (point.x - transform.pan.x) / transform.zoom;
  const y = (point.y - transform.pan.y) / transform.zoom;
  let source: Point;
  switch (transform.rotation) {
    case 0:
      source = { x, y };
      break;
    case 90:
      source = { x: y, y: crop.height - x };
      break;
    case 180:
      source = { x: crop.width - x, y: crop.height - y };
      break;
    case 270:
      source = { x: crop.width - y, y: x };
      break;
  }
  return { x: source.x + crop.x, y: source.y + crop.y };
}

export function physicalSize(page: Page): {
  widthPt: number;
  heightPt: number;
} {
  positive(page.dpiX, "DPI X");
  positive(page.dpiY, "DPI Y");
  validRotation(page.rotation);
  positive(page.widthPx, "Source width");
  positive(page.heightPx, "Source height");
  if (page.perspective) {
    if (page.kind !== "image" || page.crop)
      throw Error(
        "Perspective editing requires an image without a rectangular crop",
      );
    validateQuad(page.perspective, page);
  }
  const crop = page.perspective
    ? perspectiveSize(page.perspective)
    : page.crop
      ? clampCrop(page.crop, page)
      : { width: page.widthPx, height: page.heightPx };
  const widthPt = (crop.width * 72) / page.dpiX;
  const heightPt = (crop.height * 72) / page.dpiY;
  return page.rotation === 90 || page.rotation === 270
    ? { widthPt: heightPt, heightPt: widthPt }
    : { widthPt, heightPt };
}
