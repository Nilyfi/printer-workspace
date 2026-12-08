import { it, expect, vi } from "vitest";
import { mkdtemp, writeFile, rm, access } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { PDFDocument, PDFName, degrees } from "pdf-lib";
import { ApplicationHost, type FileDialogs } from "../src/main/application";
import type { DeviceCatalog } from "@printer/contracts";
import { AssetStore } from "../src/main/assets";
import { RecoveryStore } from "../src/main/recovery";
import sharp from "sharp";
const catalog: DeviceCatalog = { printers: [], scanners: [], warnings: [] };
it.each(["asset", "manifest"])(
  "keeps the original page and recovers a completed scan after %s persistence failure",
  async (boundary) => {
    const dir = await mkdtemp(path.join(tmpdir(), "printer-scan-failure-"));
    let emit: (e: Record<string, unknown>) => void = () => {};
    const devices: DeviceCatalog = {
      printers: [],
      scanners: [
        {
          id: "w",
          name: "HP",
          driver: "wia",
          sources: ["glass"],
          dpi: [300],
          regionMode: "software",
        },
      ],
      warnings: [],
    };
    const worker = {
      call: async <T>(method: string) =>
        (method === "devices/list" ? devices : { accepted: true }) as T,
      onEvent: (fn: typeof emit) => {
        emit = fn;
        return () => {};
      },
    };
    let spy: ReturnType<typeof vi.spyOn> | undefined;
    try {
      const source = path.join(dir, "original.png");
      await sharp({
        create: { width: 100, height: 100, channels: 3, background: "white" },
      })
        .withMetadata({ density: 300 })
        .png()
        .toFile(source);
      const dialogs: FileDialogs = {
        showInFolder: vi.fn(),
        chooseInputs: async () => [source],
        chooseSave: async () => null,
        chooseDirectory: async () => null,
        confirmOverwrite: async () => false,
        confirmNew: async () => true,
      };
      const host = new ApplicationHost(dir, worker, dialogs);
      await host.init();
      await host.importFiles();
      await host.listDevices();
      const before = host.getState().scanSession;
      const acquired = path.join(dir, "incoming", "accepted.png");
      await sharp({
        create: { width: 100, height: 100, channels: 3, background: "blue" },
      })
        .withMetadata({ density: 300 })
        .png()
        .toFile(acquired);
      spy =
        boundary === "asset"
          ? vi.spyOn(AssetStore.prototype, "ingest")
          : vi.spyOn(RecoveryStore.prototype, "save");
      spy.mockRejectedValueOnce(
        Object.assign(Error("disk full"), { code: "ENOSPC" }),
      );
      const jobId = await host.startScan(
        {
          scannerId: "w",
          driver: "wia",
          source: "glass",
          dpi: 300,
          color: "gray",
          pageSize: "A4",
        },
        { kind: "replace", pageId: before.pages[0].id },
      );
      emit({
        event: "pageAcquired",
        jobId,
        filePath: acquired,
        widthPx: 100,
        heightPx: 100,
        dpiX: 300,
        dpiY: 300,
      });
      emit({ event: "jobCompleted", jobId });
      await vi.waitFor(() =>
        expect(host.getState().activeJobId).toBeUndefined(),
      );
      expect(host.getState().scanSession.pages).toEqual(before.pages);
      expect(host.getState().message).not.toBe("Страница добавлена");
      expect(host.getState().message).toMatch(/сохран|disk full/i);
      expect(host.getState().restoredSessionId).toBeUndefined();
      await access(acquired);
      spy.mockRestore();
      spy = undefined;
      const restarted = new ApplicationHost(dir, worker, dialogs);
      await restarted.init();
      expect(restarted.getState().scanSession.pages).toHaveLength(2);
      const restartedAgain = new ApplicationHost(dir, worker, dialogs);
      await restartedAgain.init();
      expect(restartedAgain.getState().scanSession.pages).toHaveLength(2);
      expect(restartedAgain.getState().restoredSessionId).toBe(before.id);
      expect(restartedAgain.getState().message).toBeUndefined();
      await restartedAgain.newDocument();
      expect(restartedAgain.getState().restoredSessionId).toBeUndefined();
    } finally {
      spy?.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
it("opens an independent print file without changing an unsaved scan session", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "printer-host-"));
  try {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 300]);
    page.setCropBox(20, 30, 100, 150);
    page.setRotation(degrees(90));
    page.node.set(PDFName.of("Annots"), doc.context.obj([]));
    const file = path.join(dir, "file.pdf");
    await writeFile(file, await doc.save());
    const dialogs: FileDialogs = {
      showInFolder: vi.fn(),
      chooseInputs: async () => [file],
      chooseSave: async () => null,
      chooseDirectory: async () => null,
      confirmOverwrite: async () => false,
      confirmNew: async () => true,
    };
    const worker = {
      call: async <T>() => catalog as T,
      onEvent: () => () => {},
    };
    const host = new ApplicationHost(dir, worker, dialogs);
    await host.init();
    const before = host.getState().scanSession;
    const print = await host.openPrintFiles();
    expect(print?.document.pages).toHaveLength(1);
    expect(host.getState().scanSession).toEqual(before);
    expect(print?.source.kind).toBe("file");
    expect(print?.document.pages[0]?.kind).toBe("pdf");
    expect(print?.document.pages[0]).toMatchObject({
      widthPx: 150,
      heightPx: 100,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
