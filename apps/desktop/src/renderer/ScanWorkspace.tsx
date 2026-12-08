import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ChevronDown,
  Crop,
  Eye,
  FileImage,
  Layers,
  LoaderCircle,
  MoveDown,
  MoveUp,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  RotateCw,
  Ruler,
  ScanLine,
  Save,
  Search,
  Settings2,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import type {
  CropRect,
  DeviceCatalog,
  DocumentSession,
  Page,
  PreviewAsset,
  PrinterBridge,
  ScanPreview,
  ScanSettings,
  PerspectiveQuad,
} from "@printer/contracts";
import {
  defaultScanSettings,
  scanAreasFor,
  scanResolutions,
} from "@printer/contracts";
import { cropToQuad, physicalSize } from "@printer/document-core";
import type { CommandAction, RunAction } from "./App";
import {
  Button,
  ChoiceOption,
  Field,
  Modal,
  PaperIllustration,
} from "./components";
import { PreviewControls } from "./PreviewControls";
import { CropEditor } from "./CropEditor";
import { ScanRegionEditor } from "./ScanRegionEditor";
import { useInspector } from "./useInspector";
import "./styles/scan-area.css";

function fullRect(page: Page): CropRect {
  return { x: 0, y: 0, width: page.widthPx, height: page.heightPx };
}
export function ScanWorkspace({
  bridge,
  session,
  devices,
  initialSettings,
  discoveringDevices = false,
  discoveryError,
  busy,
  active = true,
  onSave,
  run,
  command,
}: {
  bridge: PrinterBridge;
  session: DocumentSession;
  devices: DeviceCatalog;
  initialSettings?: ScanSettings;
  discoveringDevices?: boolean;
  discoveryError?: string;
  busy: boolean;
  active?: boolean;
  onSave: () => void;
  run: RunAction;
  command: CommandAction;
}) {
  const [settings, setSettings] = useState<ScanSettings>(
    () => initialSettings ?? defaultScanSettings(devices.scanners[0]),
  );
  const [crop, setCrop] = useState(false),
    [quad, setQuad] = useState<PerspectiveQuad>(
      cropToQuad({ x: 0, y: 0, width: 1, height: 1 }),
    );
  const [loaded, setLoaded] = useState<{
      key: string;
      sessionId: string;
      page: Page;
      original: boolean;
      asset: PreviewAsset;
    } | null>(null),
    [previewError, setPreviewError] = useState(false);
  const display = useRef<HTMLDivElement>(null);
  const [fitWidth, setFitWidth] = useState(false);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [region, setRegion] = useState<{
    open: boolean;
    info: ScanPreview;
    asset: PreviewAsset;
  } | null>(null);
  const [replace, setReplace] = useState(false),
    [more, setMore] = useState(false);
  const inspector = useInspector();
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!more) return;
    const dismiss = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setMore(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [more]);
  const [pagesCollapsed, setPagesCollapsed] = useState(false);
  const page =
    session.pages.find((p) => p.id === session.selectedPageId) ??
    session.pages[0];
  const index = page ? session.pages.findIndex((p) => p.id === page.id) : -1;
  const canUseShortcuts =
    active && !busy && !crop && !region?.open && !replace && !more;
  const undoEnabled =
    active &&
    !busy &&
    !crop &&
    !region?.open &&
    !replace &&
    session.history.length > 0;
  useEffect(() => {
    if (!canUseShortcuts) return;
    const shortcut = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        !event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.repeat
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
        )
      )
        return;
      if (page && (event.code === "KeyS" || event.key.toLowerCase() === "s")) {
        event.preventDefault();
        onSave();
      } else if (
        undoEnabled &&
        (event.code === "KeyZ" || event.key.toLowerCase() === "z")
      ) {
        event.preventDefault();
        void command({ type: "undo" });
      }
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [canUseShortcuts, undoEnabled, page, command, onSave]);
  const scanner = devices.scanners.find((s) => s.id === settings.scannerId);
  useEffect(() => {
    if (
      !devices.scanners.some((s) => s.id === settings.scannerId) &&
      devices.scanners.length
    ) {
      const first =
        devices.scanners.find((s) => s.id === initialSettings?.scannerId) ??
        devices.scanners[0]!;
      setSettings((current) => ({
        ...defaultScanSettings(first),
        color: current.color,
      }));
    }
  }, [devices.scanners, settings.scannerId, initialSettings?.scannerId]);
  useEffect(() => {
    setCrop(false);
    setMore(false);
    setQuad(
      page
        ? (page.perspective ?? cropToQuad(page.crop ?? fullRect(page)))
        : cropToQuad({ x: 0, y: 0, width: 1, height: 1 }),
    );
  }, [page?.id]);
  useEffect(() => setFitWidth(false), [session.id]);
  // State broadcasts clone page objects even if the image has not changed.
  const previewKey = JSON.stringify([session.id, page, crop]);
  const current = loaded?.key === previewKey;
  const displayedIndex = current
    ? index
    : session.pages.findIndex((p) => p.id === loaded?.page.id);
  // Keep the last decoded sheet in view while its replacement is being prepared.
  // The crop editor requires the original pixels for the exact selected page.
  const preview =
    loaded &&
    loaded.sessionId === session.id &&
    displayedIndex >= 0 &&
    (current || (!crop && !loaded.original))
      ? loaded
      : null;
  const switchingSheets = !!preview && preview.page.id !== page?.id;
  const detail = fitWidth && !crop;
  useLayoutEffect(() => {
    if (display.current) display.current.scrollTop = 0;
  }, [preview?.page.id, detail]);
  useEffect(() => {
    if (!page) {
      setLoaded(null);
      return;
    }
    let live = true;
    setPreviewError(false);
    void bridge
      .getPagePreview(page, crop, detail)
      .then(async (asset) => {
        if (!live) return;
        if (!crop) {
          const image = new Image();
          image.src = asset.url;
          await image.decode();
        }
        if (live)
          setLoaded({
            key: previewKey,
            sessionId: session.id,
            page,
            original: crop,
            asset,
          });
      })
      .catch(() => {
        if (live) {
          setLoaded(null);
          setPreviewError(true);
        }
      });
    return () => {
      live = false;
    };
  }, [bridge, previewKey, detail, previewAttempt]);
  const selectScanner = (id: string) => {
    const device = devices.scanners.find((s) => s.id === id);
    if (device)
      setSettings((current) => ({
        ...defaultScanSettings(device),
        color: current.color,
      }));
  };
  const closeRegion = useCallback(
      () => setRegion((value) => value && { ...value, open: false }),
      [],
    ),
    closeReplace = useCallback(() => setReplace(false), []);
  const previewRegion = () =>
    run("Предпросмотр со стекла…", async () => {
      const info = await bridge.previewScan({
        ...settings,
        pageSize: "full",
        regionMm: undefined,
      });
      const asset = await bridge.getPagePreview(
        {
          id: `preview-${info.assetId}`,
          assetId: info.assetId,
          kind: "image",
          widthPx: info.widthPx,
          heightPx: info.heightPx,
          dpiX: (info.widthPx / info.widthMm) * 25.4,
          dpiY: (info.heightPx / info.heightMm) * 25.4,
          rotation: 0,
        },
        true,
      );
      setRegion({ open: true, info, asset });
    });
  const beginCrop = () => {
    if (!page) return;
    setQuad(page.perspective ?? cropToQuad(page.crop ?? fullRect(page)));
    setCrop(true);
    setMore(false);
  };
  const dpiChoices = scanResolutions(scanner, settings.source);
  const canScan =
    scanner?.sources.includes(settings.source) &&
    dpiChoices.includes(settings.dpi);
  const scanAreas = scanAreasFor(scanner, settings.source);
  const selectedArea =
    scanAreas.find((area) => area.id === settings.pageSize) ?? scanAreas[0]!;
  const hideRail = pagesCollapsed || !page;
  const emptyWithoutScanner = !page && !devices.scanners.length;
  const settingsButton = (
    <Button
      icon={Settings2}
      className="inspector-toggle"
      aria-label="Параметры сканирования"
      aria-controls="scan-settings"
      aria-expanded={inspector.open}
      onClick={inspector.show}
    >
      {page ? "Параметры" : "Параметры сканирования"}
    </Button>
  );
  const findScanner = (
    <Button
      icon={Search}
      disabled={busy || discoveringDevices}
      onClick={() => void run("Поиск устройств…", () => bridge.listDevices())}
    >
      Найти сканер
    </Button>
  );
  return (
    <div
      className={`workspace scan-workspace ${inspector.open ? "inspector-open" : ""} ${hideRail ? "pages-collapsed" : ""} ${emptyWithoutScanner ? "stage-only" : ""}`}
    >
      <div className="page-rail-frame" inert={hideRail} aria-hidden={hideRail}>
        <aside
          id="scan-pages"
          className="page-rail"
          aria-label="Страницы сканирования"
        >
          <div className="rail-heading">
            Страницы <span>{session.pages.length}</span>
          </div>
          <div className="thumbnail-list">
            {session.pages.map((item, i) => (
              <PageThumbnail
                key={item.id}
                bridge={bridge}
                page={item}
                number={i + 1}
                selected={item.id === page?.id}
                visible={active && !hideRail}
                disabled={busy || crop}
                onSelect={() =>
                  void command({ type: "select", pageId: item.id })
                }
              />
            ))}
          </div>
        </aside>
      </div>
      <section
        className="document-stage"
        aria-label="Предпросмотр сканирования"
      >
        <div
          className="document-toolbar"
          hidden={!page && !session.history.length}
        >
          <div className="toolbar-group">
            <Button
              icon={pagesCollapsed ? PanelLeftOpen : PanelLeftClose}
              hidden={!page}
              aria-label={
                pagesCollapsed ? "Показать страницы" : "Скрыть страницы"
              }
              title={pagesCollapsed ? "Показать страницы" : "Скрыть страницы"}
              aria-expanded={!pagesCollapsed}
              aria-controls="scan-pages"
              onClick={() => setPagesCollapsed(!pagesCollapsed)}
            />
            <Button
              icon={Undo2}
              aria-label="Отменить действие"
              title="Отменить действие (Ctrl+Z)"
              aria-keyshortcuts="Control+Z"
              disabled={!undoEnabled}
              onClick={() => void command({ type: "undo" })}
            />
            <Button
              icon={Crop}
              aria-pressed={crop}
              disabled={
                busy || !page || crop || switchingSheets || page.kind === "pdf"
              }
              title={
                page?.kind === "pdf"
                  ? "Обрезка доступна для сканов и изображений. В PDF можно менять поворот и порядок страниц."
                  : undefined
              }
              onClick={beginCrop}
            >
              Обрезка
            </Button>
            <Button
              icon={RotateCw}
              aria-label="Повернуть страницу на 90 градусов"
              disabled={busy || !page || crop || switchingSheets}
              onClick={() =>
                page &&
                void command({ type: "rotate", pageId: page.id, degrees: 90 })
              }
            />
            <div
              className="page-menu-anchor"
              ref={menu}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget))
                  setMore(false);
              }}
              onKeyDown={(event) => {
                if (more && event.key === "Escape") {
                  event.preventDefault();
                  setMore(false);
                  menu.current?.querySelector("button")?.focus();
                }
              }}
            >
              <Button
                icon={ChevronDown}
                aria-label="Действия со страницей"
                aria-expanded={more}
                disabled={busy || !page || crop || switchingSheets}
                onClick={() => setMore(!more)}
              />
              {page && (
                <div className="page-menu" inert={!more} aria-hidden={!more}>
                  <Button
                    icon={RefreshCw}
                    disabled={!canScan}
                    onClick={() => {
                      setMore(false);
                      setReplace(true);
                    }}
                  >
                    Пересканировать вместо этой
                  </Button>
                  <Button
                    icon={MoveUp}
                    disabled={index <= 0}
                    onClick={() => {
                      setMore(false);
                      void command({
                        type: "move",
                        pageId: page.id,
                        toIndex: index - 1,
                      });
                    }}
                  >
                    Переместить выше
                  </Button>
                  <Button
                    icon={MoveDown}
                    disabled={index >= session.pages.length - 1}
                    onClick={() => {
                      setMore(false);
                      void command({
                        type: "move",
                        pageId: page.id,
                        toIndex: index + 1,
                      });
                    }}
                  >
                    Переместить ниже
                  </Button>
                  <Button
                    icon={Trash2}
                    className="danger-text"
                    onClick={() => {
                      setMore(false);
                      void command({ type: "delete", pageId: page.id });
                    }}
                  >
                    Удалить страницу
                  </Button>
                </div>
              )}
            </div>
          </div>
          <div className="toolbar-group">{page && settingsButton}</div>
        </div>
        {!page ? (
          <div className="empty-state">
            <PaperIllustration
              icon={
                scanner ? ScanLine : discoveringDevices ? LoaderCircle : Search
              }
              loading={!scanner && discoveringDevices}
            />
            {scanner ? (
              <>
                <h2>Начните с первого листа</h2>
                <p>
                  {settings.source === "adf"
                    ? "Положите листы в автоподатчик в нужном порядке."
                    : "Положите оригинал на стекло сканера лицевой стороной вниз."}
                </p>
                {settingsButton}
              </>
            ) : discoveringDevices ? (
              <h2 aria-live="polite">Ищем сканер…</h2>
            ) : (
              <>
                <h2>
                  {discoveryError
                    ? "Поиск устройств не удался"
                    : "Подключите сканер"}
                </h2>
                <p>
                  {discoveryError ||
                    "Включите устройство и проверьте его подключение к компьютеру."}
                </p>
                {findScanner}
              </>
            )}
          </div>
        ) : (
          <>
            <div
              ref={display}
              aria-busy={!current && !previewError}
              className={`page-display ${crop ? "is-cropping" : fitWidth ? "fit-width" : ""}`}
              role={detail ? "region" : undefined}
              aria-label={detail ? "Увеличенная страница" : undefined}
              tabIndex={detail ? 0 : undefined}
            >
              {preview ? (
                crop ? (
                  <CropEditor
                    url={preview.asset.url}
                    width={page.widthPx}
                    height={page.heightPx}
                    rect={page.crop ?? fullRect(page)}
                    onChange={() => {}}
                    quad={quad}
                    onQuadChange={setQuad}
                  />
                ) : (
                  <img
                    className="page-image"
                    src={preview.asset.url}
                    alt={`Страница ${displayedIndex + 1}`}
                  />
                )
              ) : (
                <div className="empty-small">
                  <FileImage size={30} />
                  <p>
                    {previewError
                      ? "Не удалось показать страницу"
                      : "Подготовка страницы…"}
                  </p>
                  {previewError && (
                    <Button
                      icon={RefreshCw}
                      onClick={() => setPreviewAttempt((value) => value + 1)}
                    >
                      Повторить
                    </Button>
                  )}
                </div>
              )}
            </div>
            {crop ? (
              <div className="page-caption">
                Перемещайте углы по границам листа
              </div>
            ) : (
              <div className="scan-preview-footer">
                <PageDimensions page={preview?.page ?? page} />
                <PreviewControls
                  key={session.id}
                  unit="page"
                  page={index + 1}
                  count={session.pages.length}
                  onPage={(number) => {
                    const target = session.pages[number - 1];
                    if (target)
                      void command({ type: "select", pageId: target.id });
                  }}
                  fitWidth={fitWidth}
                  onToggleWidth={() => setFitWidth((value) => !value)}
                  hasPreview={!!preview}
                  disabled={busy}
                />
                <Button
                  icon={Save}
                  className="primary"
                  disabled={busy}
                  title="Сохранить документ (Ctrl+S)"
                  aria-keyshortcuts="Control+S"
                  onClick={onSave}
                >
                  Сохранить
                </Button>
              </div>
            )}
            {crop && (
              <div className="crop-bottom-actions">
                <Button disabled={busy} onClick={() => setCrop(false)}>
                  Отмена
                </Button>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run("Восстановление границ…", async () => {
                      await bridge.applyCommand({
                        type: "crop",
                        pageId: page.id,
                        rect: undefined,
                      });
                      setCrop(false);
                    })
                  }
                >
                  Сбросить обрезку
                </Button>
                <Button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    void run("Применение обрезки…", async () => {
                      await bridge.applyCommand({
                        type: "perspective",
                        pageId: page.id,
                        quad,
                      });
                      setCrop(false);
                    })
                  }
                >
                  Применить обрезку
                </Button>
              </div>
            )}
          </>
        )}
      </section>
      <aside
        id="scan-settings"
        ref={inspector.panel}
        onKeyDown={inspector.onKeyDown}
        className="inspector"
        aria-label="Параметры сканирования"
        hidden={emptyWithoutScanner}
      >
        <div className="inspector-heading">
          <h2>Параметры сканирования</h2>
          <Button
            icon={X}
            className="inspector-toggle"
            aria-label="Закрыть параметры сканирования"
            onClick={inspector.close}
          />
        </div>
        {!scanner && page && (
          <div className="scanner-availability">
            {discoveringDevices ? (
              <div role="status">
                <LoaderCircle size={16} className="spin" />
                Ищем сканер…
              </div>
            ) : (
              <>
                <div>
                  <Search size={16} />
                  {discoveryError
                    ? "Поиск устройств не удался"
                    : "Сканер не найден"}
                </div>
                <p>
                  {discoveryError ||
                    "Чтобы добавить новый скан, включите устройство и проверьте подключение."}
                </p>
                {findScanner}
              </>
            )}
          </div>
        )}
        <fieldset disabled={busy} className="fields" hidden={!scanner}>
          <Field label="Сканер">
            <select
              value={settings.scannerId}
              onChange={(event) => selectScanner(event.target.value)}
            >
              {!devices.scanners.length && (
                <option value="">Сканер не найден</option>
              )}
              {devices.scanners.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name} · {device.driver.toUpperCase()}
                </option>
              ))}
            </select>
          </Field>
          <fieldset className="choice-field">
            <legend>Источник</legend>
            <div className="choice-grid source-options">
              {(
                [
                  ["glass", "Стекло", ScanLine],
                  ["adf", "Автоподатчик", Layers],
                ] as const
              ).map(([source, label, icon]) => (
                <ChoiceOption
                  key={source}
                  group="scan-source"
                  value={source}
                  label={label}
                  icon={icon}
                  checked={settings.source === source}
                  disabled={!scanner?.sources.includes(source)}
                  onSelect={() =>
                    setSettings({
                      ...defaultScanSettings(scanner, source, settings.dpi),
                      color: settings.color,
                    })
                  }
                />
              ))}
            </div>
          </fieldset>
          <Field label="Область сканирования">
            <select
              value={settings.regionMm ? "custom" : selectedArea.id}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  pageSize: event.target.value,
                  regionMm: undefined,
                })
              }
            >
              {scanAreas.map((area) => (
                <option key={area.id} value={area.id}>
                  {area.name} · {Number(area.widthMm.toFixed(1))} ×{" "}
                  {Number(area.heightMm.toFixed(1))} мм
                </option>
              ))}
              {settings.regionMm && (
                <option value="custom">
                  Выбранная область ·{" "}
                  {Number(settings.regionMm.width.toFixed(1))} ×{" "}
                  {Number(settings.regionMm.height.toFixed(1))} мм
                </option>
              )}
            </select>
          </Field>
          <Field label="Цвет">
            <select
              value={settings.color}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  color: event.target.value as ScanSettings["color"],
                })
              }
            >
              <option value="gray">Оттенки серого</option>
              <option value="color">Цветной</option>
              <option value="bw">Чёрно-белый</option>
            </select>
          </Field>
          <Field label="Разрешение">
            <select
              value={settings.dpi}
              onChange={(event) =>
                setSettings({ ...settings, dpi: Number(event.target.value) })
              }
            >
              {dpiChoices.map((dpi) => (
                <option key={dpi} value={dpi}>
                  {dpi} DPI
                </option>
              ))}
              {!dpiChoices.length && (
                <option value={settings.dpi}>Нет доступных разрешений</option>
              )}
            </select>
          </Field>
          {settings.source === "adf" && (
            <p className="info-note">
              Автоподатчик сканирует одну сторону. Подача на устройстве ещё не
              проверена.
            </p>
          )}
        </fieldset>
        <div className="inspector-primary" hidden={!scanner}>
          <div className="scan-actions">
            <Button
              icon={Eye}
              disabled={
                busy ||
                !canScan ||
                !scanner ||
                settings.source !== "glass" ||
                scanner.regionMode === "unsupported" ||
                !scanner.scanAreas?.some((area) => area.id === "full")
              }
              title="Предпросмотр всей области сканера"
              onClick={() => void previewRegion()}
            >
              Просмотр
            </Button>
            <Button
              icon={ScanLine}
              className="primary"
              disabled={busy || !canScan}
              onClick={() =>
                void run("Сканирование…", () =>
                  bridge.startScan(settings, { kind: "append" }),
                )
              }
            >
              Сканировать
            </Button>
          </div>
        </div>
      </aside>
      {inspector.open && !emptyWithoutScanner && (
        <div
          className="inspector-backdrop"
          aria-hidden="true"
          onClick={inspector.close}
        />
      )}
      {region && (
        <Modal
          title="Область сканирования"
          open={region.open}
          onClose={closeRegion}
          wide
        >
          <RegionForm
            {...region}
            existing={
              settings.regionMm ?? {
                x: 0,
                y: 0,
                width: selectedArea.widthMm,
                height: selectedArea.heightMm,
              }
            }
            close={closeRegion}
            onApply={(regionMm) => {
              setSettings({ ...settings, pageSize: "full", regionMm });
              closeRegion();
            }}
          />
        </Modal>
      )}
      {page && (
        <Modal
          open={replace}
          title={`Заменить страницу ${index + 1}?`}
          onClose={closeReplace}
        >
          <p className="muted">
            Положите новый лист на сканер. Он займёт то же место в документе.
            При отмене текущая страница останется.
          </p>
          <div className="dialog-actions">
            <Button onClick={closeReplace}>Отмена</Button>
            <Button
              icon={RefreshCw}
              className="primary"
              disabled={busy || !canScan}
              onClick={() =>
                void run("Повторное сканирование…", async () => {
                  setReplace(false);
                  await bridge.startScan(settings, {
                    kind: "replace",
                    pageId: page.id,
                  });
                })
              }
            >
              Сканировать замену
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function PageDimensions({ page }: { page: Page }) {
  let size;
  try {
    size = physicalSize(page);
  } catch {
    // An older recovery file can contain incomplete source geometry.
    return (
      <span className="single-page-label">Размер страницы неизвестен</span>
    );
  }
  const { widthPt, heightPt } = size;
  const mm = (points: number) => Math.round((points * 25.4) / 72);
  return (
    <div
      className="page-dimensions"
      title={`Исходная страница · ${page.widthPx} × ${page.heightPx} ${page.kind === "pdf" ? "пт" : "px"}`}
    >
      <Ruler size={18} aria-hidden="true" />
      <div>
        <strong>
          {mm(widthPt)} × {mm(heightPt)} мм
        </strong>
        <span>
          {page.kind === "pdf" ? "PDF" : `${Math.round(page.dpiX)} DPI`}
          {page.rotation > 0 && ` · ${page.rotation}°`}
        </span>
      </div>
    </div>
  );
}

function PageThumbnail({
  bridge,
  page,
  number,
  selected,
  visible,
  disabled,
  onSelect,
}: {
  bridge: PrinterBridge;
  page: Page;
  number: number;
  selected: boolean;
  visible: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const [url, setUrl] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (visible && selected) {
      const options = {
        block: "nearest",
        inline: "nearest",
        container: "nearest",
      } as const;
      button.current?.scrollIntoView?.(options);
    }
  }, [visible, selected, number]);
  useEffect(() => {
    let live = true;
    setUrl("");
    const load = () => {
      void bridge
        .getPagePreview(page)
        .then((asset) => {
          if (live) setUrl(asset.url);
        })
        .catch(() => {});
    };
    let observer: IntersectionObserver | undefined;
    if (button.current && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (live && entries.some((entry) => entry.isIntersecting)) {
            observer?.disconnect();
            load();
          }
        },
        { root: button.current.parentElement, rootMargin: "100px" },
      );
      observer.observe(button.current);
    } else load();
    return () => {
      live = false;
      observer?.disconnect();
    };
  }, [
    bridge,
    page.assetId,
    page.rotation,
    JSON.stringify(page.crop),
    JSON.stringify(page.perspective),
  ]);
  return (
    <button
      type="button"
      className="thumbnail"
      ref={button}
      aria-label={`Страница ${number}`}
      aria-pressed={selected}
      disabled={disabled}
      onClick={onSelect}
    >
      <span className="thumbnail-paper">
        {url ? (
          <img src={url} alt="" loading="lazy" />
        ) : (
          <FileImage size={22} />
        )}
      </span>
      <span className="thumbnail-label">{number}</span>
      {selected && <span className="thumbnail-selected" />}
    </button>
  );
}
function RegionForm({
  info,
  asset,
  existing,
  close,
  onApply,
}: {
  info: ScanPreview;
  asset: PreviewAsset;
  existing?: CropRect;
  close: () => void;
  onApply: (rect: CropRect) => void;
}) {
  const full = { x: 0, y: 0, width: info.widthMm, height: info.heightMm };
  const [rect, setRect] = useState<CropRect>(() => {
    if (!existing) return full;
    const x = Math.max(0, Math.min(existing.x, info.widthMm - 1));
    const y = Math.max(0, Math.min(existing.y, info.heightMm - 1));
    return {
      x,
      y,
      width: Math.max(1, Math.min(existing.width, info.widthMm - x)),
      height: Math.max(1, Math.min(existing.height, info.heightMm - y)),
    };
  });
  return (
    <div className="scan-region-dialog">
      <ScanRegionEditor
        url={asset.url}
        widthMm={info.widthMm}
        heightMm={info.heightMm}
        rect={rect}
        onChange={setRect}
      />
      <div className="region-caption">
        {Number(rect.width.toFixed(1))} × {Number(rect.height.toFixed(1))} мм
      </div>
      <div className="dialog-actions">
        <Button onClick={close}>Отмена</Button>
        <Button onClick={() => setRect(full)}>Вся область</Button>
        <Button className="primary" onClick={() => onApply(rect)}>
          Использовать область
        </Button>
      </div>
    </div>
  );
}
