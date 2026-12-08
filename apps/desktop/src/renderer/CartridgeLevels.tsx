import { useI18n } from "./i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import type {
  CartridgeColor,
  PrinterBridge,
  PrinterInfo,
  PrinterSupplies,
} from "@printer/contracts";
import { Button, Field } from "./components";
import "./styles/cartridge-levels.css";

const colors: { color: CartridgeColor; label: string }[] = [
  { color: "black", label: "Чёрный" },
  { color: "cyan", label: "Голубой" },
  { color: "magenta", label: "Пурпурный" },
  { color: "yellow", label: "Жёлтый" },
];

export function CartridgeLevels({
  bridge,
  printers,
  preferredPrinterId,
}: {
  bridge: Pick<PrinterBridge, "getPrinterSupplies">;
  printers: PrinterInfo[];
  preferredPrinterId?: string;
}) {
  const { language, t } = useI18n();
  const [selection, setSelection] = useState("");
  const printerId = printers.some((p) => p.id === selection)
    ? selection
    : (printers.find((p) => p.id === preferredPrinterId)?.id ??
      printers.find((p) => /HP/i.test(p.name))?.id ??
      printers.find((p) => p.isDefault)?.id ??
      printers[0]?.id ??
      "");
  const [result, setResult] = useState<PrinterSupplies | null>(null);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState("");
  const generation = useRef(0);
  const pending = useRef(false);
  const read = useCallback(
    async (refresh = false) => {
      if (!printerId || pending.current) return;
      pending.current = true;
      const request = ++generation.current;
      setLoading(true);
      setFailure("");
      try {
        const next = await bridge.getPrinterSupplies(printerId, refresh);
        if (generation.current === request && next.printerId === printerId)
          setResult(next);
      } catch {
        if (generation.current === request) {
          setResult(null);
          setFailure(
            "Не удалось получить уровни картриджей. Проверьте подключение принтера.",
          );
        }
      } finally {
        if (generation.current === request) {
          pending.current = false;
          setLoading(false);
        }
      }
    },
    [bridge, printerId],
  );

  useEffect(() => {
    pending.current = false;
    setResult(null);
    setFailure("");
    setLoading(false);
    void read();
    const update = () => {
      if (document.visibilityState === "visible") void read();
    };
    const interval = setInterval(update, 60000);
    document.addEventListener("visibilitychange", update);
    return () => {
      generation.current++;
      pending.current = false;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", update);
    };
  }, [language, read]);

  const current = result?.printerId === printerId ? result : null;
  return (
    <section
      className="cartridge-section"
      aria-label={t("Уровни картриджей")}
      aria-busy={loading}
    >
      <div className="cartridge-heading">
        <h3>{t("Картриджи")}</h3>
        <Button
          icon={loading ? LoaderCircle : RefreshCw}
          className={
            loading ? "cartridge-refresh loading" : "cartridge-refresh"
          }
          aria-label={t("Обновить уровни картриджей")}
          title={t("Обновить уровни картриджей")}
          disabled={loading || !printerId}
          onClick={() => void read(true)}
        />
      </div>
      {!printerId ? (
        <p className="muted">{t("Принтеры не найдены.")}</p>
      ) : (
        <>
          <Field label={t("Принтер для картриджей")}>
            <select
              value={printerId}
              onChange={(e) => setSelection(e.target.value)}
            >
              {printers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="cartridge-grid">
            {colors.map(({ color, label }) => {
              const cartridge = current?.cartridges.find(
                (c) => c.color === color,
              );
              const level =
                current?.status === "ok"
                  ? (cartridge?.levelPercent ?? null)
                  : null;
              return (
                <div className={`cartridge cartridge-${color}`} key={color}>
                  <div className="cartridge-label">
                    <span>{t(label)}</span>
                    <strong>
                      {level === null ? t("Нет данных") : `${Math.round(level)}%`}
                    </strong>
                  </div>
                  {level === null ? (
                    <div
                      className="cartridge-track unknown"
                      aria-hidden="true"
                    />
                  ) : (
                    <div
                      className="cartridge-track"
                      role="meter"
                      aria-label={t(label)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={level}
                    >
                      <span style={{ width: `${level}%` }} />
                    </div>
                  )}
                  {cartridge?.name && (
                    <small className="muted">{cartridge.name}</small>
                  )}
                </div>
              );
            })}
          </div>
          {loading && (
            <p className="cartridge-caption" role="status">
              {t("Чтение уровней…")}
            </p>
          )}
          {(failure || current?.message) && (
            <p className="cartridge-caption" role="status">
              {t(failure || current?.message || "")}
            </p>
          )}
          {!loading && current?.status === "ok" && (
            <p className="cartridge-caption">
              {t("Обновлено")}{" "}
              {new Date(current.checkedAt).toLocaleTimeString(language === "ru" ? "ru-RU" : "en-US", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          )}
        </>
      )}
    </section>
  );
}
