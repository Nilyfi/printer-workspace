// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { PdfPreview } from "../src/renderer/PdfPreview";
import { getDocument } from "pdfjs-dist";
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(() => ({
    destroy: vi.fn(),
    promise: Promise.resolve({
      getPage: vi.fn(async () => ({
        getViewport: () => ({ width: 200, height: 300 }),
        render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
      })),
    }),
  })),
}));
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});
it("retains the PDF.js document while navigating pages", async () => {
  const view = render(<PdfPreview url="document.pdf" pageCount={3} page={1} />);
  await screen.findByRole("img", { name: "Лист печати 1 из 3" });
  // A rendered canvas is visible only after the asynchronous PDF document load.
  await vi.waitFor(() => expect(screen.getByRole("img")).toBeVisible());
  view.rerender(<PdfPreview url="document.pdf" pageCount={3} page={2} />);
  await vi.waitFor(() => expect(screen.getByRole("img")).toBeVisible());
  expect(getDocument).toHaveBeenCalledTimes(1);
});
