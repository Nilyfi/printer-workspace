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
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  DeviceCatalog,
  PrinterBridge,
  PrintWorkspace as Model,
} from "@printer/contracts";
import { defaultPrintSettings } from "@printer/contracts";
import { PrintWorkspace } from "../src/renderer/PrintWorkspace";
import { PdfPreview } from "../src/renderer/PdfPreview";

const pdf = vi.hoisted(() => ({
  render: vi.fn(),
  cancel: vi.fn(),
  pageRequested: vi.fn(),
}));
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: ({ url }: { url: string }) => ({
    destroy: vi.fn(),
    promise: Promise.resolve({
      getPage: async (page: number) => {
        pdf.pageRequested(url, page);
        return {
          getViewport: () => ({
            width: url === "second.pdf" ? 300 : 200,
            height: 300,
          }),
          render: ({ canvas }: { canvas: HTMLCanvasElement }) => ({
            promise: pdf.render(url, page, canvas),
            cancel: () => pdf.cancel(url, page, canvas),
          }),
        };
      },
    }),
  }),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let pixels = new WeakMap<HTMLCanvasElement, string>();
beforeEach(() => {
  pixels = new WeakMap();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    function (this: HTMLCanvasElement) {
      return {
        drawImage: (source: HTMLCanvasElement) =>
          pixels.set(this, pixels.get(source) ?? ""),
      } as unknown as CanvasRenderingContext2D;
    },
  );
  pdf.render.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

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
const workspace: Model = {
  id: "document",
  source: { kind: "file", assetIds: ["asset"], displayName: "document.pdf" },
  document: {
    id: "document",
    revision: 0,
    pages: ["front", "back"].map((id) => ({
      id,
      assetId: "asset",
      kind: "pdf",
      widthPx: 200,
      heightPx: 300,
      dpiX: 72,
      dpiY: 72,
      rotation: 0,
    })),
  },
  settings: defaultPrintSettings(devices.printers[0]),
};

it("keeps the previous sheet visible and reports generation and rendering in a reserved toolbar status", async () => {
  const nextPreview = deferred<{
    url: string;
    pageCount: number;
    renderedPage: number;
  }>();
  const nextRender = deferred<void>();
  pdf.render.mockImplementation((url: string) =>
    url === "second.pdf" ? nextRender.promise : Promise.resolve(),
  );
  const getPrintPreview = vi
    .fn()
    .mockResolvedValueOnce({ url: "first.pdf", pageCount: 2, renderedPage: 1 })
    .mockImplementationOnce(() => nextPreview.promise);
  const view = render(
    <PrintWorkspace
      bridge={{ getPrintPreview } as unknown as PrinterBridge}
      workspace={workspace}
      devices={devices}
      busy={false}
      run={async () => {}}
      submission={null}
      onSubmission={() => {}}
    />,
  );
  const previous = await screen.findByRole("img", {
    name: "Лист печати 1 из 2",
  });
  await waitFor(() => expect(previous).toBeVisible());
  const toolbar = view.container.querySelector(".document-toolbar")!;
  const stage = view.container.querySelector(".print-preview-stage")!;
  const status = toolbar.querySelector("[role='status']");
  expect(status).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Следующий лист" }));
  await waitFor(() => expect(getPrintPreview).toHaveBeenCalledTimes(2));
  expect(toolbar).toContainElement(
    screen.getByRole("status", { name: "Обновление предпросмотра" }),
  );
  expect(stage.querySelector("[role='status']")).toBeNull();
  expect(previous).toBeVisible();
  expect(stage).toHaveAttribute("aria-busy", "true");
  await act(async () =>
    nextPreview.resolve({ url: "second.pdf", pageCount: 2, renderedPage: 2 }),
  );
  await waitFor(() =>
    expect(pdf.render).toHaveBeenCalledWith(
      "second.pdf",
      1,
      expect.any(HTMLCanvasElement),
    ),
  );
  expect(previous).toBeVisible();
  expect(previous).toHaveAccessibleName("Лист печати 1 из 2");
  expect(stage).toHaveAttribute("aria-busy", "true");
  await act(async () => nextRender.resolve());
  const current = await screen.findByRole("img", {
    name: "Лист печати 2 из 2",
  });
  expect(current).toBeVisible();
  expect((current as HTMLCanvasElement).width).toBe(300);
  expect(stage).toHaveAttribute("aria-busy", "false");
  expect(toolbar.querySelector("[role='status']")).toBe(status);
});

it("does not replace the latest sheet when an obsolete PDF render finishes late", async () => {
  const second = deferred<void>();
  const third = deferred<void>();
  pdf.render.mockImplementation((_url: string, page: number) =>
    page === 2
      ? second.promise
      : page === 3
        ? third.promise
        : Promise.resolve(),
  );
  const props = { url: "document.pdf", pageCount: 3 };
  const view = render(<PdfPreview {...props} page={1} />);
  await screen.findByRole("img", { name: "Лист печати 1 из 3" });
  view.rerender(<PdfPreview {...props} page={2} />);
  await waitFor(() =>
    expect(pdf.render).toHaveBeenCalledWith(
      "document.pdf",
      2,
      expect.any(HTMLCanvasElement),
    ),
  );
  expect(screen.getByRole("img", { name: "Лист печати 1 из 3" })).toBeVisible();
  view.rerender(<PdfPreview {...props} page={3} />);
  await waitFor(() =>
    expect(pdf.render).toHaveBeenCalledWith(
      "document.pdf",
      3,
      expect.any(HTMLCanvasElement),
    ),
  );
  await act(async () => third.resolve());
  const current = await screen.findByRole("img", {
    name: "Лист печати 3 из 3",
  });
  await act(async () => second.resolve());
  expect(screen.getByRole("img", { name: "Лист печати 3 из 3" })).toBe(current);
  expect(current).toBeVisible();
});

it("keeps the displayed pixels when a cancelled PDF.js render clears its old target late", async () => {
  const cancelled = deferred<void>();
  const lateCleanup: (() => void)[] = [];
  pdf.render.mockImplementation(
    (url: string, page: number, canvas: HTMLCanvasElement) => {
      pixels.set(canvas, `${url}:${page}`);
      return page === 2 ? cancelled.promise : Promise.resolve();
    },
  );
  pdf.cancel.mockImplementation(
    (_url: string, page: number, canvas: HTMLCanvasElement) => {
      if (page === 2) lateCleanup.push(() => pixels.delete(canvas));
    },
  );
  const props = { url: "document.pdf", pageCount: 3 };
  const view = render(<PdfPreview {...props} page={1} />);
  await screen.findByRole("img", { name: "Лист печати 1 из 3" });
  view.rerender(<PdfPreview {...props} page={2} />);
  await waitFor(() =>
    expect(pdf.render).toHaveBeenCalledWith(
      "document.pdf",
      2,
      expect.any(HTMLCanvasElement),
    ),
  );
  view.rerender(<PdfPreview {...props} page={3} />);
  const current = await screen.findByRole("img", {
    name: "Лист печати 3 из 3",
  });
  expect(pixels.get(current as HTMLCanvasElement)).toBe("document.pdf:3");
  expect(lateCleanup).toHaveLength(1);
  lateCleanup[0]!();
  expect(pixels.get(current as HTMLCanvasElement)).toBe("document.pdf:3");
  await act(async () => cancelled.resolve());
  expect(pixels.get(current as HTMLCanvasElement)).toBe("document.pdf:3");
});

it("does not request a sheet from the previous URL's PDF proxy", async () => {
  const props = { pageCount: 2 };
  const view = render(
    <PdfPreview {...props} url="first.pdf" page={1} renderedPage={1} />,
  );
  await screen.findByRole("img", { name: "Лист печати 1 из 2" });
  view.rerender(
    <PdfPreview {...props} url="second.pdf" page={2} renderedPage={2} />,
  );
  await screen.findByRole("img", { name: "Лист печати 2 из 2" });
  expect(
    pdf.pageRequested.mock.calls.filter(([url]) => url === "first.pdf"),
  ).toEqual([["first.pdf", 1]]);
});
