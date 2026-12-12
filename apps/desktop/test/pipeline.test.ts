import { it, expect } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import sharp from "sharp";
import { PDFDocument, degrees, rgb } from "pdf-lib";
import {
  defaultPrintSettings,
  type DocumentSnapshot,
  type Page,
  type PrintSide,
} from "@printer/contracts";
import { AssetStore } from "../src/main/assets";
import { WorkerClient } from "../src/main/worker-client";
import { DocumentPipeline } from "../src/main/pipeline";
import { visiblePdfBox, visiblePdfSize } from "../src/main/pdf-geometry";
import {
  composePrintLayout,
  physicalSize,
  perspectiveSize,
} from "@printer/document-core";

async function pdfFixture() {
  const dir = await mkdtemp(path.join(tmpdir(), "printer-pdf-"));
  const worker = new WorkerClient(
    path.resolve("native/Printer.Worker/publish/Printer.Worker.exe"),
  );
  const assets = new AssetStore(path.join(dir, "assets"));
  await assets.init();
  const pipeline = new DocumentPipeline(
    assets,
    worker,
    path.join(dir, "cache"),
  );
  await pipeline.init();
  return {
    dir,
    worker,
    assets,
    pipeline,
    async dispose() {
      worker.dispose();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

function cornerPage(pdf: PDFDocument) {
  const page = pdf.addPage([200, 120]);
  for (const [x, y, color] of [
    [0, 100, rgb(1, 0, 0)],
    [180, 100, rgb(0, 1, 0)],
    [0, 0, rgb(0, 0, 1)],
    [180, 0, rgb(1, 1, 0)],
  ] as const)
    page.drawRectangle({ x, y, width: 20, height: 20, color });
  return page;
}

async function renderedCorners(
  fixture: Awaited<ReturnType<typeof pdfFixture>>,
  bytes: Uint8Array,
  name: string,
  pageIndex = 0,
) {
  const sourcePath = path.join(fixture.dir, `${name}.pdf`);
  const outputPath = path.join(fixture.dir, `${name}.png`);
  await writeFile(sourcePath, bytes);
  const rendered = await fixture.worker.call<{
    widthPx: number;
    heightPx: number;
  }>("pdf/render", { sourcePath, outputPath, pageIndex, maxDimension: 200 });
  const corners: number[][] = [];
  for (const [x, y] of [
    [5, 5],
    [rendered.widthPx - 6, 5],
    [5, rendered.heightPx - 6],
    [rendered.widthPx - 6, rendered.heightPx - 6],
  ]) {
    const pixel = await sharp(outputPath)
      .extract({ left: x!, top: y!, width: 1, height: 1 })
      .removeAlpha()
      .raw()
      .toBuffer();
    corners.push([...pixel]);
  }
  return { width: rendered.widthPx, height: rendered.heightPx, corners };
}

function singleCell(
  pageId: string,
  widthPt: number,
  heightPt: number,
): PrintSide[] {
  return [
    {
      widthPt,
      heightPt,
      rotation: 0,
      cells: [{ pageId, xPt: 0, yPt: 0, widthPt, heightPt, rotation: 0 }],
    },
  ];
}
it("uses the same four-corner rectification in JPG, PDF, preview and print while retaining the original", async () => {
  const fixture = await pdfFixture();
  try {
    const file = path.join(fixture.dir, "perspective.png");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><path fill="red" d="M0 0H100V60H0Z"/><path fill="#00ff00" d="M100 0H200V60H100Z"/><path fill="blue" d="M0 60H100V120H0Z"/><path fill="yellow" d="M100 60H200V120H100Z"/></svg>`;
    await sharp(Buffer.from(svg)).withMetadata({ density: 100 }).png().toFile(file);
    const original = await readFile(file);
    const page: Page = {
      id: "quad", assetId: await fixture.assets.ingest(file), kind: "image",
      widthPx: 200, heightPx: 120, dpiX: 100, dpiY: 100, rotation: 90,
      perspective: [{ x: 20, y: 10 }, { x: 180, y: 20 }, { x: 170, y: 110 }, { x: 10, y: 100 }],
    };
    const size = perspectiveSize(page.perspective!);
    const jpg = await fixture.pipeline.exportImage(page, "none");
    const jpgInfo = await sharp(jpg).metadata();
    expect([jpgInfo.width, jpgInfo.height]).toEqual([size.height, size.width]);
    const expectedCorners = [[0, 0, 255], [255, 0, 0], [255, 255, 0], [0, 255, 0]];
    const physical = physicalSize(page);
    const document = { id: "quad-doc", revision: 1, pages: [page] };
    const exported = await fixture.pipeline.buildPdf(document, "none");
    const exportedPdf = await PDFDocument.load(exported);
    expect(exportedPdf.getPage(0).getWidth()).toBeCloseTo(physical.widthPt, 4);
    expect(exportedPdf.getPage(0).getHeight()).toBeCloseTo(physical.heightPt, 4);
    for (const [name, bytes] of [
      ["quad-export", exported],
      ["quad-print", await fixture.pipeline.composePrintPdf(document, singleCell(page.id, physical.widthPt, physical.heightPt))],
    ] as const) {
      const rendered = await renderedCorners(fixture, bytes, name);
      rendered.corners.forEach((pixel, index) => pixel.forEach((channel, c) => expect(channel).toBeCloseTo(expectedCorners[index]![c]!, 0)));
    }
    const preview = await fixture.pipeline.preview(page);
    expect([preview.widthPx, preview.heightPx]).toEqual([size.height, size.width]);
    const sourcePreview = await fixture.pipeline.preview(page, true);
    expect([sourcePreview.widthPx, sourcePreview.heightPx]).toEqual([200, 120]);
    expect(await readFile(file)).toEqual(original);
  } finally { await fixture.dispose(); }
});
it("exports only cropped rotated pixels at unchanged physical DPI to JPG and PDF", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "printer-pipeline-"));
  const worker = new WorkerClient(
    path.resolve("native/Printer.Worker/publish/Printer.Worker.exe"),
  );
  try {
    const file = path.join(dir, "original.png");
    await sharp({
      create: { width: 1200, height: 1800, channels: 3, background: "white" },
    })
      .withMetadata({ density: 300 })
      .png()
      .toFile(file);
    const original = await readFile(file);
    const assets = new AssetStore(path.join(dir, "assets"));
    await assets.init();
    const id = await assets.ingest(file);
    const page = {
      id: "page",
      assetId: id,
      kind: "image" as const,
      widthPx: 1200,
      heightPx: 1800,
      dpiX: 300,
      dpiY: 300,
      rotation: 90 as const,
      crop: { x: 100, y: 200, width: 600, height: 900 },
    };
    const pipeline = new DocumentPipeline(
      assets,
      worker,
      path.join(dir, "cache"),
    );
    await pipeline.init();
    const jpg = await pipeline.exportImage(page, "none");
    const info = await sharp(jpg).metadata();
    expect([info.width, info.height]).toEqual([900, 600]);
    const pdf = await PDFDocument.load(
      await pipeline.buildPdf({ id: "s", revision: 1, pages: [page] }, "none"),
    );
    expect(pdf.getPage(0).getSize()).toEqual({ width: 216, height: 144 });
    const reopened = new DocumentPipeline(
      assets,
      worker,
      path.join(dir, "cache"),
    );
    await reopened.init();
    const again = await PDFDocument.load(
      await reopened.buildPdf({ id: "s", revision: 1, pages: [page] }, "none"),
    );
    expect(again.getPage(0).getSize()).toEqual({ width: 216, height: 144 });
    expect(await readFile(file)).toEqual(original);
  } finally {
    worker.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

it("regenerates missing and corrupt derived images without changing source assets", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "printer-cache-"));
  const worker = new WorkerClient(
    path.resolve("native/Printer.Worker/publish/Printer.Worker.exe"),
  );
  try {
    const file = path.join(dir, "source.png");
    await sharp({
      create: { width: 120, height: 80, channels: 3, background: "red" },
    })
      .png()
      .toFile(file);
    const original = await readFile(file);
    const assets = new AssetStore(path.join(dir, "assets"));
    await assets.init();
    const assetId = await assets.ingest(file);
    const page = {
      id: "image",
      assetId,
      kind: "image" as const,
      widthPx: 120,
      heightPx: 80,
      dpiX: 96,
      dpiY: 96,
      rotation: 90 as const,
    };
    const pipeline = new DocumentPipeline(
      assets,
      worker,
      path.join(dir, "cache"),
    );
    await pipeline.init();
    const first = await pipeline.renderPage(page);
    await rm(first.filePath);
    const recovered = await pipeline.renderPage(page);
    expect((await sharp(recovered.filePath).metadata()).width).toBe(80);
    await writeFile(recovered.filePath, "broken PNG");
    const repaired = await pipeline.renderPage(page);
    expect((await sharp(repaired.filePath).metadata()).height).toBe(120);
    expect(await readFile(assets.get(assetId))).toEqual(original);
    expect(await readFile(file)).toEqual(original);
  } finally {
    worker.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

function portraitSides(document: DocumentSnapshot) {
  const paper = {
    id: "test",
    name: "120 x 200 pt",
    widthMm: (120 * 25.4) / 72,
    heightMm: (200 * 25.4) / 72,
  };
  return composePrintLayout(
    document,
    { ...defaultPrintSettings(), paperSizeId: paper.id, scale: "actual" },
    paper,
  ).sides;
}

it("keeps all four corners of mixed PDF pages at actual size on portrait sheets", async () => {
  const fixture = await pdfFixture();
  try {
    const input = await PDFDocument.create();
    cornerPage(input).setRotation(degrees(270));
    cornerPage(input);
    cornerPage(input).setRotation(degrees(90));
    const sourcePath = path.join(fixture.dir, "mixed.pdf");
    await writeFile(sourcePath, await input.save());
    const assetId = await fixture.assets.ingest(sourcePath);
    const pages = input.getPages().map((source, sourcePageIndex): Page => {
      const { width, height } = visiblePdfSize(source);
      return {
        id: String(sourcePageIndex),
        assetId,
        kind: "pdf",
        sourcePageIndex,
        widthPx: width,
        heightPx: height,
        dpiX: 72,
        dpiY: 72,
        rotation: sourcePageIndex === 2 ? 90 : 0,
      };
    });
    const document = { id: "mixed", revision: 1, pages };
    const composed = await fixture.pipeline.composePrintPdf(
      document,
      portraitSides(document),
    );
    const red = [255, 0, 0];
    const green = [0, 255, 0];
    const blue = [0, 0, 255];
    const yellow = [255, 255, 0];
    const corners = [
      [green, yellow, red, blue], // Already portrait via /Rotate.
      [green, yellow, red, blue], // Landscape, turned counterclockwise.
      [blue, red, yellow, green], // /Rotate + edit + print turn.
    ];
    for (const [i, expected] of corners.entries()) {
      const rendered = await renderedCorners(fixture, composed, `sheet-${i}`, i);
      expect(rendered).toEqual({ width: 120, height: 200, corners: expected });
    }
  } finally {
    await fixture.dispose();
  }
});

it.each([
  {
    imported: 90,
    user: 0,
    corners: [
      [0, 0, 255],
      [255, 0, 0],
      [255, 255, 0],
      [0, 255, 0],
    ],
  },
  {
    imported: 0,
    user: 90,
    corners: [
      [0, 0, 255],
      [255, 0, 0],
      [255, 255, 0],
      [0, 255, 0],
    ],
  },
  {
    imported: 270,
    user: 0,
    corners: [
      [0, 255, 0],
      [255, 255, 0],
      [255, 0, 0],
      [0, 0, 255],
    ],
  },
  {
    imported: 0,
    user: 270,
    corners: [
      [0, 255, 0],
      [255, 255, 0],
      [255, 0, 0],
      [0, 0, 255],
    ],
  },
] as const)(
  "prints clockwise PDF rotation (imported $imported, user $user)",
  async ({ imported, user, corners }) => {
    const fixture = await pdfFixture();
    try {
      const input = await PDFDocument.create();
      cornerPage(input).setRotation(degrees(imported));
      const sourcePath = path.join(fixture.dir, "source.pdf");
      await writeFile(sourcePath, await input.save());
      const page: Page = {
        id: "pdf",
        assetId: await fixture.assets.ingest(sourcePath),
        kind: "pdf",
        widthPx: imported ? 120 : 200,
        heightPx: imported ? 200 : 120,
        dpiX: 72,
        dpiY: 72,
        rotation: user,
      };
      const document = { id: "s", revision: 1, pages: [page] };
      const composed = await fixture.pipeline.composePrintPdf(
        document,
        portraitSides(document),
      );
      expect(await renderedCorners(fixture, composed, "composed")).toEqual({
        width: 120,
        height: 200,
        corners,
      });
      const exported = await fixture.pipeline.buildPdf(document, "none");
      expect(await renderedCorners(fixture, exported, "exported")).toEqual({
        width: 120,
        height: 200,
        corners,
      });
    } finally {
      await fixture.dispose();
    }
  },
);

it("intersects CropBox with MediaBox, including nonzero media origins", async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([200, 120]);
  page.setMediaBox(-20, 10, 200, 120);
  page.setCropBox(-50, 30, 250, 130);
  expect(visiblePdfBox(page)).toEqual({
    left: -20,
    bottom: 30,
    right: 180,
    top: 130,
    width: 200,
    height: 100,
  });
});

it("rejects an empty visible PDF box", async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([200, 120]);
  page.setCropBox(250, 0, 10, 10);
  expect(() => visiblePdfBox(page)).toThrow(/visible|box|област/i);
});

it.each([
  { rotation: 0, width: 100, height: 150 },
  { rotation: 90, width: 150, height: 100 },
  { rotation: 180, width: 100, height: 150 },
  { rotation: 270, width: 150, height: 100 },
  { rotation: -90, width: 150, height: 100 },
  { rotation: 450, width: 150, height: 100 },
])(
  "measures rotated visible PDF size at $rotation degrees",
  async ({ rotation, width, height }) => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([200, 300]);
    page.setCropBox(20, 30, 100, 150);
    page.setRotation(degrees(rotation));
    expect(visiblePdfSize(page)).toEqual({ width, height });
  },
);

it.each([
  {
    rotation: 0,
    width: 200,
    height: 120,
    corners: [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [255, 255, 0],
    ],
  },
  {
    rotation: 90,
    width: 120,
    height: 200,
    corners: [
      [0, 0, 255],
      [255, 0, 0],
      [255, 255, 0],
      [0, 255, 0],
    ],
  },
  {
    rotation: 270,
    width: 120,
    height: 200,
    corners: [
      [0, 255, 0],
      [255, 255, 0],
      [255, 0, 0],
      [0, 0, 255],
    ],
  },
] as const)(
  "prints only the visible CropBox and preserves it on export at $rotation degrees",
  async ({ rotation, width, height, corners }) => {
    const fixture = await pdfFixture();
    try {
      const input = await PDFDocument.create();
      const inputPage = input.addPage([300, 200]);
      inputPage.drawRectangle({
        x: 0,
        y: 0,
        width: 300,
        height: 200,
        color: rgb(1, 0, 1),
      });
      inputPage.drawRectangle({
        x: 50,
        y: 40,
        width: 200,
        height: 120,
        color: rgb(1, 1, 1),
      });
      for (const [x, y, color] of [
        [50, 140, rgb(1, 0, 0)],
        [230, 140, rgb(0, 1, 0)],
        [50, 40, rgb(0, 0, 1)],
        [230, 40, rgb(1, 1, 0)],
      ] as const)
        inputPage.drawRectangle({ x, y, width: 20, height: 20, color });
      inputPage.setCropBox(50, 40, 200, 120);
      inputPage.setRotation(degrees(rotation));
      const original = await input.save();
      const sourcePath = path.join(fixture.dir, "source.pdf");
      await writeFile(sourcePath, original);
      const page: Page = {
        id: "cropped",
        assetId: await fixture.assets.ingest(sourcePath),
        kind: "pdf",
        widthPx: width,
        heightPx: height,
        dpiX: 72,
        dpiY: 72,
        rotation: 0,
      };
      const document = { id: "s", revision: 1, pages: [page] };
      const expected = { width, height, corners };
      expect(await renderedCorners(fixture, original, "original")).toEqual(
        expected,
      );
      const composed = await fixture.pipeline.composePrintPdf(
        document,
        singleCell(page.id, width, height),
      );
      expect(await renderedCorners(fixture, composed, "composed")).toEqual(
        expected,
      );
      const exported = await fixture.pipeline.buildPdf(document, "none");
      const outputPage = (await PDFDocument.load(exported)).getPage(0);
      expect(outputPage.getCropBox()).toEqual({
        x: 50,
        y: 40,
        width: 200,
        height: 120,
      });
      expect(outputPage.getMediaBox()).toEqual({
        x: 0,
        y: 0,
        width: 300,
        height: 200,
      });
      expect(await renderedCorners(fixture, exported, "exported")).toEqual(
        expected,
      );
      expect(await readFile(fixture.assets.get(page.assetId))).toEqual(
        Buffer.from(original),
      );
    } finally {
      await fixture.dispose();
    }
  },
);
