import { useState } from "react";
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
} from "lucide-react";
import type { DeviceCatalog, PrinterBridge } from "@printer/contracts";
import { Button, Modal } from "./components";
import { CartridgeLevels } from "./CartridgeLevels";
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
}) {
  const [section, setSection] = useState<"appearance" | "devices">(
    "appearance",
  );
  return (
    <Modal
      title="Настройки"
      open={open}
      onClose={onClose}
      className="settings-dialog"
      sectionTitle={section === "appearance" ? "Оформление" : "Устройства"}
    >
      <Tabs.Root
        className="settings-tabs"
        orientation="vertical"
        value={section}
        onValueChange={(value) => {
          if (value === "appearance" || value === "devices") setSection(value);
        }}
      >
        <Tabs.List
          className="settings-sections"
          activateOnFocus
          aria-label="Разделы настроек"
        >
          <Tabs.Tab value="appearance">
            <Palette size={16} />
            Оформление
          </Tabs.Tab>
          <Tabs.Tab value="devices">
            <Settings2 size={16} />
            Устройства
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="appearance" className="settings-panel">
          <div className="settings-group">
            <h3 id="theme-label">Тема приложения</h3>
            <div className="settings-card theme-setting">
              <p className="muted">Системная тема следует настройке Windows.</p>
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
                    aria-label={label + " тема"}
                    aria-pressed={theme === value}
                    onClick={() => onThemeChange(value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </Tabs.Panel>
        <Tabs.Panel value="devices" className="settings-panel">
          <div className="settings-group">
            <div className="settings-group-heading">
              <h3>Сканеры и принтеры</h3>
              <Button icon={RefreshCw} disabled={busy} onClick={refreshDevices}>
                Обновить список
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
                <h4>Сканеры</h4>
                {devices?.scanners.map((scanner) => (
                  <div className="device-item" key={scanner.id}>
                    <ScanLine size={18} />
                    <div>
                      <strong>{scanner.name}</strong>
                      <small>
                        {scanner.driver.toUpperCase()} ·{" "}
                        {scanner.verified
                          ? "Проверен"
                          : "Работа на устройстве ещё не проверена"}
                      </small>
                    </div>
                  </div>
                ))}
                {!devices?.scanners.length && (
                  <p className="muted">
                    Сканеры не найдены. Проверьте подключение и драйвер.
                  </p>
                )}
              </section>
              <section className="device-group">
                <h4>Принтеры</h4>
                {devices?.printers.map((printer) => (
                  <div className="device-item" key={printer.id}>
                    <Printer size={18} />
                    <div>
                      <strong>{printer.name}</strong>
                      <small>
                        {printer.isDefault
                          ? "По умолчанию в Windows"
                          : "Очередь Windows"}
                      </small>
                    </div>
                  </div>
                ))}
                {!devices?.printers.length && (
                  <p className="muted">Принтеры не найдены.</p>
                )}
              </section>
            </div>
            {devices?.warnings.map((warning, index) => (
              <p className="notice" key={index}>
                {warning}
              </p>
            ))}
            <p className="muted">
              Устройство для задания можно выбрать в параметрах сканирования или
              печати.
            </p>
          </div>
          <CartridgeLevels
            bridge={bridge}
            printers={devices?.printers ?? []}
            preferredPrinterId={preferredPrinterId}
          />
        </Tabs.Panel>
      </Tabs.Root>
    </Modal>
  );
}
