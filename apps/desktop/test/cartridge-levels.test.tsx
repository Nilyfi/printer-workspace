// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrinterInfo, PrinterSupplies } from "@printer/contracts";
import { CartridgeLevels } from "../src/renderer/CartridgeLevels";

const printer = (id: string): PrinterInfo => ({
  id,
  name: id,
  isDefault: id === "HP USB",
  capabilities: {
    color: true,
    maxCopies: 9,
    paperSizes: [],
    paperTypes: [],
  },
});
const levels = (printerId = "HP USB"): PrinterSupplies => ({
  printerId,
  status: "ok",
  checkedAt: "2026-11-06T00:00:00Z",
  cartridges: [
    { color: "black", levelPercent: 0 },
    { color: "cyan", levelPercent: 37 },
    { color: "magenta", levelPercent: null },
    { color: "yellow", levelPercent: 80 },
  ],
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("cartridge levels", () => {
  it("renders all four colors, distinguishes empty from unknown, and manually refreshes", async () => {
    const getPrinterSupplies = vi.fn(async () => levels());
    render(
      <CartridgeLevels
        bridge={{ getPrinterSupplies }}
        printers={[printer("HP USB")]}
      />,
    );
    const cyan = await screen.findByRole("meter", { name: "Голубой" });
    expect(cyan).toHaveAttribute("aria-valuenow", "37");
    expect(screen.getByRole("meter", { name: "Чёрный" })).toHaveAttribute(
      "aria-valuenow",
      "0",
    );
    expect(
      screen.queryByRole("meter", { name: "Пурпурный" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Нет данных")).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Обновить уровни картриджей" }),
    );
    await waitFor(() =>
      expect(getPrinterSupplies).toHaveBeenLastCalledWith("HP USB", true),
    );
  });

  it("discards a late response when a different printer is selected", async () => {
    let resolve!: (value: PrinterSupplies) => void;
    const getPrinterSupplies = vi.fn((id: string) =>
      id === "HP USB"
        ? new Promise<PrinterSupplies>((yes) => {
            resolve = yes;
          })
        : Promise.resolve({ ...levels(id), cartridges: [] }),
    );
    render(
      <CartridgeLevels
        bridge={{ getPrinterSupplies }}
        printers={[printer("HP USB"), printer("Second")]}
      />,
    );
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Принтер для картриджей" }),
      "Second",
    );
    await waitFor(() =>
      expect(getPrinterSupplies).toHaveBeenCalledWith("Second", false),
    );
    await act(async () => resolve(levels()));
    expect(screen.queryByText("37%")).not.toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Принтер для картриджей" }),
    ).toHaveValue("Second");
  });

  it("does not invent percentages when read fails or when there are no printers", async () => {
    const getPrinterSupplies = vi.fn(async () => {
      throw Error("offline");
    });
    const view = render(
      <CartridgeLevels
        bridge={{ getPrinterSupplies }}
        printers={[printer("HP USB")]}
      />,
    );
    await screen.findByText(/Не удалось получить уровни/);
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
    view.rerender(
      <CartridgeLevels bridge={{ getPrinterSupplies }} printers={[]} />,
    );
    expect(screen.getByText("Принтеры не найдены.")).toBeVisible();
    expect(getPrinterSupplies).toHaveBeenCalledTimes(1);
  });

  it("polls only while visible and stops on unmount", async () => {
    vi.useFakeTimers();
    const getPrinterSupplies = vi.fn(async () => levels());
    const view = render(
      <CartridgeLevels
        bridge={{ getPrinterSupplies }}
        printers={[printer("HP USB")]}
      />,
    );
    await act(async () => {});
    expect(getPrinterSupplies).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(getPrinterSupplies).toHaveBeenCalledTimes(2);
    const hidden = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(getPrinterSupplies).toHaveBeenCalledTimes(2);
    hidden.mockRestore();
    view.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(getPrinterSupplies).toHaveBeenCalledTimes(2);
  });
});
