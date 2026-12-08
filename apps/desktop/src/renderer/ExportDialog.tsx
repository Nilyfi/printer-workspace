import { quantityLabel, useI18n } from "./i18n";
import type { Language } from "../shared/language";
import { useState } from "react";
import { AlertCircle, FileImage, FileText, Files, Save } from "lucide-react";
import {
  DEFAULT_EXPORT,
  type DocumentSession,
  type ExportOptions,
} from "@printer/contracts";
import { resolvePrintSelection } from "@printer/document-core";
import { Button, ChoiceOption, Field, Modal } from "./components";

export function fileCountLabel(count: number, language: Language = "ru") {
  return quantityLabel(language, count, ["файл", "файла", "файлов"]);
}

type ExportFormProps = {
  session: DocumentSession;
  busy: boolean;
  error: string;
  close: () => void;
  save: (options: ExportOptions) => void;
};
export function ExportDialog({
  open,
  ...props
}: ExportFormProps & { open: boolean }) {
  const { t } = useI18n();
  return (
    <Modal
      title={t("Сохранить документ")}
      open={open}
      onClose={props.busy ? undefined : props.close}
    >
      <ExportForm {...props} />
    </Modal>
  );
}
function ExportForm({ session, busy, error, close, save }: ExportFormProps) {
  const { language, t } = useI18n();
  const [format, setFormat] = useState(DEFAULT_EXPORT.format);
  const [compression, setCompression] = useState(DEFAULT_EXPORT.compression);
  const [scope, setScope] = useState<"all" | "selected" | "ranges">("all");
  const [range, setRange] = useState("");
  const [split, setSplit] = useState(DEFAULT_EXPORT.separatePdfPages);
  const total = session.pages.length;
  const selectedIndex = Math.max(
    0,
    session.pages.findIndex((p) => p.id === session.selectedPageId),
  );
  const current = session.pages[selectedIndex];
  let pages: ExportOptions["pages"] = "all";
  if (scope === "selected") pages = current ? [current.id] : [];
  if (scope === "ranges") {
    try {
      pages = resolvePrintSelection(session, { kind: "ranges", value: range });
    } catch {
      pages = [];
    }
  }
  const count = pages === "all" ? total : pages.length;
  const separatePdfPages = format === "pdf" && count > 1 && split;
  const files = format === "jpg" || separatePdfPages ? count : 1;
  const invalidRange = scope === "ranges" && range.trim() !== "" && !count;
  return (
    <>
      <fieldset className="export-options" disabled={busy}>
        <fieldset className="choice-field">
          <legend>{t("Формат")}</legend>
          <div className="choice-grid format-options">
            <ChoiceOption
              group="export-format"
              value="pdf"
              label="PDF"
              description={t("Документ")}
              icon={FileText}
              checked={format === "pdf"}
              onSelect={() => setFormat("pdf")}
            />
            <ChoiceOption
              group="export-format"
              value="jpg"
              label="JPG"
              description={t("Изображение")}
              icon={FileImage}
              checked={format === "jpg"}
              onSelect={() => setFormat("jpg")}
            />
          </div>
        </fieldset>
        <div className="form-grid">
          <Field label={t("Страницы")}>
            <select
              value={scope}
              onChange={(event) => setScope(event.target.value as typeof scope)}
            >
              <option value="all">{t("Все страницы · ")}{total}</option>
              <option value="selected" disabled={!current}>
                {t("Текущая · ")}{selectedIndex + 1}
              </option>
              <option value="ranges">{t("Указать диапазон")}</option>
            </select>
          </Field>
          <Field label={t("Сжатие")}>
            <select
              value={compression}
              onChange={(event) =>
                setCompression(event.target.value as typeof compression)
              }
            >
              <option value="none">{t("Нет")}</option>
              <option value="low">{t("Низкое")}</option>
              <option value="medium">{t("Среднее")}</option>
              <option value="high">{t("Высокое")}</option>
            </select>
          </Field>
        </div>
        {scope === "ranges" && (
          <div className="range-field">
            <Field label={t("Диапазон страниц")}>
              <input
                value={range}
                onChange={(event) => setRange(event.target.value)}
                placeholder={
                  total >= 5 ? "1, 3–5" : total > 1 ? `1–${total}` : "1"
                }
                aria-invalid={invalidRange}
                aria-describedby="export-range-hint"
              />
            </Field>
            <span
              id="export-range-hint"
              className={`field-hint ${invalidRange ? "field-error" : ""}`}
            >
              {invalidRange
                ? t("Проверьте диапазон. Доступны страницы от 1 до {total}.", { total })
                : t("Отдельные номера пишите через запятую, диапазоны — через тире.")}
            </span>
          </div>
        )}
        {format === "pdf" && count > 1 && (
          <label className="checkbox-field split-pages">
            <input
              type="checkbox"
              checked={split}
              onChange={(event) => setSplit(event.target.checked)}
            />
            {t("Каждая страница отдельным PDF")}
          </label>
        )}
        {format === "jpg" && compression === "none" && (
          <p className="field-hint">
            {t("JPG сохраняется с максимальным качеством, с потерями.")}
          </p>
        )}
      </fieldset>
      {count > 0 && (
        <div
          className="export-summary"
          role="status"
          aria-label={t("Результат экспорта")}
        >
          <Files size={20} aria-hidden="true" />
          <div>
            <strong>
              {fileCountLabel(files, language)} {format.toUpperCase()} · {count} {t("стр.")}
            </strong>
            <span>
              {files === 1
                ? t("Имя файла и папку вы выберете в окне Windows.")
                : t("Имена файлов от Скан-001.{format} до Скан-{last}.{format}", { format, last: String(files).padStart(3, "0") })}
            </span>
          </div>
        </div>
      )}
      {error && (
        <div className="notice error" role="alert">
          <AlertCircle size={17} />
          <span>{error}</span>
        </div>
      )}
      <div className="dialog-actions">
        <Button onClick={close} disabled={busy}>
          {t("Отмена")}
        </Button>
        <Button
          icon={Save}
          className="primary"
          disabled={busy || !count}
          onClick={() =>
            save({
              format,
              compression,
              pages,
              separatePdfPages,
            })
          }
        >
          {busy
            ? t("Сохранение…")
            : files > 1
              ? t("Выбрать папку и сохранить")
              : t("Выбрать место и сохранить")}
        </Button>
      </div>
    </>
  );
}
