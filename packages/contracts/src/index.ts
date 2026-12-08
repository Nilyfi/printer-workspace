export type PageId = string;
export type AssetId = string;
export type JobId = string;
export type Rotation = 0 | 90 | 180 | 270;
export type CropRect = { x: number; y: number; width: number; height: number };
export type SourcePoint = { x: number; y: number };
/** Clockwise source-pixel corners: top-left, top-right, bottom-right, bottom-left. */
export type PerspectiveQuad = [
  SourcePoint,
  SourcePoint,
  SourcePoint,
  SourcePoint,
];
export type Compression = "none" | "low" | "medium" | "high";
export type Page = {
  id: PageId;
  assetId: AssetId;
  kind: "image" | "pdf";
  widthPx: number;
  heightPx: number;
  dpiX: number;
  dpiY: number;
  sourcePageIndex?: number;
  captureId?: string;
  crop?: CropRect;
  perspective?: PerspectiveQuad;
  rotation: Rotation;
};
export type DocumentSession = {
  id: string;
  revision: number;
  exportedRevision?: number;
  pages: Page[];
  selectedPageId?: PageId;
  history: Page[][];
};
export type DocumentSnapshot = {
  id: string;
  revision: number;
  pages: Page[];
  selectedPageId?: string;
};
export type PageCommand =
  | { type: "append"; page: Page }
  | { type: "replace"; pageId: PageId; page: Page }
  | { type: "rotate"; pageId: PageId; degrees: 90 }
  | { type: "crop"; pageId: PageId; rect?: CropRect }
  | { type: "perspective"; pageId: PageId; quad?: PerspectiveQuad }
  | { type: "delete"; pageId: PageId }
  | { type: "move"; pageId: PageId; toIndex: number }
  | { type: "select"; pageId: PageId }
  | { type: "undo" };
export type ScanSettings = {
  scannerId: string;
  driver: "wia" | "twain" | "escl";
  source: "glass" | "adf";
  dpi: number;
  color: "color" | "gray" | "bw";
  pageSize: string;
  regionMm?: CropRect;
};
export type ScanIntent =
  { kind: "append" } | { kind: "replace"; pageId: string };
export type ExportOptions = {
  format: "pdf" | "jpg";
  compression: Compression;
  pages: "all" | PageId[];
  separatePdfPages: boolean;
};
export type ExportResult = {
  status: "saved" | "cancelled" | "partial";
  files: string[];
  error?: string;
};
export type PrintPageSelection =
  | { kind: "all" }
  | { kind: "current"; pageId: PageId }
  | { kind: "ranges"; value: string };
export type PrintSettings = {
  printerId: string;
  color: "color" | "mono";
  sides: "simplex" | "manual-duplex";
  binding: "long" | "short";
  orientation: "portrait" | "landscape";
  pageSelection: PrintPageSelection;
  copies: number;
  collate: boolean;
  scale: "actual" | "fit";
  pagesPerSide: 1 | 2 | 4 | 6 | 9 | 16;
  paperSizeId: string;
  paperTypeId: string;
};
export type PaperSize = {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
  marginsMm?: { left: number; top: number; right: number; bottom: number };
};
export type PrinterInfo = {
  id: string;
  name: string;
  isDefault: boolean;
  capabilities: {
    color: boolean;
    maxCopies: number;
    paperSizes: PaperSize[];
    paperTypes: { id: string; name: string }[];
  };
};
export type ScannerInfo = {
  id: string;
  name: string;
  driver: ScanSettings["driver"];
  sources: ("glass" | "adf")[];
  dpi: number[];
  feederDpi?: number[] | null;
  regionMode: "hardware" | "software" | "unsupported";
  scanAreas?: { id: string; name: string; widthMm: number; heightMm: number }[];
  feederScanAreas?: {
    id: string;
    name: string;
    widthMm: number;
    heightMm: number;
  }[];
  verified?: boolean;
};
export type DeviceCatalog = {
  printers: PrinterInfo[];
  scanners: ScannerInfo[];
  warnings: string[];
};
export type CartridgeColor = "black" | "cyan" | "magenta" | "yellow";
export type PrinterSupplies = {
  printerId: string;
  status: "ok" | "unavailable" | "unsupported";
  cartridges: { color: CartridgeColor; levelPercent: number | null; name?: string }[];
  checkedAt: string;
  message?: string;
};
export type PrintSource =
  | { kind: "file"; assetIds: string[]; displayName: string }
  | { kind: "scan"; sessionId: string; revision: number };
export type PrintWorkspace = {
  id: string;
  source: PrintSource;
  document: DocumentSnapshot;
  selectedPageId?: string;
  settings?: PrintSettings;
};
export type PrintCell = {
  pageId: string | null;
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
  rotation: Rotation;
};
export type PrintSide = {
  widthPt: number;
  heightPt: number;
  cells: PrintCell[];
  rotation: Rotation;
};
export type PrintLayout = { sides: PrintSide[]; selectedPageIds: string[] };
export type ReloadProfile = {
  id: string;
  verified: boolean;
  reverseBacks: boolean;
  backRotation: Rotation;
  instruction: string;
  instructionEn?: string;
};
export type PhysicalSheet = { front: PrintSide; back?: PrintSide };
export type DuplexPlan = {
  sheets: PhysicalSheet[];
  frontPass: PrintSide[];
  backPass: PrintSide[];
  instruction: string;
};
export type ScanPreview = {
  assetId: string;
  widthPx: number;
  heightPx: number;
  widthMm: number;
  heightMm: number;
  regionMode: "hardware" | "software";
};
export type PreviewAsset = { url: string; widthPx: number; heightPx: number };
export type PrintSubmission = {
  id: string;
  status: "submitted" | "awaiting-reload";
  jobIds: number[];
  instruction?: string;
  instructionTranslations?: { ru: string; en: string };
};
export type AppState = {
  scanSession: DocumentSession;
  printWorkspace: PrintWorkspace | null;
  devices: DeviceCatalog;
  discoveringDevices?: boolean;
  deviceDiscoveryError?: string;
  busy: boolean;
  activeJobId?: string;
  message?: string;
  scanSettings?: ScanSettings;
  recoverable?: boolean;
  /** Successfully restored document; separate from recoverable error state. */
  restoredSessionId?: string;
};
export type AppEvent =
  | { type: "state"; state: AppState }
  | { type: "progress"; jobId: string; message: string }
  | { type: "error"; message: string; jobId?: string };
export interface PrinterBridge {
  getState(): Promise<AppState>;
  listDevices(): Promise<DeviceCatalog>;
  getPrinterSupplies(printerId: string, refresh?: boolean): Promise<PrinterSupplies>;
  applyCommand(command: PageCommand): Promise<DocumentSession>;
  startScan(settings: ScanSettings, intent: ScanIntent): Promise<JobId>;
  previewScan(settings: ScanSettings): Promise<ScanPreview>;
  cancelJob(id: JobId): Promise<void>;
  importFiles(): Promise<DocumentSession | null>;
  saveDocument(options: ExportOptions): Promise<ExportResult>;
  revealLastExport(): Promise<void>;
  newDocument(): Promise<DocumentSession>;
  createPrintFromScan(): Promise<PrintWorkspace>;
  openPrintFiles(): Promise<PrintWorkspace | null>;
  updatePrintSettings(
    settings: PrintSettings,
    workspaceId?: string,
  ): Promise<PrintWorkspace>;
  getPagePreview(page: Page, original?: boolean, detail?: boolean): Promise<PreviewAsset>;
  getPrintPreview(request?: {
    page: number;
    workspaceId: string;
    settings: PrintSettings;
  }): Promise<{ url: string; pageCount: number; renderedPage?: number }>;
  submitPrint(): Promise<PrintSubmission>;
  continueDuplex(jobId: string): Promise<PrintSubmission>;
  abandonDuplex(jobId: string): Promise<void>;
  subscribe(listener: (event: AppEvent) => void): () => void;
}
export const DEFAULT_EXPORT: ExportOptions = {
  format: "pdf",
  compression: "medium",
  pages: "all",
  separatePdfPages: false,
};
export function scanAreasFor(scanner: ScannerInfo | undefined, source: ScanSettings["source"]) {
  const areas = source === "adf" ? scanner?.feederScanAreas : scanner?.scanAreas;
  return areas?.length ? areas : [{ id: "A4", name: "A4", widthMm: 210, heightMm: 297 }];
}

export function scanResolutions(scanner: ScannerInfo | undefined, source: ScanSettings["source"]) {
  if (!scanner) return [];
  const values = source === "adf" && scanner.feederDpi?.length ? scanner.feederDpi : scanner.dpi;
  const maxDpi = source === "adf" && /M182|M183|M185/i.test(scanner.name) ? 300 : 1200;
  return values.filter(dpi => dpi >= 50 && dpi <= maxDpi);
}

export function defaultScanSettings(
  scanner?: ScannerInfo,
  source: ScanSettings["source"] = scanner?.sources.includes("glass") ? "glass" : scanner?.sources[0] ?? "glass",
  preferredDpi = 300,
): ScanSettings {
  const resolutions = scanResolutions(scanner, source);
  const areas = scanAreasFor(scanner, source);
  return {
    scannerId: scanner?.id ?? "",
    driver: scanner?.driver ?? "wia",
    source,
    dpi: resolutions.includes(preferredDpi) ? preferredDpi : resolutions.includes(300) ? 300 : resolutions[0] ?? 300,
    color: "gray",
    pageSize: (areas.find(area => area.id === "full") ?? areas[0]!).id,
  };
}

export function defaultPrintSettings(printer?: PrinterInfo): PrintSettings {
  return {
    printerId: printer?.id ?? "",
    color: "mono",
    sides: "simplex",
    binding: "long",
    orientation: "portrait",
    pageSelection: { kind: "all" },
    copies: 1,
    collate: true,
    scale: "fit",
    pagesPerSide: 1,
    paperSizeId:
      printer?.capabilities.paperSizes.find(
        (p) =>
          /\bA4\b/i.test(p.name) ||
          (Math.abs(p.widthMm - 210) < 0.6 && Math.abs(p.heightMm - 297) < 0.6),
      )?.id ??
      printer?.capabilities.paperSizes[0]?.id ??
      "A4",
    paperTypeId:
      printer?.capabilities.paperTypes.find((p) => /обычн|plain/i.test(p.name))
        ?.id ??
      printer?.capabilities.paperTypes[0]?.id ??
      "plain",
  };
}
