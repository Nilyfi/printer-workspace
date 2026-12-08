import { useEffect, useState } from "react";
import { useI18n } from "./i18n";
import { Tabs } from "@base-ui/react/tabs";
import {
  AlertCircle,
  Monitor,
  Moon,
  Palette,
  Printer,
  RefreshCw,
  ScanLine,
  Settings2,
  Sun,
  CircleArrowDown,
} from "lucide-react";
import type { DeviceCatalog, PrinterBridge } from "@printer/contracts";
import { Button, Modal } from "./components";
import { CartridgeLevels } from "./CartridgeLevels";
import { UpdatesPanel } from "./UpdatesPanel";
import type { AppUpdates } from "./useAppUpdates";
import { localized } from "../shared/language";
import "./styles/settings.css";

export type Theme = "system" | "light" | "dark";

export function SettingsDialog({
  open,
  onClose,
  theme,
  onThemeChange,
  devices,
  bridge,
  preferredPrinterId,
  busy,
  error,
  refreshDevices,
  updates,
  showUpdates = false,
}: {
  open: boolean;
  onClose: () => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  devices?: DeviceCatalog;
  bridge: PrinterBridge;
  preferredPrinterId?: string;
  busy: boolean;
  error: string;
  refreshDevices: () => void;
  updates?: AppUpdates;
  showUpdates?: boolean;
}) {
  const { t, language, setLanguage, languageError, savingLanguage } = useI18n();
  const [section, setSection] = useState<"appearance" | "devices" | "updates">("appearance");
  useEffect(() => {
    if (open && showUpdates) setSection("updates");
  }, [open, showUpdates]);
  const sectionName = {
    appearance: t("Оформление"),
    devices: t("Устройства"),
    updates: localized(language, "Обновления", "Updates"),
  };
  return (
    <Modal
      title={t("Настройки")}
      open={open}
      onClose={onClose}
      className="settings-dialog"
      sectionTitle={sectionName[section]}
    >
      <Tabs.Root
        className="settings-tabs"
        orientation="vertical"
        value={section}
        onValueChange={(value) => {
          if (value === "appearance" || value === "devices" || value === "updates") setSection(value);
        }}
      >
        <Tabs.List
          className="settings-sections"
          activateOnFocus
          aria-label={t("Разделы настроек")}
        >
          <Tabs.Tab value="appearance">
            <Palette size={16} />
            {t("Оформление")}
          </Tabs.Tab>
          <Tabs.Tab value="devices">
            <Settings2 size={16} />
            {sectionName.devices}
          </Tabs.Tab>
          {updates && (
            <Tabs.Tab value="updates">
              <CircleArrowDown size={16} />
              {sectionName.updates}
            </Tabs.Tab>
          )}
        </Tabs.List>
        <Tabs.Panel value="appearance" className="settings-panel">
          <div className="settings-group">
            <h3 id="theme-label">{t("Тема приложения")}</h3>
            <div className="settings-card theme-setting">
              <p className="muted">{t("Системная тема следует настройке Windows.")}</p>
              <div
                className="theme-control"
                role="group"
                aria-labelledby="theme-label"
              >
                {(
                  [
                    ["light", Sun, "Светлая"],
                    ["system", Monitor, "Системная"],
                    ["dark", Moon, "Тёмная"],
                  ] as const
                ).map(([value, Icon, label]) => (
                  <Button
                    key={value}
                    icon={Icon}
                    aria-label={t("{theme} тема", { theme: t(label) })}
                    aria-pressed={theme === value}
                    onClick={() => onThemeChange(value)}
                  >
                    {t(label)}
                  </Button>
                ))}
              </div>
            </div>
          </div>
          <div className="settings-group settings-language">
            <h3><label htmlFor="interface-language">{t("Язык интерфейса")}</label></h3>
            <div className="settings-card theme-setting">
              <select
                id="interface-language"
                value={language}
                disabled={savingLanguage}
                onChange={(event) => {
                  const next = event.target.value;
                  if (next === "ru" || next === "en") void setLanguage(next);
                }}
              >
                <option value="ru" lang="ru">Русский</option>
                <option value="en" lang="en">English</option>
              </select>
              {languageError && <p role="alert" className="notice error">{languageError}</p>}
            </div>
          </div>
        </Tabs.Panel>
        <Tabs.Panel value="devices" className="settings-panel">
          <div className="settings-group">
            <div className="settings-group-heading">
              <h3>{t("Сканеры и принтеры")}</h3>
              <Button icon={RefreshCw} disabled={busy} onClick={refreshDevices}>
                {t("Обновить список")}
              </Button>
            </div>
            {error && (
              <div className="notice error" role="alert">
                <AlertCircle size={17} />
                {error}
              </div>
            )}
            <div className="settings-card">
              <section className="device-group">
                <h4>{t("Сканеры")}</h4>
                {devices?.scanners.map((scanner) => (
                  <div className="device-item" key={scanner.id}>
                    <ScanLine size={18} />
                    <div>
                      <strong>{scanner.name}</strong>
                      <small>
                        {scanner.driver.toUpperCase()} ·{" "}
                        {t(scanner.verified
                          ? "Проверен"
                          : "Работа на устройстве ещё не проверена")}
                      </small>
                    </div>
                  </div>
                ))}
                {!devices?.scanners.length && (
                  <p className="muted">
                    {t("Сканеры не найдены. Проверьте подключение и драйвер.")}
                  </p>
                )}
              </section>
              <section className="device-group">
                <h4>{t("Принтеры")}</h4>
                {devices?.printers.map((printer) => (
                  <div className="device-item" key={printer.id}>
                    <Printer size={18} />
                    <div>
                      <strong>{printer.name}</strong>
                      <small>
                        {t(printer.isDefault
                          ? "По умолчанию в Windows"
                          : "Очередь Windows")}
                      </small>
                    </div>
                  </div>
                ))}
                {!devices?.printers.length && (
                  <p className="muted">{t("Принтеры не найдены.")}</p>
                )}
              </section>
            </div>
            {devices?.warnings.map((warning, index) => (
              <p className="notice" key={index}>
                {warning}
              </p>
            ))}
            <p className="muted">
              {t("Устройство для задания можно выбрать в параметрах сканирования или печати.")}
            </p>
          </div>
          <CartridgeLevels
            bridge={bridge}
            printers={devices?.printers ?? []}
            preferredPrinterId={preferredPrinterId}
          />
        </Tabs.Panel>
        {updates && (
          <Tabs.Panel value="updates" className="settings-panel">
            <UpdatesPanel language={language} updates={updates} />
          </Tabs.Panel>
        )}
      </Tabs.Root>
    </Modal>
  );
}
