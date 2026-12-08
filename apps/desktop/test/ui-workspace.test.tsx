// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AppEvent,
  AppState,
  Page,
  PrinterBridge,
  PrintSettings,
} from "@printer/contracts";
import { defaultPrintSettings } from "@printer/contracts";
import { applyCommand, createSession, snapshot } from "@printer/document-core";
import { App } from "../src/renderer/App";

// PDF.js is the external rendering API; the actual preview component and its
// loading, cancellation and page navigation remain exercised by these tests.
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(() => ({
    destroy: vi.fn(),
    promise: Promise.resolve({
      getPage: vi.fn(async () => ({
        getViewport: () => ({ width: 595, height: 842 }),
        render: () => ({ promise: Promise.resolve() }),
      })),
    }),
  })),
}));

const page = (id: string): Page => ({
  id,
  assetId: `asset-${id}`,
  kind: "image",
  widthPx: 1200,
  heightPx: 1800,
  dpiX: 300,
  dpiY: 300,
  rotation: 0,
});
function adapter(pages: Page[] = []) {
  const listeners = new Set<(event: AppEvent) => void>();
  let state: AppState = {
    scanSession: {
      ...createSession("scan"),
      pages,
      selectedPageId: pages[0]?.id,
    },
    printWorkspace: null,
    busy: false,
    devices: {
      printers: [
        {
          id: "hp",
          name: "HP M183fw",
          isDefault: true,
          capabilities: {
            color: true,
            maxCopies: 9,
            paperSizes: [{ id: "a4", name: "A4", widthMm: 210, heightMm: 297 }],
            paperTypes: [{ id: "plain", name: "Обычная" }],
          },
        },
      ],
      scanners: [
        {
          id: "scanner",
          name: "HP Scanner",
          driver: "wia",
          sources: ["glass", "adf"],
          dpi: [150, 300, 600, 1200],
          regionMode: "software",
          scanAreas: [
            {
              id: "full",
              name: "Вся область сканирования",
              widthMm: 216,
              heightMm: 297,
            },
          ],
          feederScanAreas: [
            {
              id: "full",
              name: "Вся область сканирования",
              widthMm: 216,
              heightMm: 355.6,
            },
          ],
        },
      ],
      warnings: [],
    },
  };
  const publish = () =>
    listeners.forEach((listener) => listener({ type: "state", state }));
  const bridge: PrinterBridge = {
    getState: vi.fn(async () => state),
    listDevices: vi.fn(async () => state.devices),
    getPrinterSupplies: vi.fn(async (printerId: string) => ({
      printerId,
      status: "unavailable" as const,
      cartridges: [],
      checkedAt: new Date().toISOString(),
    })),
    subscribe: vi.fn((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    applyCommand: vi.fn(async (command) => {
      state = {
        ...state,
        scanSession: applyCommand(state.scanSession, command),
      };
      publish();
      return state.scanSession;
    }),
    startScan: vi.fn(async () => "scan-job"),
    previewScan: vi.fn(async () => ({
      assetId: "preview",
      widthPx: 600,
      heightPx: 900,
      widthMm: 216,
      heightMm: 297,
      regionMode: "software" as const,
    })),
    cancelJob: vi.fn(async () => {}),
    abandonDuplex: vi.fn(async () => {}),
    importFiles: vi.fn(async () => null),
    revealLastExport: vi.fn(async () => {}),
    saveDocument: vi.fn(async () => ({
      status: "saved" as const,
      files: ["document.pdf"],
    })),
    newDocument: vi.fn(async () => {
      state = { ...state, scanSession: createSession("new") };
      publish();
      return state.scanSession;
    }),
    createPrintFromScan: vi.fn(async () => {
      state = {
        ...state,
        printWorkspace: {
          id: "scan-print",
          source: {
            kind: "scan",
            sessionId: state.scanSession.id,
            revision: state.scanSession.revision,
          },
          document: snapshot(state.scanSession),
          settings: defaultPrintSettings(state.devices.printers[0]),
        },
      };
      publish();
      return state.printWorkspace!;
    }),
    openPrintFiles: vi.fn(async () => {
      state = {
        ...state,
        printWorkspace: {
          id: "file-print",
          source: { kind: "file", assetIds: ["pdf"], displayName: "Отчёт.pdf" },
          document: {
            id: "print-doc",
            revision: 1,
            pages: [page("f1"), page("f2"), page("f3"), page("f4"), page("f5")],
          },
          settings: defaultPrintSettings(state.devices.printers[0]),
        },
      };
      publish();
      return state.printWorkspace;
    }),
    updatePrintSettings: vi.fn(async (settings: PrintSettings) => {
      state = {
        ...state,
        printWorkspace: { ...state.printWorkspace!, settings },
      };
      publish();
      return state.printWorkspace!;
    }),
    getPagePreview: vi.fn(async () => ({
      url: "data:image/png;base64,iVBORw0KGgo=",
      widthPx: 600,
      heightPx: 900,
    })),
    getPrintPreview: vi.fn(async () => ({
      url: "app-asset://asset/pdf-preview",
      pageCount: 5,
    })),
    submitPrint: vi.fn(async () => ({
      id: "print-job",
      status: "submitted" as const,
      jobIds: [42],
    })),
    continueDuplex: vi.fn(async () => ({
      id: "print-job",
      status: "submitted" as const,
      jobIds: [43],
    })),
  };
  return {
    bridge,
    get state() {
      return state;
    },
    setState(value: Partial<AppState>) {
      state = { ...state, ...value };
      publish();
    },
  };
}
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "Image",
    class {
      decode = async () => {};
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("workspace navigation and user actions", () => {
  it("keeps the displayed scan until the newest selection has decoded", async () => {
    const api = adapter(["p1", "p2", "p3"].map(page));
    vi.mocked(api.bridge.getPagePreview).mockImplementation(async (p) => ({
      url: "app-asset://asset/" + p.id,
      widthPx: 600,
      heightPx: 900,
    }));
    let finishSecond!: () => void;
    const slow = new Promise<void>((resolve) => {
      finishSecond = resolve;
    });
    const decode = vi.fn(async (url: string) => {
      if (url.endsWith("/p2")) await slow;
    });
    vi.stubGlobal(
      "Image",
      class {
        src = "";
        decode() {
          return decode(this.src);
        }
      },
    );
    const user = userEvent.setup();
    render(<App bridge={api.bridge} />);
    const sheet = await screen.findByRole("img", {
      name: "Страница 1",
    });
    await user.click(
      screen.getByRole("button", { name: "Страница 2" }),
    );
    await waitFor(() =>
      expect(decode).toHaveBeenCalledWith("app-asset://asset/p2"),
    );
    expect(sheet).toBeVisible();
    expect(sheet).toHaveAccessibleName("Страница 1");
    expect(sheet).toHaveAttribute("src", "app-asset://asset/p1");
    await user.click(
      screen.getByRole("button", { name: "Страница 3" }),
    );
    await waitFor(() => expect(sheet).toHaveAccessibleName("Страница 3"));
    await act(async () => {
      finishSecond();
    });
    expect(sheet).toHaveAttribute("src", "app-asset://asset/p3");
  });

  it("distinguishes scanner discovery from an empty result and adapts to the selected source", async () => {
    const api = adapter();
    const devices = api.state.devices;
    api.setState({
      devices: { ...devices, scanners: [] },
      discoveringDevices: true,
    });
    render(<App bridge={api.bridge} />);
    const stage = await screen.findByRole("region", {
      name: "Предпросмотр сканирования",
    });
    expect(
      await within(stage).findByRole("heading", { name: "Ищем сканер…" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("complementary", { name: "Страницы сканирования" }),
    ).toBeNull();
    expect(
      within(stage).queryByRole("button", { name: "Найти сканер" }),
    ).toBeNull();
    act(() =>
      api.setState({
        discoveringDevices: false,
        deviceDiscoveryError: "Истекло время ожидания устройства",
      }),
    );
    expect(
      within(stage).getByText("Истекло время ожидания устройства"),
    ).toBeVisible();
    fireEvent.click(
      within(stage).getByRole("button", { name: "Найти сканер" }),
    );
    await waitFor(() => expect(api.bridge.listDevices).toHaveBeenCalledOnce());
    act(() => api.setState({ devices }));
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "Автоподатчик" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Автоподатчик" }));
    expect(within(stage).getByText(/положите.*автоподатчик/i)).toBeVisible();
    expect(api.bridge.startScan).not.toHaveBeenCalled();
  });

  it("shows physical sheets for the whole run and clears an invalid preview", async () => {
    const api = adapter();
    render(<App bridge={api.bridge} />);
    fireEvent.click(await screen.findByRole("button", { name: "Печать" }));
    const stage = screen.getByRole("region", { name: "Предпросмотр печати" });
    fireEvent.click(
      within(stage).getByRole("button", {
        name: "Открыть PDF или изображение",
      }),
    );
    const summary = () =>
      within(stage).getByRole("group", { name: "Расход бумаги" });
    await within(stage).findByRole("group", { name: "Расход бумаги" });
    expect(summary()).toHaveTextContent("5 листов");
    const panel = screen.getByRole("complementary", {
      name: "Параметры печати",
    });
    const change = (label: string, value: string) =>
      fireEvent.change(within(panel).getByLabelText(label, { exact: true }), {
        target: { value },
      });
    change("Стороны", "manual-duplex");
    change("Копии", "2");
    expect(summary()).toHaveTextContent("6 листов");
    fireEvent.click(within(panel).getByText("Дополнительные параметры"));
    change("Страниц на стороне", "2");
    expect(summary()).toHaveTextContent("4 листа");
    change("Страницы", "ranges");
    change("Диапазон страниц", "1, 3–5");
    expect(summary()).toHaveTextContent("2 листа");
    await within(stage).findByRole("img", { name: /Сторона печати/ });
    change("Диапазон страниц", "9");
    expect(within(stage).queryByRole("img")).toBeNull();
    expect(
      within(stage).queryByRole("group", { name: "Расход бумаги" }),
    ).toBeNull();
    const range = within(panel).getByLabelText("Диапазон страниц");
    expect(range).toHaveAttribute("aria-invalid", "true");
    expect(range).toHaveAccessibleDescription(/от 1 до 5/i);
    change("Диапазон страниц", "2");
    change("Копии", "0");
    expect(range).not.toHaveAttribute("aria-invalid", "true");
    expect(within(panel).getByLabelText("Копии")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(api.bridge.submitPrint).not.toHaveBeenCalled();
  });

  it("keeps the workspace free of footer boilerplate and keeps its sidebar toggle available in the window header", async () => {
    const api = adapter(),
      user = userEvent.setup();
    const { container } = render(<App bridge={api.bridge} />);
    await screen.findByText("Начните с первого листа");
    const navigation = screen.getByRole("navigation", {
      name: "Разделы приложения",
    });
    const header = within(screen.getByRole("banner"));
    const toggle = header.getByRole("button", { name: "Свернуть навигацию" });
    expect(toggle).toHaveAttribute("aria-controls", navigation.id);
    expect(container.querySelector("footer")).toBeNull();
    expect(
      screen.queryByText(
        /РАБОЧЕЕ ПРОСТРАНСТВО|Готово к работе|Пустой документ|^0 стр\./,
      ),
    ).not.toBeInTheDocument();
    await user.click(toggle);
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(navigation).toHaveAttribute("inert");
    expect(toggle).toHaveAccessibleName("Развернуть навигацию");
    await user.click(toggle);
    expect(
      within(navigation).getByRole("button", { name: "Настройки" }),
    ).toBeVisible();
  });

  it("shows cancellable operation feedback only while work is active and preserves errors", async () => {
    const api = adapter(),
      user = userEvent.setup();
    render(<App bridge={api.bridge} />);
    await screen.findByText("Начните с первого листа");
    expect(
      screen.queryByRole("status", { name: "Выполняется операция" }),
    ).not.toBeInTheDocument();
    act(() =>
      api.setState({
        busy: true,
        activeJobId: "scan-active",
        message: "Сканирование листа…",
      }),
    );
    expect(
      screen.getByRole("status", { name: "Выполняется операция" }),
    ).toHaveTextContent("Сканирование листа…");
    await user.click(screen.getByRole("button", { name: "Отменить" }));
    expect(api.bridge.cancelJob).toHaveBeenCalledWith("scan-active");
    act(() =>
      api.setState({
        busy: false,
        activeJobId: undefined,
        message: "Готово к работе",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("status", { name: "Выполняется операция" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText("Готово к работе")).not.toBeInTheDocument();
    vi.mocked(api.bridge.listDevices).mockRejectedValueOnce(
      Error("Не удалось обновить устройства"),
    );
    await user.click(screen.getByRole("button", { name: "Настройки" }));
    await user.click(screen.getByRole("tab", { name: "Устройства" }));
    await user.click(screen.getByRole("button", { name: "Обновить список" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось обновить устройства",
    );
  });

  it("undoes edits from the document toolbar and Ctrl+Z", async () => {
    const api = adapter([page("p1")]),
      user = userEvent.setup();
    render(<App bridge={api.bridge} />);
    const stage = await screen.findByRole("region", {
      name: "Предпросмотр сканирования",
    });
    const undo = within(stage).getByRole("button", {
      name: "Отменить действие",
    });
    expect(undo).toBeDisabled();
    expect(undo).toHaveAttribute("title", "Отменить действие (Ctrl+Z)");
    await user.click(
      screen.getByRole("button", { name: "Повернуть страницу на 90 градусов" }),
    );
    await waitFor(() => expect(undo).toBeEnabled());
    await user.click(undo);
    await waitFor(() =>
      expect(api.state.scanSession.pages[0]?.rotation).toBe(0),
    );
    await user.click(
      screen.getByRole("button", { name: "Повернуть страницу на 90 градусов" }),
    );
    await waitFor(() => expect(undo).toBeEnabled());
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() =>
      expect(api.state.scanSession.pages[0]?.rotation).toBe(0),
    );
    expect(undo).toBeDisabled();
  });

  it("keeps startup recovery failures visible and dismissible without restoring idle status messages", async () => {
    const api = adapter(),
      user = userEvent.setup();
    api.setState({
      recoverable: true,
      message:
        "Восстановление не завершено: освободите место и перезапустите приложение.",
    });
    render(<App bridge={api.bridge} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Восстановление не завершено",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Закрыть сообщение о восстановлении",
      }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    act(() => api.setState({ message: "Готово к работе" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Готово к работе")).not.toBeInTheDocument();
  });

  it("leaves native text undo alone and blocks document undo in dialogs, crop, busy and print views", async () => {
    const api = adapter([page("p1")]),
      user = userEvent.setup();
    render(<App bridge={api.bridge} />);
    const rotate = await screen.findByRole("button", {
      name: "Повернуть страницу на 90 градусов",
    });
    await user.click(rotate);
    const undo = screen.getByRole("button", { name: "Отменить действие" });
    await waitFor(() => expect(undo).toBeEnabled());
    const assertIgnored = (target: Element = document.body) => {
      const event = new KeyboardEvent("keydown", {
        key: "z",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      fireEvent(target, event);
      expect(event.defaultPrevented).toBe(false);
      expect(api.state.scanSession.pages[0]?.rotation).toBe(90);
    };
    const input = document.createElement("input");
    document.body.append(input);
    assertIgnored(input);
    input.remove();
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    editable.setAttribute("contenteditable", "true");
    document.body.append(editable);
    assertIgnored(editable);
    editable.remove();
    const redo = new KeyboardEvent("keydown", {
      key: "z",
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    fireEvent(document.body, redo);
    expect(redo.defaultPrevented).toBe(false);
    expect(api.state.scanSession.pages[0]?.rotation).toBe(90);
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    assertIgnored(screen.getByRole("dialog", { name: "Сохранить документ" }));
    await user.click(
      screen.getByRole("button", { name: "Закрыть: Сохранить документ" }),
    );
    await user.click(screen.getByRole("button", { name: "Обрезка" }));
    assertIgnored();
    await user.click(screen.getByRole("button", { name: "Отмена" }));
    act(() => api.setState({ busy: true }));
    assertIgnored();
    act(() => api.setState({ busy: false }));
    await user.click(screen.getByRole("button", { name: "Печать" }));
    assertIgnored();
    await user.click(screen.getByRole("button", { name: "Сканирование" }));
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() =>
      expect(api.state.scanSession.pages[0]?.rotation).toBe(0),
    );
  });

  it("opens a print file independently of an empty scan document, without starting hardware", async () => {
    const api = adapter(),
      user = userEvent.setup();
    render(<App bridge={api.bridge} />);
    await screen.findByText("Начните с первого листа");
    expect(api.bridge.startScan).not.toHaveBeenCalled();
    expect(api.bridge.previewScan).not.toHaveBeenCalled();
    expect(api.bridge.submitPrint).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Печать" }));
    await user.click(
      screen.getByRole("button", { name: "Открыть PDF или изображение" }),
    );
    await screen.findByLabelText("Лист печати 1 из 5");
    await waitFor(() => expect(api.bridge.getPrintPreview).toHaveBeenCalled());
    expect(api.state.scanSession.pages).toHaveLength(0);
    expect(
      screen.getByText("Отчёт.pdf", { selector: ".print-source span" }),
    ).toBeVisible();
    expect(screen.queryByLabelText(/Лоток/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Сканирование" }));
    expect(screen.getByText("Начните с первого листа")).toBeVisible();
    expect(api.state.printWorkspace?.source.kind).toBe("file");
  });

  it("retains scan controls across sections and passes append and replacement intent explicitly", async () => {
    const api = adapter([page("p1"), page("p2")]),
      user = userEvent.setup();
    render(<App bridge={api.bridge} />);
    const scanner = await screen.findByRole("complementary", {
      name: "Параметры сканирования",
    });
    await user.selectOptions(
      within(scanner).getByRole("combobox", { name: "Цвет" }),
      "color",
    );
    await user.selectOptions(
      within(scanner).getByRole("combobox", { name: "Разрешение" }),
      "600",
    );
    await user.click(screen.getByRole("button", { name: "Печать" }));
    await user.click(screen.getByRole("button", { name: "Сканирование" }));
    expect(
      within(scanner).getByRole("combobox", { name: "Разрешение" }),
    ).toHaveValue("600");
    await user.click(
      within(scanner).getByRole("button", { name: "Сканировать" }),
    );
    await waitFor(() =>
      expect(api.bridge.startScan).toHaveBeenCalledWith(
        expect.objectContaining({ source: "glass", dpi: 600, color: "color" }),
        { kind: "append" },
      ),
    );
    await user.click(screen.getByRole("button", { name: "Страница 2" }));
    await user.click(
      screen.getByRole("button", { name: "Действия со страницей" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Пересканировать вместо этой" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Сканировать замену" }),
    );
    await waitFor(() =>
      expect(api.bridge.startScan).toHaveBeenLastCalledWith(expect.anything(), {
        kind: "replace",
        pageId: "p2",
      }),
    );
  });

  it("dismisses scan dialogs on an outside click without committing a region or starting a replacement", async () => {
    const api = adapter([page("p1")]);
    const user = userEvent.setup();
    render(<App bridge={api.bridge} />);

    await user.click(await screen.findByRole("button", { name: "Просмотр" }));
    const region = await screen.findByRole("dialog", {
      name: "Область сканирования",
    });
    fireEvent.keyDown(
      within(region).getByRole("button", { name: "Угол области 1" }),
      { key: "ArrowRight" },
    );
    await user.click(region.parentElement!);
    await waitFor(() => expect(region).not.toBeInTheDocument());
    expect(
      screen.getByRole("combobox", { name: "Область сканирования" }),
    ).not.toHaveValue("custom");
    await user.click(
      screen.getByRole("button", { name: "Действия со страницей" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Пересканировать вместо этой" }),
    );
    const replacement = await screen.findByRole("dialog", {
      name: "Заменить страницу 1?",
    });
    await user.click(replacement.parentElement!);
    await waitFor(() => expect(replacement).not.toBeInTheDocument());
    expect(api.bridge.startScan).not.toHaveBeenCalled();
    expect(api.bridge.applyCommand).not.toHaveBeenCalled();
  });

  it("keeps crop coordinates on the original and changes only the selected page", async () => {
    const api = adapter([page("p1"), page("p2")]),
      user = userEvent.setup();
    render(<App bridge={api.bridge} />);
    await screen.findByRole("button", { name: "Страница 2" });
    await user.click(screen.getByRole("button", { name: "Страница 2" }));
    await user.click(
      screen.getByRole("button", { name: "Повернуть страницу на 90 градусов" }),
    );
    await waitFor(() =>
      expect(api.state.scanSession.pages[1]?.rotation).toBe(90),
    );
    await user.click(screen.getByRole("button", { name: "Обрезка" }));
    const corner = await screen.findByRole("button", {
      name: "Верхний левый угол",
    });
    for (let i = 0; i < 12; i++)
      fireEvent.keyDown(corner, { key: "ArrowRight", shiftKey: true });
    await user.click(screen.getByRole("button", { name: "Применить обрезку" }));
    await waitFor(() =>
      expect(api.state.scanSession.pages[1]?.perspective).toEqual([
        { x: 120, y: 0 },
        { x: 1200, y: 0 },
        { x: 1200, y: 1800 },
        { x: 0, y: 1800 },
      ]),
    );
    expect(api.state.scanSession.pages[0]).toEqual(page("p1"));
    expect(api.bridge.getPagePreview).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p2", rotation: 90 }),
      true,
      false,
    );
    await user.click(
      screen.getByRole("button", { name: "Действия со страницей" }),
    );
    await user.click(screen.getByRole("button", { name: "Удалить страницу" }));
    await waitFor(() =>
      expect(api.state.scanSession.pages.map((p) => p.id)).toEqual(["p1"]),
    );
    await user.click(screen.getByRole("button", { name: "Отменить действие" }));
    await waitFor(() =>
      expect(api.state.scanSession.pages[1]?.perspective?.[0].x).toBe(120),
    );
  });

  it("converts the low resolution preview region to millimetres for the next acquisition", async () => {
    const api = adapter(),
      user = userEvent.setup();
    render(<App bridge={api.bridge} />);
    const scanner = await screen.findByRole("complementary", {
      name: "Параметры сканирования",
    });
    await user.click(within(scanner).getByRole("button", { name: "Просмотр" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Область сканирования",
    });
    const corner = within(dialog).getByRole("button", {
      name: "Угол области 1",
    });
    for (let i = 0; i < 20; i++)
      fireEvent.keyDown(corner, { key: "ArrowRight" });
    const right = within(dialog).getByRole("button", {
      name: "Угол области 2",
    });
    for (let i = 0; i < 10; i++) fireEvent.keyDown(right, { key: "ArrowLeft" });
    await user.click(
      within(dialog).getByRole("button", { name: "Использовать область" }),
    );
    await user.click(
      within(scanner).getByRole("button", { name: "Сканировать" }),
    );
    await waitFor(() =>
      expect(api.bridge.startScan).toHaveBeenCalledWith(
        expect.objectContaining({
          regionMm: { x: 20, y: 0, width: 186, height: 297 },
        }),
        { kind: "append" },
      ),
    );
  });

  it("saves selected pages with the chosen format and compression through the native picker API", async () => {
    const api = adapter([page("p1"), page("p2")]),
      user = userEvent.setup();
    render(<App bridge={api.bridge} />);
    await screen.findByRole("button", { name: "Страница 2" });
    await user.click(screen.getByRole("button", { name: "Страница 2" }));
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    const dialog = screen.getByRole("dialog", { name: "Сохранить документ" });
    act(() => api.setState({ busy: true }));
    await user.click(dialog.parentElement!);
    expect(dialog).toBeVisible();
    act(() => api.setState({ busy: false }));
    await user.click(within(dialog).getByRole("radio", { name: "JPG" }));
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Сжатие" }),
      "none",
    );
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Страницы" }),
      "selected",
    );
    expect(
      within(dialog).getByText(
        /JPG сохраняется с максимальным качеством, с потерями/,
      ),
    ).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("button", { name: "Выбрать место и сохранить" }),
    );
    await waitFor(() =>
      expect(api.bridge.saveDocument).toHaveBeenCalledWith({
        format: "jpg",
        compression: "none",
        pages: ["p2"],
        separatePdfPages: false,
      }),
    );
    expect(api.state.scanSession.pages).toHaveLength(2);
  });

  it("preserves the export range across cancellation and errors, and reveals only a successful export", async () => {
    const api = adapter(["p1", "p2", "p3", "p4"].map(page));
    vi.mocked(api.bridge.saveDocument)
      .mockResolvedValueOnce({ status: "cancelled", files: [] })
      .mockResolvedValueOnce({
        status: "partial",
        files: ["Скан-001.jpg"],
        error: "Недостаточно места",
      })
      .mockResolvedValueOnce({
        status: "saved",
        files: ["Скан-001.jpg", "Скан-002.jpg", "Скан-003.jpg"],
      });
    const user = userEvent.setup();
    render(<App bridge={api.bridge} />);
    await screen.findByRole("button", { name: "Сохранить" });
    await user.keyboard("{Control>}s{/Control}");
    const dialog = within(
      screen.getByRole("dialog", { name: "Сохранить документ" }),
    );
    await user.click(dialog.getByRole("radio", { name: "JPG" }));
    await user.selectOptions(dialog.getByLabelText("Страницы"), "ranges");
    const input = dialog.getByLabelText("Диапазон страниц");
    await user.type(input, "5");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(dialog.getByRole("button", { name: /и сохранить/ })).toBeDisabled();
    expect(dialog.queryByRole("status")).toBeNull();
    await user.clear(input);
    await user.type(input, "4, 1–2, 1");
    expect(dialog.getByRole("status")).toHaveTextContent(
      "3 файла JPG · 3 стр.",
    );
    const submit = dialog.getByRole("button", {
      name: "Выбрать папку и сохранить",
    });
    await user.click(submit);
    expect(input).toHaveValue("4, 1–2, 1");
    expect(api.bridge.saveDocument).toHaveBeenLastCalledWith({
      format: "jpg",
      compression: "medium",
      pages: ["p1", "p2", "p4"],
      separatePdfPages: false,
    });
    expect(
      screen.queryByRole("button", { name: "Показать в папке" }),
    ).toBeNull();
    await user.click(submit);
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      /1 из 3.*Недостаточно места/,
    );
    await user.click(submit);
    await user.click(
      await screen.findByRole("button", { name: "Показать в папке" }),
    );
    expect(api.bridge.revealLastExport).toHaveBeenCalledOnce();
    await user.click(
      screen.getByRole("button", { name: "Скрыть результат сохранения" }),
    );
    expect(
      screen.queryByRole("button", { name: "Показать в папке" }),
    ).toBeNull();
  });

  it("validates ranges and copies, uses N-up fit, and labels spool submission accurately", async () => {
    const api = adapter(),
      user = userEvent.setup();
    render(<App bridge={api.bridge} />);
    await screen.findByText("Начните с первого листа");
    await user.click(screen.getByRole("button", { name: "Печать" }));
    await user.click(
      screen.getByRole("button", { name: "Открыть PDF или изображение" }),
    );
    const inspector = screen.getByRole("complementary", {
      name: "Параметры печати",
    });
    await waitFor(() =>
      expect(
        within(inspector).getByRole("button", { name: "Печатать" }),
      ).toBeEnabled(),
    );
    await user.selectOptions(
      within(inspector).getByRole("combobox", { name: "Страницы" }),
      "ranges",
    );
    const ranges = within(inspector).getByRole("textbox", {
      name: "Диапазон страниц",
    });
    await user.type(ranges, "6");
    expect(
      within(inspector).getByRole("button", { name: "Печатать" }),
    ).toBeDisabled();
    await user.clear(ranges);
    await user.type(ranges, "1,3-5");
    const copies = within(inspector).getByRole("spinbutton", { name: "Копии" });
    fireEvent.change(copies, { target: { value: "0" } });
    expect(
      within(inspector).getByRole("button", { name: "Печатать" }),
    ).toBeDisabled();
    fireEvent.change(copies, { target: { value: "2" } });
    await user.click(within(inspector).getByText("Дополнительные параметры"));
    await user.selectOptions(
      within(inspector).getByRole("combobox", { name: "Страниц на стороне" }),
      "4",
    );
    expect(
      within(inspector).getByRole("combobox", { name: "Масштаб" }),
    ).toBeDisabled();
    await waitFor(() =>
      expect(
        within(inspector).getByRole("button", { name: "Печатать" }),
      ).toBeEnabled(),
    );
    await user.click(
      within(inspector).getByRole("button", { name: "Печатать" }),
    );
    await screen.findByText("Задание отправлено в очередь");
    expect(api.bridge.updatePrintSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({
        copies: 2,
        pagesPerSide: 4,
        scale: "fit",
        pageSelection: { kind: "ranges", value: "1,3-5" },
      }),
      "file-print",
    );
    expect(api.bridge.submitPrint).toHaveBeenCalledTimes(1);
    expect(api.bridge.continueDuplex).not.toHaveBeenCalled();
  });

  it("lets the user abandon an unconfirmed second duplex pass without replay or restart", async () => {
    const api = adapter([page("p1"), page("p2")]),
      user = userEvent.setup();
    vi.mocked(api.bridge.submitPrint).mockResolvedValue({
      id: "duplex-error",
      status: "awaiting-reload",
      jobIds: [],
      instruction: "Переложите стопку",
    });
    vi.mocked(api.bridge.continueDuplex).mockRejectedValue(
      Error("Связь потеряна"),
    );
    render(<App bridge={api.bridge} />);
    await screen.findByRole("button", { name: "Печатать документ" });
    await user.click(screen.getByRole("button", { name: "Печатать документ" }));
    const inspector = screen.getByRole("complementary", {
      name: "Параметры печати",
    });
    await waitFor(() =>
      expect(
        within(inspector).getByRole("button", { name: "Печатать" }),
      ).toBeEnabled(),
    );
    await user.click(
      within(inspector).getByRole("button", { name: "Печатать" }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: "Листы переложены — продолжить",
      }),
    );
    await screen.findByText("Связь потеряна");
    expect(
      screen.getByRole("button", { name: "Листы переложены — продолжить" }),
    ).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Закрыть задание" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Открыть PDF или изображение" }),
      ).toBeEnabled(),
    );
    expect(api.bridge.continueDuplex).toHaveBeenCalledTimes(1);
    expect(api.bridge.abandonDuplex).toHaveBeenCalledWith("duplex-error");
  });

  it("continues manual duplex only after the explicit reload action and keeps errors readable", async () => {
    const api = adapter([page("p1"), page("p2")]),
      user = userEvent.setup();
    vi.mocked(api.bridge.submitPrint).mockResolvedValue({
      id: "duplex",
      status: "awaiting-reload",
      jobIds: [9],
      instruction: "Положите стопку согласно проверенной настройке принтера.",
    });
    render(<App bridge={api.bridge} />);
    await screen.findByRole("button", { name: "Печатать документ" });
    await user.click(screen.getByRole("button", { name: "Печатать документ" }));
    const inspector = screen.getByRole("complementary", {
      name: "Параметры печати",
    });
    await waitFor(() =>
      expect(
        within(inspector).getByRole("button", { name: "Печатать" }),
      ).toBeEnabled(),
    );
    await user.click(
      within(inspector).getByRole("button", { name: "Печатать" }),
    );
    await screen.findByText("Переложите напечатанные листы");
    expect(api.bridge.continueDuplex).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Сканирование" }));
    await user.click(screen.getByRole("button", { name: "Печать" }));
    expect(screen.getByText("Переложите напечатанные листы")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Листы переложены — продолжить" }),
    );
    await waitFor(() =>
      expect(api.bridge.continueDuplex).toHaveBeenCalledWith("duplex"),
    );
    await screen.findByText("Задание отправлено в очередь");
    act(() =>
      api.setState({
        busy: true,
        activeJobId: "scan-cancel",
        message: "Сканирование…",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Отменить" }));
    await waitFor(() =>
      expect(api.bridge.cancelJob).toHaveBeenCalledWith("scan-cancel"),
    );
  });

  it("supports keyboard crop handles and reports a blocked duplex operation without claiming a print", async () => {
    const api = adapter([page("p1")]),
      user = userEvent.setup();
    vi.mocked(api.bridge.submitPrint).mockRejectedValue(
      new Error(
        "Error invoking remote method 'printer:submitPrint': Error: Сначала проверьте переворот листов для этого принтера.",
      ),
    );
    render(<App bridge={api.bridge} />);
    await screen.findByRole("button", { name: "Обрезка" });
    await user.click(screen.getByRole("button", { name: "Обрезка" }));
    const edge = await screen.findByRole("button", {
      name: "Верхний левый угол",
    });
    edge.focus();
    await user.keyboard("{ArrowRight}{Shift>}{ArrowRight}{/Shift}");
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Применить обрезку" }));
    expect(api.state.scanSession.pages[0]?.perspective?.[0].x).toBe(11);
    await user.click(screen.getByRole("button", { name: "Печатать документ" }));
    const inspector = screen.getByRole("complementary", {
      name: "Параметры печати",
    });
    await user.selectOptions(
      within(inspector).getByRole("combobox", { name: "Стороны" }),
      "manual-duplex",
    );
    await waitFor(() =>
      expect(
        within(inspector).getByRole("button", { name: "Печатать" }),
      ).toBeEnabled(),
    );
    await user.click(
      within(inspector).getByRole("button", { name: "Печатать" }),
    );
    await screen.findByText(
      "Сначала проверьте переворот листов для этого принтера.",
    );
    expect(
      screen.queryByText("Задание отправлено в очередь"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/printer:submitPrint/)).not.toBeInTheDocument();
  });
});

it("switches the workspace language accessibly and restores the saved selection", async () => {
  let language: "ru" | "en" = "ru";
  const setLanguage = vi.fn(async (next: typeof language) => {
    language = next;
  });
  vi.stubGlobal("printerPreferences", { getLanguage: async () => language, setLanguage });
  const api = adapter();
  const user = userEvent.setup();
  const firstView = render(<App bridge={api.bridge} />);

  await user.click(await screen.findByRole("button", { name: "Настройки" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Язык интерфейса" }), "en");
  expect(await screen.findByRole("combobox", { name: "Interface language" })).toHaveValue("en");
  expect(document.documentElement.lang).toBe("en");
  await user.click(screen.getByRole("button", { name: "Close: Settings" }));
  expect(await screen.findByRole("heading", { name: "Scan" })).toBeVisible();
  expect(setLanguage).toHaveBeenCalledWith("en");

  firstView.unmount();
  render(<App bridge={api.bridge} />);
  expect(await screen.findByRole("button", { name: "Settings" })).toBeVisible();
});
