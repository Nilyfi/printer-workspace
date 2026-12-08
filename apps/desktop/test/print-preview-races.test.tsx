// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { PrintWorkspace } from "../src/renderer/PrintWorkspace";
import type {
  DeviceCatalog,
  PrinterBridge,
  PrintWorkspace as Model,
} from "@printer/contracts";
import { defaultPrintSettings } from "@printer/contracts";
vi.mock("../src/renderer/PdfPreview", () => ({
  PdfPreview: ({ url }: { url: string }) => (
    <div data-testid="preview">{url}</div>
  ),
}));
afterEach(cleanup);
const devices: DeviceCatalog = {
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
        paperSizes: [{ id: "a4", name: "A4", widthMm: 210, heightMm: 297 }],
        paperTypes: [{ id: "plain", name: "Plain" }],
      },
    },
  ],
};
const model = (id: string): Model => ({
  id,
  source: { kind: "file", assetIds: [id], displayName: `${id}.pdf` },
  document: {
    id,
    revision: 0,
    pages: [
      {
        id,
        assetId: id,
        kind: "pdf",
        widthPx: 200,
        heightPx: 300,
        dpiX: 72,
        dpiY: 72,
        rotation: 0,
      },
    ],
  },
  settings: defaultPrintSettings(devices.printers[0]),
});

it("starts the latest document preview while an older request is still pending and discards its late response", async () => {
  const resolves: ((result: {
    url: string;
    pageCount: number;
    renderedPage: number;
  }) => void)[] = [];
  const getPrintPreview = vi.fn(
    () => new Promise((resolve) => resolves.push(resolve)),
  );
  const bridge = { getPrintPreview } as unknown as PrinterBridge;
  const props = {
    bridge,
    devices,
    busy: false,
    run: async (_label: string, action: () => Promise<unknown>) => {
      await action();
    },
    submission: null,
    onSubmission: vi.fn(),
  };
  const view = render(<PrintWorkspace {...props} workspace={model("first")} />);
  await waitFor(() => expect(getPrintPreview).toHaveBeenCalledTimes(1));
  view.rerender(<PrintWorkspace {...props} workspace={model("second")} />);
  await waitFor(() => expect(getPrintPreview).toHaveBeenCalledTimes(2));
  expect(getPrintPreview.mock.calls[1]).toMatchObject([
    { workspaceId: "second", page: 1 },
  ]);
  await act(async () =>
    resolves[1]!({ url: "second-preview", pageCount: 1, renderedPage: 1 }),
  );
  expect(screen.getByTestId("preview")).toHaveTextContent("second-preview");
  await act(async () =>
    resolves[0]!({ url: "first-preview", pageCount: 1, renderedPage: 1 }),
  );
  expect(screen.getByTestId("preview")).toHaveTextContent("second-preview");
});

it("sends orientation and page together in an isolated preview request", async () => {
  const getPrintPreview = vi.fn(async () => ({
    url: "preview",
    pageCount: 1,
    renderedPage: 1,
  }));
  const updatePrintSettings = vi.fn();
  const bridge = {
    getPrintPreview,
    updatePrintSettings,
  } as unknown as PrinterBridge;
  render(
    <PrintWorkspace
      bridge={bridge}
      devices={devices}
      busy={false}
      run={async () => {}}
      submission={null}
      onSubmission={() => {}}
      workspace={model("doc")}
    />,
  );
  await waitFor(() => expect(getPrintPreview).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByRole("combobox", { name: "Ориентация" }), {
    target: { value: "landscape" },
  });
  await waitFor(() => expect(getPrintPreview).toHaveBeenCalledTimes(2));
  expect(getPrintPreview.mock.calls[1]).toMatchObject([
    { page: 1, workspaceId: "doc", settings: { orientation: "landscape" } },
  ]);
  expect(updatePrintSettings).not.toHaveBeenCalled();
});
