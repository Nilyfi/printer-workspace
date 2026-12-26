import { it, expect, vi } from "vitest";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument, StandardFonts, type PDFImage } from "pdf-lib";
import sharp from "sharp";
import { DocumentPipeline } from "../src/main/pipeline";
import { AssetStore } from "../src/main/assets";
import type { Page, PrintSide } from "@printer/contracts";

it("embeds lossless scans before decoding the next page", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "printer-scan-perf-"));
  try {
    const filePath = path.join(dir, "scan.png");
    await sharp({
      create: { width: 8, height: 6, channels: 4, background: "#12345680" },
    })
      .png()
      .toFile(filePath);
    const pipeline = new DocumentPipeline(
      new AssetStore(dir),
      {
        call: async () => {
          throw Error("unused");
        },
      },
      dir,
    );
    const size = { widthPx: 8, heightPx: 6, dpiX: 72, dpiY: 72 };
    const pages: Page[] = ["a", "b"].map((id) => ({
      ...size,
      id,
      assetId: id,
      kind: "image",
      rotation: 0,
    }));
    let previous: PDFImage | undefined;
    const embedPng = PDFDocument.prototype.embedPng;
    vi.spyOn(PDFDocument.prototype, "embedPng").mockImplementation(
      async function (this: PDFDocument, bytes) {
        previous = await embedPng.call(this, bytes);
        return previous;
      },
    );
    vi.spyOn(pipeline, "renderPage").mockImplementation(async (page) => {
      if (page.id === "b") {
        expect(previous?.doc.context.lookup(previous.ref)).toBeDefined();
      }
      return { filePath, ...size };
    });
    const bytes = await pipeline.buildPdf(
      { id: "doc", revision: 0, pages },
      "none",
    );
    const result = await PDFDocument.load(bytes);
    expect(result.getPageCount()).toBe(2);
  } finally {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  }
});

it("reuses one parsed PDF between import and layouts, and shares resources for multiple source pages", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "printer-pdf-perf-"));
  try {
    const original = await PDFDocument.create();
    const font = await original.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 4; i++)
      original.addPage([200, 300]).drawText(`Page ${i + 1}`, { font });
    const file = path.join(dir, "input.pdf");
    await writeFile(file, await original.save());
    const assets = new AssetStore(path.join(dir, "assets"));
    await assets.init();
    const id = await assets.ingest(file);
    const pipeline = new DocumentPipeline(
      assets,
      {
        call: async () => {
          throw Error("unused");
        },
      },
      path.join(dir, "cache"),
    );
    await pipeline.init();
    const spy = vi.spyOn(PDFDocument, "load");
    const pages: Page[] = Array.from({ length: 4 }, (_, i) => ({
      id: String(i),
      assetId: id,
      kind: "pdf",
      sourcePageIndex: i,
      widthPx: 200,
      heightPx: 300,
      dpiX: 72,
      dpiY: 72,
      rotation: 0,
    }));
    const sides: PrintSide[] = pages.map((p) => ({
      widthPt: 200,
      heightPt: 300,
      rotation: 0,
      cells: [
        {
          pageId: p.id,
          xPt: 0,
          yPt: 0,
          widthPt: 200,
          heightPt: 300,
          rotation: 0,
        },
      ],
    }));
    await pipeline.loadSourcePdf(id);
    const bytes = await pipeline.composePrintPdf(
      { id: "doc", revision: 0, pages },
      sides,
    );
    await pipeline.composePrintPdf(
      { id: "doc", revision: 0, pages },
      sides.slice(0, 1),
    );
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    const result = await PDFDocument.load(bytes);
    expect(result.getPageCount()).toBe(4);
    // All source pages share their original font object after batch embedding.
    const fonts = result.context
      .enumerateIndirectObjects()
      .filter(([, v]) => v.toString().includes("/BaseFont /Helvetica"));
    expect(fonts).toHaveLength(1);
  } finally {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  }
});
