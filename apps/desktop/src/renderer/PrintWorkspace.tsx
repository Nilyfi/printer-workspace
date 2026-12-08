import { useI18n } from "./i18n";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Check,
  FileText,
  LoaderCircle,
  Printer,
  RefreshCw,
  Settings2,
  X,
} from "lucide-react";
import type {
  DeviceCatalog,
  PrinterBridge,
  PrintSettings,
  PrintSubmission,
  PrintWorkspace as PrintWorkspaceModel,
} from "@printer/contracts";
import { defaultPrintSettings } from "@printer/contracts";
import { resolvePrintSelection } from "@printer/document-core";
import type { RunAction } from "./App";
import { Button, Field, PaperIllustration } from "./components";
import { PdfPreview } from "./PdfPreview";
import { PrintPreviewFooter } from "./PrintPreviewFooter";
import { useInspector } from "./useInspector";

export function PrintWorkspace({
  bridge,
  workspace,
  devices,
  busy,
  run,
  submission,
  onSubmission,
  openFileButton,
}: {
  bridge: PrinterBridge;
  workspace: PrintWorkspaceModel | null;
  devices: DeviceCatalog;
  busy: boolean;
  run: RunAction;
  submission: PrintSubmission | null;
  onSubmission: (submission: PrintSubmission | null) => void;
  openFileButton?: ReactNode;
}) {
  const { language, t } = useI18n();
  const preferredPrinter =
    devices.printers.find((p) => p.isDefault) ?? devices.printers[0];
  const [settings, setSettings] = useState<PrintSettings>(
    () => workspace?.settings ?? defaultPrintSettings(preferredPrinter),
  );
  const inspector = useInspector();
  const [preview, setPreview] = useState<{
    url: string;
    pageCount: number;
    renderedPage?: number;
  } | null>(null);
  const [previewPage, setPreviewPage] = useState(1),
    [previewBusy, setPreviewBusy] = useState(false),
    [previewError, setPreviewError] = useState("");
  const [renderBusy, setRenderBusy] = useState(false);
  const [fitWidth, setFitWidth] = useState(false);
  const [previewVersion, setPreviewVersion] = useState(0);
  const [continuationFailed, setContinuationFailed] = useState(false);
  useEffect(() => setContinuationFailed(false), [submission?.id]);
  const generation = useRef(0),
    singlePageScale = useRef<PrintSettings["scale"]>("fit");
  const printer = devices.printers.find((p) => p.id === settings.printerId);
  useEffect(() => {
    setSettings(workspace?.settings ?? defaultPrintSettings(preferredPrinter));
    setPreviewPage(1);
    setPreview(null);
    setFitWidth(false);
  }, [workspace?.id]);
  useEffect(() => {
    if (!settings.printerId && preferredPrinter)
      setSettings(defaultPrintSettings(preferredPrinter));
  }, [preferredPrinter?.id, settings.printerId]);
  const selectedPages = useMemo(() => {
    if (!workspace) return 0;
    try {
      return resolvePrintSelection(workspace.document, settings.pageSelection)
        .length;
    } catch {
      return 0;
    }
  }, [workspace?.document, settings.pageSelection]);
  const sideCount = Math.ceil(selectedPages / settings.pagesPerSide);
  const currentSide = Math.min(previewPage, sideCount || 1);
  const pageLimit = workspace?.document.pages.length ?? 0;
  const rangeHint =
    pageLimit === 1
      ? t("В документе одна страница. Введите 1.")
      : t("Введите номера от 1 до {limit}.{example}", { limit: pageLimit, example: pageLimit >= 5 ? t(" Например, 1, 3–5.") : "" });
  const rangeInvalid =
    !!pageLimit && settings.pageSelection.kind === "ranges" && !selectedPages;
  const copiesInvalid =
    !!printer &&
    (!Number.isInteger(settings.copies) ||
      settings.copies < 1 ||
      settings.copies > printer.capabilities.maxCopies);
  const copiesHint = t("Введите от 1 до {copies} копий.", { copies: printer?.capabilities.maxCopies ?? 1 });
  const validation = (() => {
    if (!workspace?.document.pages.length)
      return t("Откройте документ для печати.");
    if (!printer) return t("Выберите доступный принтер.");
    if (copiesInvalid) return copiesHint;
    if (
      !printer.capabilities.paperSizes.some(
        (p) => p.id === settings.paperSizeId,
      )
    )
      return t("Выберите доступный размер бумаги.");
    if (
      !printer.capabilities.paperTypes.some(
        (p) => p.id === settings.paperTypeId,
      )
    )
      return t("Выберите доступный тип бумаги.");
    if (!selectedPages)
      return rangeInvalid ? rangeHint : t("Выберите исходную страницу.");
    return "";
  })();
  useEffect(() => {
    const version = ++generation.current;
    if (!workspace || validation || submission) {
      setPreviewBusy(false);
      if (validation) setPreview(null);
      return;
    }
    setPreviewBusy(true);
    setPreviewError("");
    const timer = setTimeout(() => {
      const request = async () => {
        if (version !== generation.current) return;
        try {
          const result = await bridge.getPrintPreview({
            page: currentSide,
            workspaceId: workspace.id,
            settings,
          });
          if (version !== generation.current) return;
          setPreview(result);
          setPreviewPage((current) =>
            Math.min(Math.max(1, current), result.pageCount),
          );
        } catch (reason) {
          if (version === generation.current) {
            setPreview(null);
            setPreviewError(
              reason instanceof Error
                ? reason.message
                : "Не удалось подготовить предпросмотр.",
            );
          }
        } finally {
          if (version === generation.current) setPreviewBusy(false);
        }
      };
      void request();
    }, 180);
    return () => {
      clearTimeout(timer);
      if (generation.current === version) generation.current++;
    };
  }, [
    bridge,
    workspace?.id,
    workspace?.document.revision,
    JSON.stringify(settings),
    previewVersion,
    currentSide,
    validation,
    submission,
  ]);
  const update = <K extends keyof PrintSettings>(
    key: K,
    value: PrintSettings[K],
  ) => setSettings((current) => ({ ...current, [key]: value }));
  const changePrinter = (id: string) => {
    const selected = devices.printers.find((p) => p.id === id);
    const defaults = defaultPrintSettings(selected);
    setSettings((current) => ({
      ...current,
      printerId: id,
      paperSizeId: defaults.paperSizeId,
      paperTypeId: defaults.paperTypeId,
      copies: Math.min(current.copies, selected?.capabilities.maxCopies ?? 1),
      color: selected?.capabilities.color ? current.color : "mono",
    }));
  };
  const changeNup = (value: number) => {
    if (settings.pagesPerSide === 1) singlePageScale.current = settings.scale;
    setSettings((current) => ({
      ...current,
      pagesPerSide: value as PrintSettings["pagesPerSide"],
      scale: value > 1 ? "fit" : singlePageScale.current,
    }));
  };
  const sourceName =
    workspace?.source.kind === "file"
      ? workspace.source.displayName
      : t("Сканированный документ");
  const submit = () =>
    run(t("Отправка в очередь печати…"), async () => {
      await bridge.updatePrintSettings(settings, workspace?.id);
      onSubmission(await bridge.submitPrint());
      inspector.close();
    });
  const disabled = busy || !!submission;
  const previewUpdating = previewBusy || renderBusy;
  if (!workspace) {
    return (
      <div className="workspace print-workspace stage-only">
        <section className="print-stage" aria-label={t("Предпросмотр печати")}>
          <div className="empty-state">
            <PaperIllustration icon={Printer} />
            <h2>{t("Что будем печатать?")}</h2>
            <p>
              {t("Выберите PDF, JPG или PNG. Можно открыть несколько файлов сразу.")}
            </p>
            {openFileButton}
          </div>
        </section>
      </div>
    );
  }
  return (
    <div
      className={`workspace print-workspace ${inspector.open ? "inspector-open" : ""}`}
    >
      <section className="print-stage" aria-label={t("Предпросмотр печати")}>
        <div className="document-toolbar">
          <div className="print-source">
            <FileText size={16} />
            <span title={sourceName}>{sourceName}</span>
            {workspace?.source.kind === "scan" && (
              <small>{t("Версия ")}{workspace.source.revision}</small>
            )}
          </div>
          <div className="toolbar-group">
            <span
              className="preview-status"
              role="status"
              aria-label={
                previewUpdating ? t("Обновление предпросмотра") : undefined
              }
            >
              {previewUpdating && <LoaderCircle className="spin" size={15} />}
            </span>
            <Button
              icon={RefreshCw}
              aria-label={t("Обновить предпросмотр печати")}
              disabled={!workspace || busy || !!submission}
              onClick={() => setPreviewVersion((current) => current + 1)}
            />
            <Button
              icon={Settings2}
              className="inspector-toggle"
              aria-label={t("Параметры печати")}
              aria-controls="print-settings"
              aria-expanded={inspector.open}
              onClick={inspector.show}
            >
              {t("Параметры")}
            </Button>
          </div>
        </div>
        <div className="print-preview-stage" aria-busy={previewUpdating}>
          {preview && !validation ? (
            <PdfPreview
              url={preview.url}
              pageCount={preview.pageCount}
              page={currentSide}
              renderedPage={preview.renderedPage}
              fitWidth={fitWidth}
              duplex={settings.sides === "manual-duplex"}
              onLoadingChange={setRenderBusy}
            />
          ) : (
            <div className="empty-small">
              <FileText size={32} />
              <p>
                {validation
                  ? t("Проверьте параметры печати")
                  : previewError
                    ? t("Предпросмотр недоступен")
                    : t("Подготовка листов…")}
              </p>
              <span>
                {validation ||
                  t(previewError || "Ваш документ остаётся открытым.")}
              </span>
            </div>
          )}
        </div>
        {!validation && !submission && (
          <PrintPreviewFooter
            key={workspace.id}
            page={currentSide}
            sideCount={sideCount}
            selectedPages={selectedPages}
            copies={settings.copies}
            duplex={settings.sides === "manual-duplex"}
            paperName={
              printer?.capabilities.paperSizes.find(
                (p) => p.id === settings.paperSizeId,
              )?.name
            }
            onPage={setPreviewPage}
            fitWidth={fitWidth}
            onToggleWidth={() => setFitWidth(!fitWidth)}
            hasPreview={!!preview}
          />
        )}
        {submission && (
          <div
            className={`submission-card ${submission.status === "awaiting-reload" ? "awaiting-reload" : ""}`}
            role="status"
          >
            <div className="submission-icon">
              {submission.status === "awaiting-reload" ? (
                <RefreshCw size={22} />
              ) : (
                <Check size={22} />
              )}
            </div>
            <div>
              <h2>
                {submission.status === "awaiting-reload"
                  ? continuationFailed
                    ? t("Второй проход не подтверждён")
                    : t("Переложите напечатанные листы")
                  : t("Задание отправлено в очередь")}
              </h2>
              <p>
                {submission.status === "awaiting-reload"
                  ? continuationFailed
                    ? t("Не отправляйте обороты повторно, пока не проверите очередь и бумагу. Можно закрыть задание и вернуться к параметрам.")
                    : (submission.instructionTranslations?.[language] ?? submission.instruction)
                  : t("Проверьте результат на принтере. Передача задания в Windows ещё не означает, что все листы напечатаны.")}
              </p>
              {submission.status === "awaiting-reload" ? (
                <div className="duplex-actions">
                  <Button
                    className="primary"
                    disabled={busy || continuationFailed}
                    onClick={() =>
                      void run(t("Печать оборотной стороны…"), async () => {
                        try {
                          onSubmission(
                            await bridge.continueDuplex(submission.id),
                          );
                        } catch (error) {
                          setContinuationFailed(true);
                          throw error;
                        }
                      })
                    }
                  >
                    {t("Листы переложены — продолжить")}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(t("Завершение задания…"), async () => {
                        await bridge.abandonDuplex(submission.id);
                        onSubmission(null);
                      })
                    }
                  >
                    {t("Закрыть задание")}
                  </Button>
                  <p>
                    {t("Закрытие мастера не отменяет уже отправленные в Windows задания.")}
                  </p>
                </div>
              ) : (
                <Button onClick={() => onSubmission(null)}>
                  {t("Вернуться к параметрам")}
                </Button>
              )}
            </div>
          </div>
        )}
      </section>
      <aside
        id="print-settings"
        ref={inspector.panel}
        onKeyDown={inspector.onKeyDown}
        className="inspector print-inspector"
        aria-label={t("Параметры печати")}
      >
        <div className="inspector-heading">
          <h2>{t("Параметры печати")}</h2>
          <Button
            icon={X}
            className="inspector-toggle"
            aria-label={t("Закрыть параметры печати")}
            onClick={inspector.close}
          />
        </div>
        <fieldset className="fields" disabled={disabled}>
          <Field label={t("Принтер")}>
            <select
              value={settings.printerId}
              onChange={(event) => changePrinter(event.target.value)}
            >
              {!devices.printers.length && (
                <option value="">{t("Принтер не найден")}</option>
              )}
              {devices.printers.map((device) => (
                <option value={device.id} key={device.id}>
                  {device.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="form-grid">
            <Field label={t("Ориентация")}>
              <select
                value={settings.orientation}
                onChange={(event) =>
                  update(
                    "orientation",
                    event.target.value as PrintSettings["orientation"],
                  )
                }
              >
                <option value="portrait">{t("Книжная")}</option>
                <option value="landscape">{t("Альбомная")}</option>
              </select>
            </Field>
            <Field label={t("Копии")}>
              <input
                type="number"
                min="1"
                max={printer?.capabilities.maxCopies ?? 999}
                step="1"
                value={Number.isFinite(settings.copies) ? settings.copies : ""}
                aria-invalid={copiesInvalid}
                aria-describedby={
                  copiesInvalid ? "print-copy-error" : undefined
                }
                onChange={(event) =>
                  update("copies", event.target.valueAsNumber)
                }
              />
            </Field>
          </div>
          {copiesInvalid && (
            <p id="print-copy-error" className="field-error field-hint">
              {copiesHint}
            </p>
          )}
          <Field label={t("Страницы")}>
            <select
              value={settings.pageSelection.kind}
              onChange={(event) =>
                update(
                  "pageSelection",
                  event.target.value === "all"
                    ? { kind: "all" }
                    : event.target.value === "current"
                      ? {
                          kind: "current",
                          pageId:
                            workspace?.selectedPageId ??
                            workspace?.document.pages[0]?.id ??
                            "",
                        }
                      : { kind: "ranges", value: "" },
                )
              }
            >
              <option value="all">{t("Все страницы")}</option>
              <option value="current">{t("Текущая страница")}</option>
              <option value="ranges">{t("Диапазон")}</option>
            </select>
          </Field>
          {settings.pageSelection.kind === "ranges" && (
            <div className="range-field">
              <Field label={t("Диапазон страниц")}>
                <input
                  placeholder={pageLimit >= 5 ? "1, 3–5" : "1"}
                  value={settings.pageSelection.value}
                  aria-invalid={rangeInvalid}
                  aria-describedby="print-range-hint"
                  onChange={(event) =>
                    update("pageSelection", {
                      kind: "ranges",
                      value: event.target.value,
                    })
                  }
                />
              </Field>
              <p
                id="print-range-hint"
                className={
                  rangeInvalid ? "field-hint field-error" : "field-hint"
                }
              >
                {rangeHint}
              </p>
            </div>
          )}
          {settings.pageSelection.kind === "current" && (
            <Field label={t("Текущая исходная страница")}>
              <select
                value={settings.pageSelection.pageId}
                onChange={(event) =>
                  update("pageSelection", {
                    kind: "current",
                    pageId: event.target.value,
                  })
                }
              >
                {workspace?.document.pages.map((page, index) => (
                  <option key={page.id} value={page.id}>
                    {t("Страница ")}{index + 1}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label={t("Цвет")}>
            <select
              value={settings.color}
              onChange={(event) =>
                update("color", event.target.value as PrintSettings["color"])
              }
            >
              <option value="mono">{t("Чёрно-белая печать")}</option>
              <option value="color" disabled={!printer?.capabilities.color}>
                {t("Цветная печать")}
              </option>
            </select>
          </Field>
          <Field label={t("Стороны")}>
            <select
              value={settings.sides}
              onChange={(event) =>
                update("sides", event.target.value as PrintSettings["sides"])
              }
            >
              <option value="simplex">{t("Односторонняя")}</option>
              <option value="manual-duplex">{t("Двусторонняя вручную")}</option>
            </select>
          </Field>
          {settings.sides === "manual-duplex" && (
            <>
              <Field label={t("Разворот")}>
                <select
                  value={settings.binding}
                  onChange={(event) =>
                    update(
                      "binding",
                      event.target.value as PrintSettings["binding"],
                    )
                  }
                >
                  <option value="long">{t("По длинному краю · книга")}</option>
                  <option value="short">{t("По короткому краю · блокнот")}</option>
                </select>
              </Field>
              <div className="info-note">
                {t("Два прохода с перекладкой стопки. Для печати требуется проверенная настройка переворота этого принтера.")}
              </div>
            </>
          )}
          <Field label={t("Масштаб")}>
            <select
              value={settings.scale}
              disabled={settings.pagesPerSide > 1}
              onChange={(event) => {
                singlePageScale.current = event.target
                  .value as PrintSettings["scale"];
                update("scale", event.target.value as PrintSettings["scale"]);
              }}
            >
              <option value="fit">{t("Вписать в область печати")}</option>
              <option value="actual">{t("100% · исходный размер")}</option>
            </select>
          </Field>
          <details className="advanced-options">
            <summary>{t("Дополнительные параметры")}</summary>
            <div className="fields">
              <Field label={t("Страниц на стороне")}>
                <select
                  value={settings.pagesPerSide}
                  onChange={(event) => changeNup(Number(event.target.value))}
                >
                  {[1, 2, 4, 6, 9, 16].map((count) => (
                    <option key={count} value={count}>
                      {count}
                    </option>
                  ))}
                </select>
              </Field>
              {settings.pagesPerSide > 1 && (
                <p className="muted">{t("Страницы вписываются в ячейки листа.")}</p>
              )}
              <Field label={t("Размер бумаги")}>
                <select
                  value={settings.paperSizeId}
                  onChange={(event) =>
                    update("paperSizeId", event.target.value)
                  }
                >
                  {!printer?.capabilities.paperSizes.length && (
                    <option value="">{t("Нет доступных размеров")}</option>
                  )}
                  {printer?.capabilities.paperSizes.map((size) => (
                    <option key={size.id} value={size.id}>
                      {size.name} · {size.widthMm} × {size.heightMm} {t("мм")}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("Тип бумаги")}>
                <select
                  value={settings.paperTypeId}
                  onChange={(event) =>
                    update("paperTypeId", event.target.value)
                  }
                >
                  {!printer?.capabilities.paperTypes.length && (
                    <option value="">{t("Нет доступных типов")}</option>
                  )}
                  {printer?.capabilities.paperTypes.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.name}
                    </option>
                  ))}
                </select>
              </Field>
              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={settings.collate}
                  onChange={(event) => update("collate", event.target.checked)}
                />
                {t("Разобрать по копиям")}
              </label>
            </div>
          </details>
        </fieldset>
        <div className="inspector-primary">
          {validation && !copiesInvalid && !rangeInvalid && (
            <p className="field-error" role="alert">
              {validation}
            </p>
          )}
          <Button
            icon={Printer}
            className="primary"
            disabled={
              disabled || !workspace || !!validation || previewBusy || !preview
            }
            onClick={() => void submit()}
          >
            {busy ? t("Выполняется…") : t("Печатать")}
          </Button>
          {!devices.printers.length && (
            <Button
              icon={RefreshCw}
              disabled={busy}
              onClick={() =>
                void run(t("Поиск принтеров…"), () => bridge.listDevices())
              }
            >
              {t("Найти принтер")}
            </Button>
          )}
        </div>
      </aside>
      {inspector.open && (
        <div
          className="inspector-backdrop"
          aria-hidden="true"
          onClick={inspector.close}
        />
      )}
    </div>
  );
}
