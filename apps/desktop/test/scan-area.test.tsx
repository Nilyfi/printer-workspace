// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DeviceCatalog,
  Page,
  PrinterBridge,
  ScanSettings,
} from "@printer/contracts";
import { createSession } from "@printer/document-core";
import { ScanWorkspace } from "../src/renderer/ScanWorkspace";

afterEach(cleanup);
const full = {
  id: "full",
  name: "Вся область сканирования",
  widthMm: 215.9,
  heightMm: 297.0022,
};
const devices: DeviceCatalog = {
  printers: [],
  warnings: [],
  scanners: [
    {
      id: "hp",
      name: "HP",
      driver: "wia",
      sources: ["glass", "adf"],
      dpi: [75, 150, 300, 600],
      regionMode: "software",
      scanAreas: [full, { id: "A4", name: "A4", widthMm: 210, heightMm: 297 }],
      feederScanAreas: [{ ...full, heightMm: 355.6 }],
    },
  ],
};
function setup(pages: Page[] = []) {
  const startScan = vi.fn(async (_settings: ScanSettings) => "job"),
    previewScan = vi.fn(async (_settings: ScanSettings) => ({
      assetId: "low-res",
      widthPx: 638,
      heightPx: 877,
      widthMm: 215.9,
      heightMm: 297.0022,
      regionMode: "software" as const,
    }));
  const applyCommand = vi.fn();
  const bridge = {
    startScan,
    previewScan,
    applyCommand,
    getPagePreview: vi.fn(async () => ({
      url: "app-asset://asset/preview",
      widthPx: 638,
      heightPx: 877,
    })),
  } as unknown as PrinterBridge;
  render(
    <ScanWorkspace
      onSave={vi.fn()}
      bridge={bridge}
      session={{
        ...createSession("scan"),
        pages,
        selectedPageId: pages[0]?.id,
      }}
      devices={devices}
      busy={false}
      run={async (_message, action) => {
        await action();
      }}
      command={vi.fn()}
    />,
  );
  return { startScan, previewScan, applyCommand };
}
describe("scan acquisition area and actions", () => {
  it("scans the full bed at 300 DPI without changing any settings", async () => {
    const { startScan } = setup();
    expect(screen.getAllByRole("button", { name: "Сканировать" })).toHaveLength(
      1,
    );
    expect(
      screen.queryByRole("button", { name: "Страница" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Следующий скан")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Область сканирования")).toHaveValue("full");
    expect(screen.getByRole("combobox", { name: "Разрешение" })).toHaveValue(
      "300",
    );
    expect(
      screen.getByRole("option", { name: /215.9 × 297/ }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Сканировать" }));
    await waitFor(() => expect(startScan).toHaveBeenCalledOnce());
    expect(startScan.mock.calls[0]?.[0]).toMatchObject({
      pageSize: "full",
      dpi: 300,
    });
    expect(startScan.mock.calls[0]?.[0].regionMm).toBeUndefined();
  });
  it("preview uses full bed independently of A4 preset and keeps selected frame in mm", async () => {
    const { startScan, previewScan } = setup();
    fireEvent.change(screen.getByLabelText("Область сканирования"), {
      target: { value: "A4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Просмотр" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Область сканирования",
    });
    expect(previewScan.mock.calls[0]?.[0]).toMatchObject({
      pageSize: "full",
      regionMm: undefined,
    });
    expect(startScan).not.toHaveBeenCalled();
    expect(within(dialog).queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(within(dialog).getByText("210 × 297 мм")).toBeInTheDocument();
    fireEvent.keyDown(
      within(dialog).getByRole("button", { name: "Угол области 1" }),
      { key: "ArrowRight" },
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Использовать область" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Сканировать" }));
    await waitFor(() => expect(startScan).toHaveBeenCalledOnce());
    expect(startScan.mock.calls[0]?.[0]).toMatchObject({
      pageSize: "full",
      regionMm: { x: 1, y: 0, width: 209, height: 297 },
    });
  });
  it("switches to independently reported feeder bed", async () => {
    const { startScan } = setup();
    fireEvent.click(screen.getByRole("radio", { name: "Автоподатчик" }));
    expect(
      screen.getByRole("option", { name: /215.9 × 355.6/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Просмотр" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Сканировать" }));
    await waitFor(() => expect(startScan).toHaveBeenCalledOnce());
    expect(startScan.mock.calls[0]?.[0]).toMatchObject({
      source: "adf",
      pageSize: "full",
    });
  });
});
