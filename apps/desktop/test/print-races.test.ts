import { it, expect, vi } from "vitest";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { ApplicationHost, type FileDialogs } from "../src/main/application";
import type { DeviceCatalog } from "@printer/contracts";

async function fixture() {
  const dir = await mkdtemp(path.join(tmpdir(), "printer-print-races-"));
  const files: string[] = [];
  for (const name of ["first", "second"]) {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < 3; i++) pdf.addPage([200, 300]);
    const file = path.join(dir, `${name}.pdf`);
    await writeFile(file, await pdf.save());
    files.push(file);
  }
  let current = 0;
  const dialogs: FileDialogs = {
    showInFolder: () => {},
    chooseInputs: async () => [files[current++]!],
    chooseSave: async () => null,
    chooseDirectory: async () => null,
    confirmOverwrite: async () => false,
    confirmNew: async () => true,
  };
  const catalog: DeviceCatalog = {
    scanners: [],
    warnings: [],
    printers: [
      {
        id: "printer",
        name: "Printer",
        isDefault: true,
        capabilities: {
          color: true,
          maxCopies: 9,
          paperSizes: [
            {
              id: "a4",
              name: "A4",
              widthMm: 210,
              heightMm: 297,
              marginsMm: { left: 0, top: 0, right: 0, bottom: 0 },
            },
          ],
          paperTypes: [{ id: "plain", name: "Plain" }],
        },
      },
    ],
  };
  const host = new ApplicationHost(
    dir,
    { call: async <T>() => catalog as T, onEvent: () => () => {} },
    dialogs,
  );
  await host.init();
  await host.listDevices();
  return {
    dir,
    files,
    host,
    dispose: () => rm(dir, { recursive: true, force: true }),
  };
}

it("keeps the latest file when an older import completes after it", async () => {
  const f = await fixture();
  const ingest = f.host.assets.ingest.bind(f.host.assets);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const spy = vi
    .spyOn(f.host.assets, "ingest")
    .mockImplementation(async (file) => {
      if (file === f.files[0]) await gate;
      return ingest(file);
    });
  try {
    const first = f.host.openPrintFiles();
    await vi.waitFor(() => expect(spy).toHaveBeenCalledWith(f.files[0]));
    const second = await f.host.openPrintFiles();
    release();
    expect(await first).toBeNull();
    expect(f.host.getState().printWorkspace?.id).toBe(second?.id);
    expect(f.host.getState().printWorkspace?.source).toMatchObject({
      displayName: "second.pdf",
    });
  } finally {
    release();
    spy.mockRestore();
    await f.dispose();
  }
});

it("previews only the requested output side, caches it, and never commits stale settings", async () => {
  const f = await fixture();
  try {
    const w = (await f.host.openPrintFiles())!;
    const settings = { ...w.settings!, orientation: "landscape" as const };
    const compose = vi.spyOn(f.host.pipeline, "composePrintPdf");
    const preview = await f.host.getPrintPreview({
      page: 2,
      workspaceId: w.id,
      settings,
    });
    expect(preview).toMatchObject({ pageCount: 3, renderedPage: 2 });
    expect(compose.mock.calls[0]![1]).toHaveLength(1);
    expect(compose.mock.calls[0]![1][0]!.cells[0]!.pageId).toBe(
      w.document.pages[1]!.id,
    );
    const id = preview.url.split("/").at(-1)!;
    const pdf = await PDFDocument.load(await readFile(f.host.assets.get(id)));
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getPage(0).getWidth()).toBeGreaterThan(
      pdf.getPage(0).getHeight(),
    );
    expect(
      await f.host.getPrintPreview({ page: 2, workspaceId: w.id, settings }),
    ).toEqual(preview);
    expect(compose).toHaveBeenCalledTimes(1);
    expect(f.host.getState().printWorkspace?.settings?.orientation).toBe(
      "portrait",
    );
    await f.host.openPrintFiles();
    await expect(
      f.host.getPrintPreview({ page: 1, workspaceId: w.id, settings }),
    ).rejects.toThrow(/изменился/);
    await expect(f.host.updatePrintSettings(settings, w.id)).rejects.toThrow(
      /изменился/,
    );
  } finally {
    vi.restoreAllMocks();
    await f.dispose();
  }
});
