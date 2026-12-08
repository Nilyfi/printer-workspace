import { useI18n } from "./i18n";
import { useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Maximize,
  MoveHorizontal,
} from "lucide-react";
import { Button } from "./components";

const pageLabels = {
  page: [
    "Страница",
    "Номер страницы",
    "Предыдущая страница",
    "Следующая страница",
  ],
  sheet: ["Лист", "Номер листа", "Предыдущий лист", "Следующий лист"],
  side: ["Сторона", "Номер стороны", "Предыдущая сторона", "Следующая сторона"],
} as const;

export function PreviewControls({
  unit,
  page,
  count,
  onPage,
  fitWidth,
  onToggleWidth,
  hasPreview,
  disabled = false,
}: {
  unit: keyof typeof pageLabels;
  page: number;
  count: number;
  onPage: (page: number) => void;
  fitWidth: boolean;
  onToggleWidth: () => void;
  hasPreview: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  const [label, inputLabel, previous, next] = pageLabels[unit].map((label) => t(label));
  const commitPage = () => {
    if (draft === null) return;
    const number = Number(draft);
    if (!disabled && draft.trim() && Number.isSafeInteger(number)) {
      const target = Math.max(1, Math.min(number, count));
      if (target !== page) onPage(target);
    }
    setDraft(null);
  };
  return (
    <div className="preview-controls">
      {count > 1 ? (
        <div
          className="sheet-navigation"
          role="group"
          aria-label={t("Навигация по предпросмотру")}
        >
          <Button
            icon={ChevronLeft}
            aria-label={previous}
            disabled={disabled || page <= 1}
            onClick={() => onPage(page - 1)}
          />
          <label>
            <span>{label}</span>
            <input
              type="number"
              min={1}
              max={count}
              step={1}
              disabled={disabled}
              aria-label={inputLabel}
              value={draft ?? page}
              style={{ width: `calc(${String(count).length}ch + 18px)` }}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commitPage}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitPage();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setDraft(null);
                }
              }}
            />
            <span>{t("из ")}{count}</span>
          </label>
          <Button
            icon={ChevronRight}
            aria-label={next}
            disabled={disabled || page >= count}
            onClick={() => onPage(page + 1)}
          />
        </div>
      ) : (
        unit === "page" && <span className="single-page-label">{t("Страница 1")}</span>
      )}
      <Button
        icon={fitWidth ? Maximize : MoveHorizontal}
        aria-label={fitWidth ? t("Показать лист целиком") : t("Увеличить по ширине")}
        aria-pressed={fitWidth}
        disabled={!hasPreview && !fitWidth}
        onClick={onToggleWidth}
      />
    </div>
  );
}
