import { localized, type Language } from "../shared/language";
import type {
  Page,
  DocumentSnapshot,
  Compression,
  PrintSide,
  PreviewAsset,
} from "@printer/contracts";
import type { AssetStore } from "./assets";
import type { WorkerClient } from "./worker-client";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import {
  PDFDocument,
  ParseSpeeds,
  degrees,
  type PDFPage,
  type PDFImage,
  type PDFEmbeddedPage,
} from "pdf-lib";
import { compressionPolicy, physicalSize } from "@printer/document-core";
import { visiblePdfBox } from "./pdf-geometry";
type ImageResult = {
  filePath: string;
  widthPx: number;
  heightPx: number;
  dpiX: number;
  dpiY: number;
};
export class DocumentPipeline {
  private rendered = new Map<string, Promise<ImageResult>>();
  private previewIds = new Map<string, string>();
  private sourcePdfs = new Map<string, Promise<PDFDocument>>();
  constructor(
    private assets: AssetStore,
    private worker: Pick<WorkerClient, "call">,
    private cache: string,
    private getLanguage: () => Language = () => "ru",
  ) {}
  private t(russian: string, english: string): string {
    return localized(this.getLanguage(), russian, english);
  }
  async init(): Promise<void> {
    await mkdir(this.cache, { recursive: true });
  }
  /** Immutable asset IDs let import, preview and printing share a bounded parse cache. */
  async loadSourcePdf(assetId: string): Promise<PDFDocument> {
    let pending = this.sourcePdfs.get(assetId);
    if (!pending) {
      pending = readFile(this.assets.get(assetId)).then((bytes) =>
        PDFDocument.load(bytes, {
          parseSpeed: ParseSpeeds.Fast,
          updateMetadata: false,
        }),
      );
      this.sourcePdfs.set(assetId, pending);
      pending.catch(() => this.sourcePdfs.delete(assetId));
      while (this.sourcePdfs.size > 4)
        this.sourcePdfs.delete(this.sourcePdfs.keys().next().value!);
    } else {
      this.sourcePdfs.delete(assetId);
      this.sourcePdfs.set(assetId, pending);
    }
    return pending;
  }
  async renderPage(
    page: Page,
    maxDimension?: number,
    original = false,
  ): Promise<ImageResult> {
    const effective = original
      ? {
          ...page,
          crop: undefined,
          perspective: undefined,
          rotation: 0 as const,
        }
      : page;
    const key = createHash("sha256")
      .update(JSON.stringify({ page: effective, maxDimension }))
      .digest("hex");
    let result = this.rendered.get(key);
    if (result) {
      const cached = await result;
      try {
        // Decode cached pixels: a surviving promise does not guarantee the file
        // still exists or is readable after recovery or cache cleanup.
        await sharp(cached.filePath).stats();
        return cached;
      } catch {
        if (this.rendered.get(key) === result) this.rendered.delete(key);
        return this.renderPage(page, maxDimension, original);
      }
    }
    if (!result) {
      result = (async () => {
        // Native writes are exclusive. A new run must never collide with a
        // previous run's derived files, including incomplete recovery output.
        const outputId = `${key}-${randomUUID()}`;
        const outputPath = path.join(this.cache, `${outputId}.png`);
        if (page.kind === "pdf") {
          const pdfResult = await this.worker.call<ImageResult>("pdf/render", {
            sourcePath: this.assets.get(page.assetId),
            outputPath,
            pageIndex: page.sourcePageIndex ?? 0,
            maxDimension: maxDimension ?? 2400,
          });
          if (!effective.rotation) return pdfResult;
          return this.worker.call<ImageResult>("image/render", {
            sourcePath: pdfResult.filePath,
            outputPath: path.join(this.cache, `${outputId}-rotated.png`),
            rotation: effective.rotation,
            format: "png",
          });
        }
        return this.worker.call<ImageResult>("image/render", {
          sourcePath: this.assets.get(page.assetId),
          outputPath,
          crop: effective.crop,
          perspective: effective.perspective,
          rotation: effective.rotation,
          format: "png",
          maxDimension,
        });
      })();
      this.rendered.set(key, result);
      result.catch(() => this.rendered.delete(key));
    }
    return result;
  }
  async preview(page: Page, original = false, detail = false): Promise<PreviewAsset> {
    const result = await this.renderPage(page, detail ? 3000 : 1200, original);
    let id = this.previewIds.get(result.filePath);
    if (!id) {
      id = await this.assets.ingest(result.filePath);
      this.previewIds.set(result.filePath, id);
    }
    return {
      url: `app-asset://asset/${id}`,
      widthPx: result.widthPx,
      heightPx: result.heightPx,
    };
  }
  async exportImage(page: Page, level: Compression): Promise<Buffer> {
    const result = await this.renderPage(
      page,
      page.kind === "pdf"
        ? Math.round((Math.max(page.widthPx, page.heightPx) * 300) / 72)
        : undefined,
    );
    const policy = compressionPolicy(level, "jpg");
    return sharp(result.filePath)
      .withMetadata({
        density: page.kind === "pdf" ? 300 : Math.round(page.dpiX),
      })
      .jpeg({
        quality: policy.lossless ? 100 : policy.jpegQuality,
        chromaSubsampling: "4:4:4",
      })
      .toBuffer();
  }
  async buildPdf(
    document: DocumentSnapshot,
    level: Compression,
  ): Promise<Uint8Array> {
    const pdf = await PDFDocument.create();
    const copied = new Map<string, PDFPage>();
    for (const assetId of new Set(
      document.pages.filter((p) => p.kind === "pdf").map((p) => p.assetId),
    )) {
      const sources = document.pages.filter(
        (p) => p.kind === "pdf" && p.assetId === assetId,
      );
      const copies = await pdf.copyPages(
        await this.loadSourcePdf(assetId),
        sources.map((p) => p.sourcePageIndex ?? 0),
      );
      sources.forEach((source, i) => copied.set(source.id, copies[i]!));
    }
    for (const source of document.pages) {
      if (source.kind === "pdf") {
        const copy = copied.get(source.id)!;
        copy!.setRotation(
          degrees((copy!.getRotation().angle + source.rotation) % 360),
        );
        pdf.addPage(copy!);
      } else {
        const size = physicalSize(source),
          target = pdf.addPage([size.widthPt, size.heightPt]);
        const image = await this.embedImage(pdf, source, level);
        target.drawImage(image, {
          x: 0,
          y: 0,
          width: size.widthPt,
          height: size.heightPt,
        });
      }
    }
    if (!pdf.getPageCount()) throw Error(this.t("В документе нет страниц", "The document has no pages"));
    return pdf.save({ objectsPerTick: 1500 });
  }
  private async embedImage(
    pdf: PDFDocument,
    page: Page,
    level: Compression,
  ): Promise<PDFImage> {
    const result = await this.renderPage(page);
    const policy = compressionPolicy(level, "pdf");
    if (policy.lossless) {
      const image = await pdf.embedPng(await readFile(result.filePath));
      // Release decoded pixels before the next scan instead of retaining them until save().
      await image.embed();
      return image;
    }
    return pdf.embedJpg(
      await sharp(result.filePath)
        .jpeg({ quality: policy.jpegQuality, chromaSubsampling: "4:4:4" })
        .toBuffer(),
    );
  }
  async composePrintPdf(
    document: DocumentSnapshot,
    sides: PrintSide[],
  ): Promise<Uint8Array> {
    if (!sides.length) throw Error(this.t("Не выбраны страницы для печати", "No pages were selected for printing"));
    const pdf = await PDFDocument.create();
    const pages = new Map(document.pages.map((p) => [p.id, p]));
    const embedded = new Map<
      string,
      { value: PDFImage | PDFEmbeddedPage; pdfRotation: number }
    >();
    const blankPages = new Set<string>();
    // One copier per source document preserves shared fonts and image resources.
    // Calling embedPage independently duplicates the complete resource graph.
    const usedIds = new Set(
      sides
        .flatMap((side) => side.cells.map((cell) => cell.pageId))
        .filter(Boolean),
    );
    const sources = document.pages.filter(
      (p) => p.kind === "pdf" && usedIds.has(p.id),
    );
    for (const assetId of new Set(sources.map((p) => p.assetId))) {
      let group = sources.filter((p) => p.assetId === assetId);
      const input = await this.loadSourcePdf(assetId);
      // A valid blank PDF page may omit Contents entirely.
      group = group.filter((p) => {
        if (input.getPage(p.sourcePageIndex ?? 0).node.Contents()) return true;
        blankPages.add(p.id);
        return false;
      });
      const inputPages = group.map((p) =>
        input.getPage(p.sourcePageIndex ?? 0),
      );
      const values = await pdf.embedPages(
        inputPages,
        inputPages.map(visiblePdfBox),
      );
      group.forEach((source, index) =>
        embedded.set(source.id, {
          value: values[index]!,
          pdfRotation: inputPages[index]!.getRotation().angle,
        }),
      );
    }
    for (const side of sides) {
      const target = pdf.addPage([side.widthPt, side.heightPt]);
      for (const cell of side.cells) {
        if (!cell.pageId) continue;
        const source = pages.get(cell.pageId);
        if (!source) throw Error(this.t("Страница для печати не найдена", "The page to print was not found"));
        if (blankPages.has(source.id)) continue;
        let item = embedded.get(source.id);
        if (!item) {
          if (source.kind === "image")
            item = {
              value: await this.embedImage(pdf, source, "none"),
              pdfRotation: 0,
            };
          else throw Error(this.t("Страница PDF не подготовлена", "The PDF page is not ready"));
          embedded.set(source.id, item);
        }
        const y = side.heightPt - cell.yPt - cell.heightPt;
        this.draw(
          target,
          item.value,
          cell.xPt,
          y,
          cell.widthPt,
          cell.heightPt,
          // Images are already rotated by renderPage. Embedded PDFs need
          // their intrinsic /Rotate plus the cell's editor and print turns.
          source.kind === "pdf" ? (item.pdfRotation + cell.rotation) % 360 : 0,
        );
      }
      if (side.rotation) target.setRotation(degrees(side.rotation));
    }
    return pdf.save({ objectsPerTick: 1500 });
  }
  private draw(
    target: PDFPage,
    value: PDFImage | PDFEmbeddedPage,
    x: number,
    y: number,
    width: number,
    height: number,
    angle: number,
  ): void {
    // PDF /Rotate and editor rotations are clockwise; drawPage's transform is
    // counterclockwise. Translate using the drawing angle as well.
    angle = (360 - angle) % 360;
    const rotated = angle === 90 || angle === 270;
    const options = {
      x: x + (angle === 90 || angle === 180 ? width : 0),
      y: y + (angle === 180 || angle === 270 ? height : 0),
      width: rotated ? height : width,
      height: rotated ? width : height,
      rotate: degrees(angle),
    };
    if ("ref" in value && "scaleToFit" in value)
      target.drawImage(value as PDFImage, options);
    else target.drawPage(value as PDFEmbeddedPage, options);
  }
  async cachePdf(
    bytes: Uint8Array,
  ): Promise<{ assetId: string; filePath: string }> {
    const filePath = path.join(this.cache, `${randomUUID()}.pdf`);
    await writeFile(filePath, bytes, { flag: "wx" });
    return { assetId: await this.assets.ingest(filePath), filePath };
  }
}
