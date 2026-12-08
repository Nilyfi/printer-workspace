import { useState } from "react";
import { AlertCircle, FileImage, FileText, Files, Save } from "lucide-react";
import {
  DEFAULT_EXPORT,
  type DocumentSession,
  type ExportOptions,
} from "@printer/contracts";
import { resolvePrintSelection } from "@printer/document-core";
import { Button, ChoiceOption, Field, Modal } from "./components";

const plurals = new Intl.PluralRules("ru");
export function fileCountLabel(count: number) {
  const form = plurals.select(count);
  return `${count} ${form === "one" ? "файл" : form === "few" ? "файла" : "файлов"}`;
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
  return (
    <Modal
      title="Сохранить документ"
      open={open}
      onClose={props.busy ? undefined : props.close}
    >
      <ExportForm {...props} />
    </Modal>
  );
}
function ExportForm({ session, busy, error, close, save }: ExportFormProps) {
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
          <legend>Формат</legend>
          <div className="choice-grid format-options">
            <ChoiceOption
              group="export-format"
              value="pdf"
              label="PDF"
              description="Документ"
              icon={FileText}
              checked={format === "pdf"}
              onSelect={() => setFormat("pdf")}
            />
            <ChoiceOption
              group="export-format"
              value="jpg"
              label="JPG"
              description="Изображение"
              icon={FileImage}
              checked={format === "jpg"}
              onSelect={() => setFormat("jpg")}
            />
          </div>
        </fieldset>
        <div className="form-grid">
          <Field label="Страницы">
            <select
              value={scope}
              onChange={(event) => setScope(event.target.value as typeof scope)}
            >
              <option value="all">Все страницы · {total}</option>
              <option value="selected" disabled={!current}>
                Текущая · {selectedIndex + 1}
              </option>
              <option value="ranges">Указать диапазон</option>
            </select>
          </Field>
          <Field label="Сжатие">
            <select
              value={compression}
              onChange={(event) =>
                setCompression(event.target.value as typeof compression)
              }
            >
              <option value="none">Нет</option>
              <option value="low">Низкое</option>
              <option value="medium">Среднее</option>
              <option value="high">Высокое</option>
            </select>
          </Field>
        </div>
        {scope === "ranges" && (
          <div className="range-field">
            <Field label="Диапазон страниц">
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
                ? `Проверьте диапазон. Доступны страницы от 1 до ${total}.`
                : "Отдельные номера пишите через запятую, диапазоны — через тире."}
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
            Каждая страница отдельным PDF
          </label>
        )}
        {format === "jpg" && compression === "none" && (
          <p className="field-hint">
            JPG сохраняется с максимальным качеством, с потерями.
          </p>
        )}
      </fieldset>
      {count > 0 && (
        <div
          className="export-summary"
          role="status"
          aria-label="Результат экспорта"
        >
          <Files size={20} aria-hidden="true" />
          <div>
            <strong>
              {fileCountLabel(files)} {format.toUpperCase()} · {count} стр.
            </strong>
            <span>
              {files === 1
                ? "Имя файла и папку вы выберете в окне Windows."
                : `Имена файлов от Скан-001.${format} до Скан-${String(files).padStart(3, "0")}.${format}`}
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
          Отмена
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
            ? "Сохранение…"
            : files > 1
              ? "Выбрать папку и сохранить"
              : "Выбрать место и сохранить"}
        </Button>
      </div>
    </>
  );
}
