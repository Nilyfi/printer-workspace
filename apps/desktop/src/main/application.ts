import type {
  AppState,
  AppEvent,
  Page,
  PageCommand,
  PrintWorkspace,
  DeviceCatalog,
  PrintSettings,
  ScanSettings,
  ScanIntent,
  ScanPreview,
  ExportOptions,
  ExportResult,
  DocumentSession,
  PrintSubmission,
  PrintSide,
  ReloadProfile,
  PrinterSupplies,
} from "@printer/contracts";
import { defaultPrintSettings, defaultScanSettings, scanResolutions } from "@printer/contracts";
import {
  createSession,
  applyCommand,
  snapshot,
  composePrintLayout,
  expandSimplexCopies,
  planDuplex,
} from "@printer/document-core";
import { mkdir, readFile, stat, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PDFDocument, PDFName, PDFArray } from "pdf-lib";
import sharp from "sharp";
import { AssetStore } from "./assets";
import { RecoveryStore } from "./recovery";
import { DocumentPipeline } from "./pipeline";
import { visiblePdfSize } from "./pdf-geometry";
import { WorkerClient } from "./worker-client";
import { SuppliesReader } from "./supplies";
import { writeOutputSet, PartialExportError } from "./files";
export type FileDialogs = {
  chooseInputs: () => Promise<string[] | null>;
  chooseSave: (extension: string) => Promise<string | null>;
  chooseDirectory: () => Promise<string | null>;
  showInFolder: (file: string) => void;
  confirmOverwrite: (files: string[]) => Promise<boolean>;
  confirmNew: () => Promise<boolean>;
};
export class ApplicationHost {
  readonly assets: AssetStore;
  readonly pipeline: DocumentPipeline;
  private recovery: RecoveryStore;
  private lastExportedFile?: string;
  private supplies: SuppliesReader;
  private state: AppState = {
    scanSession: createSession(),
    printWorkspace: null,
    devices: { printers: [], scanners: [], warnings: [] },
    busy: false,
  };
  private listeners = new Set<(event: AppEvent) => void>();
  private eventQueue: Promise<void> = Promise.resolve();
  private scanIntent: ScanIntent = { kind: "append" };
  private scanTimer?: ReturnType<typeof setTimeout>;
  private cancelTimer?: ReturnType<typeof setTimeout>;
  private duplex = new Map<
    string,
    {
      workspace: PrintWorkspace;
      sides: PrintSide[];
      instruction: string;
      state: "awaiting" | "submitted";
    }
  >();
  private reloadProfile?: ReloadProfile;
  private discovering?:Promise<DeviceCatalog>;
  private paperMargins=new Map<string,Promise<{left:number;top:number;right:number;bottom:number}>>();
  private printSourceVersion = 0;
  private printPreviews = new Map<string, Promise<{url: string; pageCount: number; renderedPage?: number}>>();
  constructor(
    private root: string,
    private worker: Pick<WorkerClient, "call" | "onEvent"> &
      Partial<Pick<WorkerClient, "reset">>,
    private dialogs: FileDialogs,
    defaultReloadProfile?: ReloadProfile,
  ) {
    this.reloadProfile = defaultReloadProfile;
    this.supplies = new SuppliesReader(worker);
    this.assets = new AssetStore(path.join(root, "assets"));
    this.recovery = new RecoveryStore(root);
    this.pipeline = new DocumentPipeline(
      this.assets,
      this.worker,
      path.join(root, "cache"),
    );
    this.worker.onEvent((e) => {
      this.eventQueue = this.eventQueue
        .then(() => this.receive(e))
        .catch((err) => {
          const jobId = this.state.activeJobId;
          clearTimeout(this.scanTimer);
          clearTimeout(this.cancelTimer);
          this.state.busy = false;
          this.state.activeJobId = undefined;
          this.state.message = `Не удалось сохранить новую страницу: ${(err as Error).message}. Прежние страницы сохранены, новый скан оставлен для восстановления.`;
          this.state.recoverable = true;
          this.emit();
          for (const listener of this.listeners)
            listener({ type: "error", message: this.state.message });
          if (jobId)
            void this.worker.call("cancel", { jobId }, 10000).catch(() => {});
        });
    });
  }
  async init(): Promise<void> {
    await this.assets.init();
    await this.pipeline.init();
    await mkdir(path.join(this.root, "incoming"), { recursive: true });
    await mkdir(path.join(this.root, "previews"), { recursive: true });
    const previous = await this.recovery.load();
    if (previous) {
      this.state.scanSession = previous;
      this.state.recoverable = !!previous.pages.length;
      this.state.restoredSessionId = previous.pages.length ? previous.id : undefined;
    }
    await this.recoverIncoming();
    try {
      const profile = JSON.parse(
        await readFile(path.join(this.root, "reload-profile.json"), "utf8"),
      ) as ReloadProfile;
      if (profile.verified) this.reloadProfile = profile;
    } catch {}
  }
  private async recoverIncoming(): Promise<void> {
    const incoming = path.join(this.root, "incoming");
    const files = (await readdir(incoming)).filter((name) =>
      /^[\w-]+\.png$/i.test(name),
    );
    if (!files.length) return;
    try {
      const ordered = await Promise.all(
        files.map(async (name) => ({
          name,
          time: (await stat(path.join(incoming, name))).mtimeMs,
        })),
      );
      ordered.sort((a, b) => a.time - b.time || a.name.localeCompare(b.name));
      const known = new Set(
        [
          ...this.state.scanSession.pages,
          ...this.state.scanSession.history.flat(),
        ]
          .map((p) => p.captureId)
          .filter(Boolean),
      );
      let candidate = this.state.scanSession;
      let recovered = 0;
      for (const { name } of ordered) {
        if (known.has(name)) continue;
        const source = path.join(incoming, name),
          meta = await sharp(source).metadata();
        if (!meta.width || !meta.height)
          throw Error("Не удалось прочитать сохранённый скан");
        const page: Page = {
          id: randomUUID(),
          captureId: name,
          assetId: await this.assets.ingest(source),
          kind: "image",
          widthPx: meta.width,
          heightPx: meta.height,
          dpiX: meta.density ?? 300,
          dpiY: meta.density ?? 300,
          rotation: 0,
        };
        candidate = applyCommand(candidate, { type: "append", page });
        recovered++;
      }
      await this.recovery.save(candidate);
      this.state.scanSession = candidate;
      await Promise.all(
        ordered.map(({ name }) =>
          unlink(path.join(incoming, name)).catch(() => {}),
        ),
      );
      if (recovered) {
        this.state.message = `Восстановлено дополнительных страниц после сбоя: ${recovered}. Проверьте порядок листов.`;
        this.state.recoverable = true;
      }
    } catch (error) {
      this.state.message = `Дополнительные сканы сохранены временно, но восстановление не завершено: ${(error as Error).message}. Освободите место и перезапустите приложение.`;
      this.state.recoverable = true;
    }
  }
  getState(): AppState {
    return structuredClone(this.state);
  }
  subscribe(fn: (event: AppEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(): void {
    for (const fn of this.listeners)
      fn({ type: "state", state: this.getState() });
  }
  private async persist(): Promise<void> {
    await this.recovery.save(this.state.scanSession);
    this.emit();
  }
  async listDevices(): Promise<DeviceCatalog> {
    if (this.discovering) return this.discovering;
    this.state.discoveringDevices = true;
    delete this.state.deviceDiscoveryError;
    this.discovering = this.discoverDevices().catch((error: unknown) => {
      this.state.deviceDiscoveryError = error instanceof Error ? error.message : "Не удалось получить список устройств.";
      throw error;
    }).finally(() => {
      this.discovering = undefined;
      this.state.discoveringDevices = false;
      this.emit();
    });
    this.emit();
    return this.discovering;
  }
  async getPrinterSupplies(printerId: string, refresh = false): Promise<PrinterSupplies> {
    if (!this.state.devices.printers.some((printer) => printer.id === printerId))
      throw Error("Принтер не найден. Обновите список устройств.");
    return this.supplies.read(printerId, refresh);
  }
  private async discoverDevices():Promise<DeviceCatalog>{
    const devices = await this.worker.call<DeviceCatalog>("devices/list", {});
    this.state.devices = devices;
    if (
      this.state.printWorkspace &&
      !this.state.printWorkspace.settings?.printerId
    )
      this.state.printWorkspace.settings = this.initialPrintSettings();
    if (!this.state.scanSettings) {
      const scanner =
        devices.scanners.find((s) => /HP/i.test(s.name)) ?? devices.scanners[0];
      if (scanner) this.state.scanSettings = defaultScanSettings(scanner);
    }
    return structuredClone(devices);
  }
  private async ensureMargins(workspace:PrintWorkspace):Promise<void>{
    const settings=workspace.settings;if(!settings)return;
    const paper=this.state.devices.printers.find(p=>p.id===settings.printerId)?.capabilities.paperSizes.find(p=>p.id===settings.paperSizeId);
    if(!paper||paper.marginsMm)return;
    const key=settings.printerId+'|'+settings.paperSizeId;
    let pending=this.paperMargins.get(key);
    if(!pending){pending=this.worker.call('printer/margins',{printerId:settings.printerId,paperSizeId:settings.paperSizeId});this.paperMargins.set(key,pending);pending.catch(()=>this.paperMargins.delete(key));}
    paper.marginsMm=await pending;
  }
  async applyCommand(command: PageCommand): Promise<DocumentSession> {
    if (command.type === "append" || command.type === "replace")
      throw Error(
        "Для новой страницы используйте сканирование или открытие файла",
      );
    if (
      command.type === "crop" &&
      this.state.scanSession.pages.find((p) => p.id === command.pageId)
        ?.kind === "pdf"
    )
      throw Error(
        "Обрезка доступна для сканов и изображений. PDF можно поворачивать и печатать.",
      );
    if (
      this.state.busy &&
      this.scanIntent.kind === "replace" &&
      "pageId" in command &&
      command.pageId === this.scanIntent.pageId &&
      command.type === "delete"
    )
      throw Error("Дождитесь завершения пересканирования этой страницы");
    this.state.scanSession = applyCommand(this.state.scanSession, command);
    await this.persist();
    return structuredClone(this.state.scanSession);
  }
  private validateScan(settings: ScanSettings): void {
    if (this.state.busy) throw Error("Сканирование уже выполняется");
    const device = this.state.devices.scanners.find(
      (s) => s.id === settings.scannerId && s.driver === settings.driver,
    );
    if (!device) throw Error("Выберите доступный сканер");
    if (
      settings.source === "adf" &&
      settings.dpi > 300 &&
      /M182|M183|M185/i.test(device.name)
    )
      throw Error("Для подачи M183fw выберите не более 300 DPI");
    if (!device.sources.includes(settings.source) || !scanResolutions(device, settings.source).includes(settings.dpi))
      throw Error("Источник или DPI не поддерживается сканером");
  }
  async startScan(settings: ScanSettings, intent: ScanIntent): Promise<string> {
    this.validateScan(settings);
    if (
      intent.kind === "replace" &&
      !this.state.scanSession.pages.some((p) => p.id === intent.pageId)
    )
      throw Error("Страница для замены не найдена");
    const jobId = randomUUID();
    this.scanIntent = intent;
    this.state.busy = true;
    this.state.activeJobId = jobId;
    this.state.scanSettings = settings;
    this.state.message =
      intent.kind === "replace"
        ? "Пересканирование выбранной страницы…"
        : "Сканирование…";
    this.emit();
    try {
      await this.worker.call("scan/start", {
        jobId,
        settings,
        outputDirectory: path.join(this.root, "incoming"),
      });
    } catch (e) {
      this.state.busy = false;
      this.state.activeJobId = undefined;
      this.emit();
      throw e;
    }
    this.scanTimer = setTimeout(() => {
      void this.cancelJob(jobId).catch(() => this.worker.reset?.());
    }, 180000);
    return jobId;
  }
  async previewScan(settings: ScanSettings): Promise<ScanPreview> {
    this.validateScan(settings);
    if (settings.source !== "glass")
      throw Error("Предпросмотр области доступен со стекла");
    const jobId = randomUUID();
    this.state.busy = true;
    this.state.activeJobId = jobId;
    this.state.message = "Получение предварительного скана…";
    this.emit();
    try {
      const result = await this.worker.call<{
        filePath: string;
        widthPx: number;
        heightPx: number;
        widthMm: number;
        heightMm: number;
        regionMode: "hardware" | "software";
      }>("scan/preview", {
        jobId,
        settings,
        outputDirectory: path.join(this.root, "previews"),
      });
      const { filePath, ...rest } = result;
      return { ...rest, assetId: await this.assets.ingest(filePath) };
    } finally {
      this.state.busy = false;
      this.state.activeJobId = undefined;
      this.state.message = "Предпросмотр области готов";
      this.emit();
    }
  }
  async cancelJob(jobId: string): Promise<void> {
    if (jobId !== this.state.activeJobId) return;
    this.state.message = "Останавливаем сканирование…";
    this.emit();
    clearTimeout(this.cancelTimer);
    this.cancelTimer = setTimeout(() => {
      if (this.state.activeJobId === jobId) this.worker.reset?.();
    }, 15000);
    await this.worker.call("cancel", { jobId }, 10000);
  }
  private async receive(event: Record<string, unknown>): Promise<void> {
    if (event.event === "workerClosed") {
      clearTimeout(this.scanTimer);
      clearTimeout(this.cancelTimer);
      if (this.state.busy) {
        const jobId = this.state.activeJobId;
        this.state.busy = false;
        this.state.activeJobId = undefined;
        this.state.message =
          "Связь с устройством прервана. Полученные страницы сохранены; можно подключиться повторно.";
        this.emit();
        for (const listener of this.listeners)
          listener({ type: "error", message: this.state.message, jobId });
      }
      return;
    }
    if (event.jobId !== this.state.activeJobId) return;
    if (event.event === "progress") {
      this.state.message = String(event.message ?? "Сканирование…");
      this.emit();
      return;
    }
    if (event.event === "pageAcquired") {
      const sourcePath = String(event.filePath),
        incoming = path.resolve(this.root, "incoming");
      if (!path.resolve(sourcePath).startsWith(incoming + path.sep))
        throw Error("Некорректный путь результата сканирования");
      const page: Page = {
        id: randomUUID(),
        captureId: path.basename(sourcePath),
        assetId: await this.assets.ingest(sourcePath),
        kind: "image",
        widthPx: Number(event.widthPx),
        heightPx: Number(event.heightPx),
        dpiX: Number(event.dpiX),
        dpiY: Number(event.dpiY),
        rotation: 0,
      };
      const candidate = applyCommand(
        this.state.scanSession,
        this.scanIntent.kind === "replace"
          ? { type: "replace", pageId: this.scanIntent.pageId, page }
          : { type: "append", page },
      );
      await this.recovery.save(candidate);
      this.state.scanSession = candidate;
      this.scanIntent = { kind: "append" };
      await unlink(sourcePath).catch(() => {});
      this.emit();
      return;
    }
    if (
      ["jobCompleted", "jobFailed", "jobCancelled"].includes(
        String(event.event),
      )
    ) {
      clearTimeout(this.scanTimer);
      clearTimeout(this.cancelTimer);
      this.state.busy = false;
      this.state.activeJobId = undefined;
      this.state.message =
        event.event === "jobCompleted"
          ? "Страница добавлена"
          : event.event === "jobCancelled"
            ? "Сканирование отменено. Полученные страницы сохранены."
            : String(
                (event.error as { message?: string } | undefined)?.message ??
                  "Ошибка сканирования",
              );
      this.emit();
      if (event.event === "jobFailed")
        for (const listener of this.listeners)
          listener({ type: "error", message: this.state.message, jobId: String(event.jobId) });
    }
  }
  private async pagesFromFiles(files: string[]): Promise<Page[]> {
    const pages: Page[] = [];
    for (const file of files) {
      const ext = path.extname(file).toLowerCase();
      if (![".pdf", ".png", ".jpg", ".jpeg"].includes(ext))
        throw Error(
          "Выберите PDF, JPG или PNG. Документы Word/Excel сначала сохраните в PDF.",
        );
      if ((await stat(file)).size > 512 * 1024 * 1024)
        throw Error(
          "Файл слишком большой для первой версии приложения (предел 512 МБ)",
        );
      const id = await this.assets.ingest(file);
      if (ext === ".pdf") {
        let pdf: PDFDocument;
        try {
          pdf = await this.pipeline.loadSourcePdf(id);
        } catch {
          throw Error(
            "Не удалось открыть PDF. Проверьте файл и защиту паролем.",
          );
        }
        if (
          pdf.getPages().some((p) => {
            const a = p.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
            return a && a.size() > 0;
          })
        )
          throw Error(
            "PDF с формами, подписями или аннотациями пока не поддерживается. Сохраните обычную копию PDF.",
          );
        for (let i = 0; i < pdf.getPageCount(); i++) {
          const original = pdf.getPage(i),
            size = visiblePdfSize(original);
          pages.push({
            id: randomUUID(),
            assetId: id,
            kind: "pdf",
            sourcePageIndex: i,
            widthPx: size.width,
            heightPx: size.height,
            dpiX: 72,
            dpiY: 72,
            rotation: 0,
          });
        }
      } else {
        const meta = await sharp(this.assets.get(id)).metadata();
        if (!meta.width || !meta.height) throw Error("Изображение повреждено");
        const dpi = meta.density && meta.density >= 50 ? meta.density : 300;
        pages.push({
          id: randomUUID(),
          assetId: id,
          kind: "image",
          widthPx: meta.width,
          heightPx: meta.height,
          dpiX: dpi,
          dpiY: dpi,
          rotation: 0,
        });
      }
    }
    return pages;
  }
  async importFiles(): Promise<DocumentSession | null> {
    const files = await this.dialogs.chooseInputs();
    if (!files?.length) return null;
    const pages = await this.pagesFromFiles(files);
    let session = this.state.scanSession;
    for (const page of pages)
      session = applyCommand(session, { type: "append", page });
    this.state.scanSession = session;
    await this.persist();
    return structuredClone(session);
  }
  async openPrintFiles(): Promise<PrintWorkspace | null> {
    const files = await this.dialogs.chooseInputs();
    if (!files?.length) return null;
    const version = ++this.printSourceVersion;
    let pages: Page[];
    try { pages = await this.pagesFromFiles(files); }
    catch(error) { if(version !== this.printSourceVersion) return null; throw error; }
    if(version !== this.printSourceVersion) return null;
    const document = { id: randomUUID(), revision: 0, pages };
    this.state.printWorkspace = {
      id: randomUUID(),
      source: {
        kind: "file",
        assetIds: [...new Set(pages.map((p) => p.assetId))],
        displayName: files.map((f) => path.basename(f)).join(", "),
      },
      document,
      selectedPageId: pages[0]?.id,
      settings: this.initialPrintSettings(),
    };
    this.emit();
    return structuredClone(this.state.printWorkspace);
  }
  private initialPrintSettings(): PrintSettings {
    return defaultPrintSettings(
      this.state.devices.printers.find((p) => /HP/i.test(p.name)) ??
        this.state.devices.printers.find((p) => p.isDefault) ??
        this.state.devices.printers[0],
    );
  }
  async createPrintFromScan(): Promise<PrintWorkspace> {
    if (!this.state.scanSession.pages.length)
      throw Error("Сначала добавьте страницу");
    const document = snapshot(this.state.scanSession);
    this.printSourceVersion++;
    this.state.printWorkspace = {
      id: randomUUID(),
      source: {
        kind: "scan",
        sessionId: document.id,
        revision: document.revision,
      },
      document,
      selectedPageId: document.selectedPageId,
      settings: {
        ...(this.state.printWorkspace?.settings ?? this.initialPrintSettings()),
        pageSelection: { kind: "all" },
      },
    };
    this.emit();
    return structuredClone(this.state.printWorkspace);
  }
  async updatePrintSettings(settings: PrintSettings, workspaceId?: string): Promise<PrintWorkspace> {
    const workspace = this.requirePrint();
    if(workspaceId && workspaceId !== workspace.id) throw Error("Документ для печати уже изменился");
    workspace.settings = settings;
    this.emit();
    return structuredClone(workspace);
  }
  private requirePrint(): PrintWorkspace {
    if (!this.state.printWorkspace?.document.pages.length)
      throw Error(
        "Откройте файл для печати или передайте документ из сканирования",
      );
    return this.state.printWorkspace;
  }
  private layout(workspace: PrintWorkspace) {
    const settings = workspace.settings ?? this.initialPrintSettings(),
      printer = this.state.devices.printers.find(
        (p) => p.id === settings.printerId,
      );
    if (!printer) throw Error("Выберите доступный принтер");
    if (
      !Number.isSafeInteger(settings.copies) ||
      settings.copies < 1 ||
      settings.copies > printer.capabilities.maxCopies
    )
      throw Error("Проверьте количество копий");
    if (settings.color === "color" && !printer.capabilities.color)
      throw Error("Выбранный принтер не сообщает поддержку цветной печати");
    const paper = printer.capabilities.paperSizes.find(
      (p) => p.id === settings.paperSizeId,
    );
    if (!paper) throw Error("Выберите поддерживаемый размер бумаги");
    if (
      !printer.capabilities.paperTypes.some(
        (p) => p.id === settings.paperTypeId,
      )
    )
      throw Error("Выберите поддерживаемый тип бумаги");
    return composePrintLayout(workspace.document, settings, paper);
  }
  async getPagePreview(page: Page, original = false, detail = false) {
    this.assets.get(page.assetId);
    return this.pipeline.preview(page, original, detail);
  }
  async getPrintPreview(request?: {page: number; workspaceId: string; settings: PrintSettings}): Promise<{ url: string; pageCount: number; renderedPage?: number }> {
    const current = this.requirePrint();
    if(request && request.workspaceId !== current.id) throw Error("Документ для печати уже изменился");
    // Preview is a snapshot request; an older response cannot overwrite a newer
    // document's settings while a file picker/import is still in flight.
    const w = structuredClone(current);
    if(request) w.settings = request.settings;
    await this.ensureMargins(w);
    const layout = this.layout(w);
    const page = request ? Math.max(1, Math.min(request.page, layout.sides.length)) : undefined;
    const sides = page ? [layout.sides[page - 1]!] : layout.sides;
    const key = JSON.stringify({document: w.document, sides, pageCount: layout.sides.length, page});
    let pending = this.printPreviews.get(key);
    if(!pending) {
      pending = (async()=>{
        const result = await this.pipeline.cachePdf(await this.pipeline.composePrintPdf(w.document, sides));
        return {url: `app-asset://asset/${result.assetId}`, pageCount: layout.sides.length, renderedPage: page};
      })();
      this.printPreviews.set(key,pending);
      pending.catch(()=>this.printPreviews.delete(key));
      while(this.printPreviews.size>24) this.printPreviews.delete(this.printPreviews.keys().next().value!);
    }
    return pending;
  }
  async saveDocument(options: ExportOptions): Promise<ExportResult> {
    const current = snapshot(this.state.scanSession),
      ids = options.pages === "all" ? null : new Set(options.pages);
    const pages = current.pages.filter((p) => !ids || ids.has(p.id));
    if (ids && ids.size !== pages.length)
      throw Error("Список страниц изменился. Выберите страницы для сохранения ещё раз.");
    if (!pages.length) throw Error("Выберите страницы для сохранения");
    const document = { ...current, pages };
    const single =
      (options.format === "pdf" && !options.separatePdfPages) ||
      pages.length === 1;
    let entries: { path: string; prepare: () => Promise<Uint8Array> }[] = [];
    if (single) {
      const target = await this.dialogs.chooseSave(options.format);
      if (!target) return { status: "cancelled", files: [] };
      const targetPath =
        path.extname(target).toLowerCase() === `.${options.format}`
          ? target
          : `${target}.${options.format}`;
      entries = [
        {
          path: targetPath,
          prepare: () =>
            options.format === "pdf"
              ? this.pipeline.buildPdf(document, options.compression)
              : this.pipeline.exportImage(pages[0]!, options.compression),
        },
      ];
    } else {
      const dir = await this.dialogs.chooseDirectory();
      if (!dir) return { status: "cancelled", files: [] };
      entries = pages.map((page, i) => ({
        path: path.join(
          dir,
          `Скан-${String(i + 1).padStart(3, "0")}.${options.format}`,
        ),
        prepare: () =>
          options.format === "pdf"
            ? this.pipeline.buildPdf(
                { ...document, pages: [page] },
                options.compression,
              )
            : this.pipeline.exportImage(page, options.compression),
      }));
    }
    const collisions: string[] = [];
    for (const entry of entries) {
      try {
        await stat(entry.path);
        collisions.push(entry.path);
      } catch {}
    }
    const overwrite = collisions.length
      ? await this.dialogs.confirmOverwrite(collisions)
      : false;
    if (collisions.length && !overwrite)
      return { status: "cancelled", files: [] };
    try {
      const files = await writeOutputSet(entries, overwrite);
      if (
        this.state.scanSession.id === current.id &&
        this.state.scanSession.revision === current.revision &&
        pages.length === current.pages.length
      )
        this.state.scanSession.exportedRevision = current.revision;
      this.state.message = `Сохранено файлов: ${files.length}`;
      await this.persist();
      this.lastExportedFile = files[0];
      return { status: "saved", files };
    } catch (e) {
      if (e instanceof PartialExportError)
        return { status: "partial", files: e.files, error: e.message };
      throw e;
    }
  }
  async revealLastExport(): Promise<void> {
    const file = this.lastExportedFile;
    if (!file || !(await stat(file).catch(() => undefined))?.isFile())
      throw Error("Сохранённый файл перемещён или недоступен.");
    this.dialogs.showInFolder(file);
  }
  async newDocument(): Promise<DocumentSession> {
    if (this.state.busy) throw Error("Сначала завершите текущее сканирование");
    if (
      this.state.scanSession.pages.length &&
      !(await this.dialogs.confirmNew())
    )
      return structuredClone(this.state.scanSession);
    this.state.scanSession = createSession();
    this.state.restoredSessionId = undefined;
    await this.persist();
    return structuredClone(this.state.scanSession);
  }
  async submitPrint(): Promise<PrintSubmission> {
    const workspace = structuredClone(this.requirePrint());await this.ensureMargins(workspace);
    const
      settings = workspace.settings ?? this.initialPrintSettings(),
      layout = this.layout(workspace);
    if (settings.sides === "manual-duplex") {
      if (
        !this.reloadProfile?.verified ||
        this.reloadProfile.id !== settings.printerId
      )
        throw Error(
          "Ручной дуплекс требует проверки направления загрузки бумаги на этом принтере. Односторонняя печать доступна.",
        );
      const plan = planDuplex(layout, settings, this.reloadProfile),
        result = await this.sendPass(workspace, plan.frontPass);
      const id = randomUUID();
      this.duplex.set(id, {
        workspace,
        sides: plan.backPass,
        instruction: plan.instruction,
        state: "awaiting",
      });
      return {
        ...result,
        id,
        status: "awaiting-reload",
        instruction: plan.instruction,
      };
    }
    return this.sendPass(workspace, expandSimplexCopies(layout, settings));
  }
  private async sendPass(
    workspace: PrintWorkspace,
    sides: PrintSide[],
  ): Promise<PrintSubmission> {
    const settings = workspace.settings ?? this.initialPrintSettings();
    const pdf = await this.pipeline.cachePdf(
      await this.pipeline.composePrintPdf(workspace.document, sides),
    );
    const result = await this.worker.call<{ jobIds?: number[] }>(
      "print/submit",
      {
        pdfPath: pdf.filePath,
        printerId: settings.printerId,
        color: settings.color,
        orientation: settings.orientation,
        paperSizeId: settings.paperSizeId,
        paperTypeId: settings.paperTypeId,
        jobName: "Принтер — документ",
      },
    );
    return {
      id: randomUUID(),
      status: "submitted",
      jobIds: result.jobIds ?? [],
    };
  }
  async continueDuplex(id: string): Promise<PrintSubmission> {
    const job = this.duplex.get(id);
    if (!job || job.state !== "awaiting")
      throw Error("Второй проход уже отправлен или задание недоступно");
    job.state = "submitted";
    try {
      return await this.sendPass(job.workspace, job.sides);
    } catch (e) {
      this.state.message =
        "Второй проход не подтверждён. Не повторяйте его автоматически.";
      this.emit();
      throw e;
    }
  }
  async abandonDuplex(id: string): Promise<void> {
    this.duplex.delete(id);
  }
}
