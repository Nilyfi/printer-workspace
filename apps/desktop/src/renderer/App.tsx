import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CircleCheck,
  Download,
  FilePlus2,
  FolderOpen,
  LoaderCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  Settings,
  ScanLine,
  X,
} from "lucide-react";
import type {
  AppState,
  ExportOptions,
  PageCommand,
  PrinterBridge,
  PrintSubmission,
} from "@printer/contracts";
import { Button } from "./components";
import { ExportDialog, fileCountLabel } from "./ExportDialog";
import { ScanWorkspace } from "./ScanWorkspace";
import { PrintWorkspace } from "./PrintWorkspace";
import { RecoveryNotice } from "./RecoveryNotice";
import { SettingsDialog, type Theme } from "./SettingsDialog";
import { LanguageProvider, useI18n } from "./i18n";
import { useAppUpdates } from "./useAppUpdates";
import { localized } from "../shared/language";

export type RunAction = (
  label: string,
  action: () => Promise<unknown>,
) => Promise<void>;
export type CommandAction = (command: PageCommand) => Promise<void>;
function readableError(error: unknown): string {
  if (error instanceof Error && error.message) {
    // Electron prefixes rejected IPC calls with an implementation-specific wrapper.
    return error.message.replace(
      /^Error invoking remote method '[^']+': (?:Error: )?/,
      "",
    );
  }
  return "Не удалось выполнить действие. Попробуйте ещё раз.";
}

export function App({ bridge = window.printer }: { bridge?: PrinterBridge }) {
  return (
    <LanguageProvider>
      <AppContent bridge={bridge} />
    </LanguageProvider>
  );
}

function AppContent({ bridge }: { bridge: PrinterBridge }) {
  const { language, t } = useI18n();
  const updates = useAppUpdates();
  const updatePhase = updates.state?.phase;
  const showUpdateShortcut =
    updatePhase === "manual-update" || updatePhase === "available" ||
    updatePhase === "downloading" || updatePhase === "ready";
  const updateLabel = localized(language, "Обновление приложения", "App update");
  const [state, setState] = useState<AppState | null>(null);
  const [section, setSection] = useState<"scan" | "print">("scan");
  const [navigationCollapsed, setNavigationCollapsed] = useState(
    () => localStorage.getItem("printer-navigation-collapsed") === "true",
  );
  const [operation, setOperation] = useState("");
  const [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const [recoveryWarning, setRecoveryWarning] = useState("");
  const [dialog, setDialog] = useState<"save" | "settings" | "updates" | null>(null);
  const [receipt, setReceipt] = useState<{
    sessionId: string;
    files: string[];
  } | null>(null);
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem("printer-theme");
    return saved === "dark" || saved === "light" ? saved : "system";
  });
  const [submission, setSubmission] = useState<PrintSubmission | null>(null);
  const stateVersion = useRef(0);
  const operationVersion = useRef(0);
  const appliedTheme = useRef(theme);
  const closeDialog = useCallback(() => setDialog(null), []);
  const openSave = useCallback(() => {
    setError("");
    setDialog("save");
  }, []);
  useEffect(() => {
    const changed = appliedTheme.current !== theme;
    appliedTheme.current = theme;
    if (changed) document.documentElement.dataset.themeTransition = "true";
    document.documentElement.dataset.theme = theme;
    window.windowChrome?.setTheme(theme);
    localStorage.setItem("printer-theme", theme);
    const timeout = changed
      ? setTimeout(() => {
          delete document.documentElement.dataset.themeTransition;
        }, 320)
      : undefined;
    return () => {
      clearTimeout(timeout);
      delete document.documentElement.dataset.themeTransition;
    };
  }, [theme]);
  useEffect(() => {
    localStorage.setItem(
      "printer-navigation-collapsed",
      String(navigationCollapsed),
    );
  }, [navigationCollapsed]);
  useEffect(() => {
    if (!bridge) {
      setError(
        "Не удалось подключиться к приложению. Закройте окно и запустите его снова.",
      );
      return;
    }
    let live = true;
    const unsubscribe = bridge.subscribe((event) => {
      if (!live) return;
      if (event.type === "state") {
        stateVersion.current++;
        setState(event.state);
      } else if (event.type === "error") setError(event.message);
      else setMessage(event.message);
    });
    const version = stateVersion.current;
    void bridge
      .getState()
      .then((value) => {
        if (live && version === stateVersion.current) setState(value);
        if (live && value.recoverable && value.message && !value.busy)
          setRecoveryWarning(value.message);
      })
      .catch((reason) => {
        if (live) setError(readableError(reason));
      });
    return () => {
      live = false;
      unsubscribe();
    };
  }, [bridge]);
  const run: RunAction = useCallback(
    async (label, action) => {
      const request = ++operationVersion.current;
      setOperation(label);
      setError("");
      setMessage("");
      try {
        await action();
        if (request !== operationVersion.current) return;
        const version = stateVersion.current;
        const next = await bridge.getState();
        if (version === stateVersion.current) setState(next);
      } catch (reason) {
        if (request === operationVersion.current)
          setError(readableError(reason));
      } finally {
        if (request === operationVersion.current) setOperation("");
      }
    },
    [bridge],
  );
  const command: CommandAction = useCallback(
    async (value) => {
      if (value.type === "select") {
        // The host persists the selection and publishes it to our state listener.
        // Navigation does not need to lock the workspace or announce an edit.
        try {
          await bridge.applyCommand(value);
        } catch (reason) {
          setError(readableError(reason));
        }
        return;
      }
      await run(t("Сохранение изменений…"), async () => {
        const scanSession = await bridge.applyCommand(value);
        setState((previous) =>
          previous ? { ...previous, scanSession } : previous,
        );
      });
    },
    [run, bridge, t],
  );
  const busy = !!operation || !!state?.busy;
  const sourceLocked = submission?.status === "awaiting-reload";
  const save = async (options: ExportOptions) => {
    if (!state || busy) return;
    const sessionId = state.scanSession.id;
    let files: string[] | undefined;
    await run(t("Сохранение документа…"), async () => {
      const result = await bridge.saveDocument(options);
      if (result.status === "partial") {
        throw Error(
          t("Сохранено {saved} из {total} файлов. {reason}", {
            saved: result.files.length,
            total: options.pages === "all" ? state.scanSession.pages.length : options.pages.length,
            reason: result.error ?? t("Проверьте выбранную папку."),
          }),
        );
      }
      if (result.status === "saved") files = result.files;
    });
    if (files?.length) {
      setReceipt({ sessionId, files });
      closeDialog();
    }
  };
  const pages = state?.scanSession.pages ?? [];
  const dirty =
    !!state &&
    pages.length > 0 &&
    state.scanSession.exportedRevision !== state.scanSession.revision;
  const printFromScan = () =>
    run(t("Подготовка к печати…"), async () => {
      await bridge.createPrintFromScan();
      setSubmission(null);
      setSection("print");
    });
  const openPrint = () =>
    run(t("Открытие документа…"), async () => {
      const next = await bridge.openPrintFiles();
      if (next) setSubmission(null);
    });
  const openFileButton = (
    <Button
      icon={FolderOpen}
      className={state?.printWorkspace ? undefined : "primary"}
      disabled={busy || sourceLocked}
      onClick={() => void openPrint()}
    >
      {t("Открыть PDF или изображение")}
    </Button>
  );
  return (
    <div
      className={`app-shell ${navigationCollapsed ? "navigation-collapsed" : ""}`}
    >
      <header className="titlebar">
        <Button
          icon={navigationCollapsed ? PanelLeftOpen : PanelLeftClose}
          className="navigation-toggle"
          aria-label={
            navigationCollapsed ? t("Развернуть навигацию") : t("Свернуть навигацию")
          }
          title={
            navigationCollapsed ? t("Развернуть навигацию") : t("Свернуть навигацию")
          }
          aria-expanded={!navigationCollapsed}
          aria-controls="workspace-navigation"
          onClick={() => setNavigationCollapsed(!navigationCollapsed)}
        />
        <div className="brand">
          <span className="brand-mark">
            <Printer size={18} />
          </span>
          <strong>{t("Принтер")}</strong>
          {section === "scan" && dirty && (
            <span className="dirty-dot" title={t("Есть несохранённые изменения")} />
          )}
        </div>
      </header>
      <div className="app-body">
        <div className="navigation-frame">
          <nav
            inert={navigationCollapsed}
            aria-hidden={navigationCollapsed}
            id="workspace-navigation"
            className="navigation"
            aria-label={t("Разделы приложения")}
          >
            <Button
              icon={ScanLine}
              title={t("Сканирование")}
              aria-label={t("Сканирование")}
              aria-current={section === "scan" ? "page" : undefined}
              onClick={() => setSection("scan")}
            >
              <span className="navigation-item-label">{t("Сканирование")}</span>
            </Button>
            <Button
              icon={Printer}
              title={t("Печать")}
              aria-label={t("Печать")}
              aria-current={section === "print" ? "page" : undefined}
              onClick={() => setSection("print")}
            >
              <span className="navigation-item-label">{t("Печать")}</span>
            </Button>
            <div className="navigation-bottom">
              {showUpdateShortcut && (
                <Button
                  icon={Download}
                  title={updateLabel}
                  aria-label={updateLabel}
                  onClick={() => setDialog("updates")}
                >
                  {localized(language, "Обновление", "Update")}
                </Button>
              )}
              <Button icon={Settings} onClick={() => setDialog("settings")}>
                {t("Настройки")}
              </Button>
            </div>
          </nav>
        </div>
        <main className="main-content" aria-busy={busy}>
          <div className="workspace-heading">
            <div className="workspace-title">
              <h1>{section === "scan" ? t("Сканирование") : t("Печать")}</h1>
              {busy && (
                <div
                  className="operation-status"
                  role="status"
                  aria-label={t("Выполняется операция")}
                  aria-live="polite"
                >
                  <LoaderCircle className="spin" size={12} />
                  <span>
                    {t(operation || state?.message || message || "Выполнение операции…")}
                  </span>
                  {state?.activeJobId && (
                    <Button
                      className="cancel-button"
                      onClick={() =>
                        void run(t("Отмена…"), () =>
                          bridge.cancelJob(state.activeJobId!),
                        )
                      }
                    >
                      {t("Отменить")}
                    </Button>
                  )}
                </div>
              )}
            </div>
            <div className="heading-actions">
              {section === "scan" && pages.length > 0 && (
                <>
                  <Button
                    icon={FilePlus2}
                    disabled={busy || !pages.length}
                    onClick={() =>
                      void run(t("Создание документа…"), () =>
                        bridge.newDocument(),
                      )
                    }
                  >
                    {t("Новый документ")}
                  </Button>
                  <Button
                    icon={Printer}
                    disabled={busy || !pages.length || sourceLocked}
                    onClick={() => void printFromScan()}
                  >
                    {t("Печатать документ")}
                  </Button>
                </>
              )}
              {section === "print" && state?.printWorkspace && openFileButton}
            </div>
          </div>
          {error && !dialog && (
            <div className="notice error" role="alert">
              <AlertCircle size={18} />
              <span>{t(error)}</span>
              <Button
                aria-label={t("Закрыть сообщение об ошибке")}
                onClick={() => setError("")}
                className="notice-close"
              >
                ×
              </Button>
            </div>
          )}
          {section === "scan" &&
            receipt &&
            receipt.sessionId === state?.scanSession.id && (
              <div className="export-receipt">
                <CircleCheck size={17} aria-hidden="true" />
                <span role="status" title={receipt.files[0]}>
                  {receipt.files.length === 1
                    ? t("Сохранено · {file}", { file: receipt.files[0]?.split(/[\\/]/).pop() ?? "" })
                    : t("Сохранено · {file}", { file: fileCountLabel(receipt.files.length, language) })}
                </span>
                <Button
                  icon={FolderOpen}
                  disabled={busy}
                  onClick={() =>
                    void run(t("Открытие папки…"), () => bridge.revealLastExport())
                  }
                >
                  {t("Показать в папке")}
                </Button>
                <Button
                  icon={X}
                  className="icon-button"
                  aria-label={t("Скрыть результат сохранения")}
                  onClick={() => setReceipt(null)}
                />
              </div>
            )}
          {recoveryWarning && (
            <div className="notice" role="alert">
              <AlertCircle size={18} />
              <span>{t(recoveryWarning)}</span>
              <Button
                aria-label={t("Закрыть сообщение о восстановлении")}
                onClick={() => setRecoveryWarning("")}
                className="notice-close"
              >
                ×
              </Button>
            </div>
          )}
          {section === "scan" && sourceLocked && (
            <div className="notice">
              <Printer size={18} />
              <span>
                {t("В разделе «Печать» ожидается перекладка листов. Завершите текущий проход перед подготовкой нового задания.")}
              </span>
            </div>
          )}
          {!state ? (
            <div className="loading-screen" role="status">
              <LoaderCircle className="spin" size={24} />
              <span>
                {error
                  ? t("Приложение недоступно")
                  : t("Открытие рабочего пространства…")}
              </span>
            </div>
          ) : (
            <div className="workspace-stack">
              {state.restoredSessionId && (
                <RecoveryNotice
                  key={state.restoredSessionId}
                  hidden={section !== "scan"}
                />
              )}
              <div
                className="workspace-slot"
                inert={section !== "scan"}
                aria-hidden={section !== "scan"}
              >
                <ScanWorkspace
                  bridge={bridge}
                  session={state.scanSession}
                  devices={state.devices}
                  initialSettings={state.scanSettings}
                  discoveringDevices={state.discoveringDevices}
                  discoveryError={state.deviceDiscoveryError}
                  busy={busy}
                  active={section === "scan" && !dialog && !sourceLocked}
                  onSave={openSave}
                  run={run}
                  command={command}
                />
              </div>
              <div
                className="workspace-slot"
                inert={section !== "print"}
                aria-hidden={section !== "print"}
              >
                <PrintWorkspace
                  bridge={bridge}
                  workspace={state.printWorkspace}
                  devices={state.devices}
                  busy={busy}
                  run={run}
                  submission={submission}
                  onSubmission={setSubmission}
                  openFileButton={openFileButton}
                />
              </div>
            </div>
          )}
        </main>
      </div>
      {state && (
        <ExportDialog
          open={dialog === "save"}
          session={state.scanSession}
          busy={busy}
          error={t(error)}
          save={(options) => void save(options)}
          close={closeDialog}
        />
      )}
      <SettingsDialog
        open={dialog === "settings" || dialog === "updates"}
        showUpdates={dialog === "updates"}
        updates={updates}
        onClose={closeDialog}
        theme={theme}
        onThemeChange={setTheme}
        devices={state?.devices}
        bridge={bridge}
        preferredPrinterId={state?.printWorkspace?.settings?.printerId}
        busy={busy}
        error={t(error)}
        refreshDevices={() =>
          void run(t("Поиск устройств…"), () => bridge.listDevices())
        }
      />
    </div>
  );
}
