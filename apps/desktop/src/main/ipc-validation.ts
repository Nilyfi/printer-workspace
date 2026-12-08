import { localized, type Language } from "../shared/language";
import { z } from "zod";
const id = z.string().min(1).max(300);
const point = z.object({ x: z.number().finite().min(0), y: z.number().finite().min(0) }).strict();
const quad = z.tuple([point, point, point, point]);
const crop = z
  .object({
    x: z.number().finite().min(0),
    y: z.number().finite().min(0),
    width: z.number().finite().positive(),
    height: z.number().finite().positive(),
  })
  .strict();
const page = z
  .object({
    id,
    assetId: id,
    kind: z.enum(["image", "pdf"]),
    widthPx: z.number().positive().max(100000),
    heightPx: z.number().positive().max(100000),
    dpiX: z.number().positive().max(9600),
    dpiY: z.number().positive().max(9600),
    sourcePageIndex: z.number().int().min(0).optional(),
    captureId: id.optional(),
    crop: crop.optional(),
    perspective: quad.optional(),
    rotation: z.union([
      z.literal(0),
      z.literal(90),
      z.literal(180),
      z.literal(270),
    ]),
  })
  .strict();
const scan = z
  .object({
    scannerId: id,
    driver: z.enum(["wia", "twain", "escl"]),
    source: z.enum(["glass", "adf"]),
    dpi: z.number().int().min(50).max(1200),
    color: z.enum(["color", "gray", "bw"]),
    pageSize: z.enum(["full", "A4", "Letter", "A5", "Photo10x15"]),
    regionMm: crop.optional(),
  })
  .strict();
const command = z.discriminatedUnion("type", [
  z.object({ type: z.literal("append"), page }).strict(),
  z.object({ type: z.literal("replace"), pageId: id, page }).strict(),
  z
    .object({ type: z.literal("rotate"), pageId: id, degrees: z.literal(90) })
    .strict(),
  z
    .object({ type: z.literal("crop"), pageId: id, rect: crop.optional() })
    .strict(),
  z.object({ type: z.literal("perspective"), pageId: id, quad: quad.optional() }).strict(),
  z.object({ type: z.literal("delete"), pageId: id }).strict(),
  z
    .object({
      type: z.literal("move"),
      pageId: id,
      toIndex: z.number().int().min(0),
    })
    .strict(),
  z.object({ type: z.literal("select"), pageId: id }).strict(),
  z.object({ type: z.literal("undo") }).strict(),
]);
const print = z
  .object({
    printerId: z.string().max(300),
    color: z.enum(["color", "mono"]),
    sides: z.enum(["simplex", "manual-duplex"]),
    binding: z.enum(["long", "short"]),
    orientation: z.enum(["portrait", "landscape"]),
    pageSelection: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("all") }).strict(),
      z.object({ kind: z.literal("current"), pageId: id }).strict(),
      z
        .object({ kind: z.literal("ranges"), value: z.string().max(10000) })
        .strict(),
    ]),
    copies: z.number().int().min(1).max(9999),
    collate: z.boolean(),
    scale: z.enum(["actual", "fit"]),
    pagesPerSide: z.union([1, 2, 4, 6, 9, 16].map((n) => z.literal(n))),
    paperSizeId: z.string().max(300),
    paperTypeId: z.string().max(300),
  })
  .strict();
const schemas: Record<string, z.ZodType> = {
  getState: z.tuple([]),
  listDevices: z.tuple([]),
  getPrinterSupplies: z.tuple([id, z.boolean().optional()]),
  importFiles: z.tuple([]),
  newDocument: z.tuple([]),
  revealLastExport: z.tuple([]),
  createPrintFromScan: z.tuple([]),
  openPrintFiles: z.tuple([]),
  getPrintPreview: z.tuple([z.object({ page: z.number().int().min(1).max(100000), workspaceId: id, settings: print }).strict().optional()]),
  submitPrint: z.tuple([]),
  applyCommand: z.tuple([command]),
  startScan: z.tuple([
    scan,
    z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("append") }).strict(),
      z.object({ kind: z.literal("replace"), pageId: id }).strict(),
    ]),
  ]),
  previewScan: z.tuple([scan]),
  cancelJob: z.tuple([id]),
  saveDocument: z.tuple([
    z
      .object({
        format: z.enum(["pdf", "jpg"]),
        compression: z.enum(["none", "low", "medium", "high"]),
        pages: z.union([z.literal("all"), z.array(id).max(10000)]),
        separatePdfPages: z.boolean(),
      })
      .strict(),
  ]),
  updatePrintSettings: z.tuple([print, id.optional()]),
  getPagePreview: z.tuple([page, z.boolean().optional(), z.boolean().optional()]),
  continueDuplex: z.tuple([id]),
  abandonDuplex: z.tuple([id]),
};
export function validateCall(
  method: string,
  args: unknown,
  language: Language = "ru",
): unknown[] {
  if (!Object.hasOwn(schemas, method)) throw Error(localized(language, "Недоступная операция", "Operation not available"));
  const result = schemas[method]!.safeParse(args);
  if (!result.success) throw Error(localized(language, "Проверьте параметры операции", "Check the operation parameters"));
  return result.data as unknown[];
}
