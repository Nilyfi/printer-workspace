import { quantityLabel, useI18n } from "./i18n";
import { Copy } from "lucide-react";
import { PreviewControls } from "./PreviewControls";

export function PrintPreviewFooter({
  page,
  sideCount,
  selectedPages,
  copies,
  duplex,
  paperName,
  onPage,
  fitWidth,
  onToggleWidth,
  hasPreview,
}: {
  page: number;
  sideCount: number;
  selectedPages: number;
  copies: number;
  duplex: boolean;
  paperName?: string;
  onPage: (page: number) => void;
  fitWidth: boolean;
  onToggleWidth: () => void;
  hasPreview: boolean;
}) {
  const { language, t } = useI18n();
  // Duplex pairs sides within each copy. An odd last side still needs a sheet.
  const sheetsPerCopy = duplex ? Math.ceil(sideCount / 2) : sideCount;
  return (
    <div className="print-preview-footer">
      <div className="paper-estimate" role="group" aria-label={t("Расход бумаги")}>
        <Copy size={18} aria-hidden="true" />
        <div>
          <strong>{quantityLabel(language, sheetsPerCopy * copies, ["лист", "листа", "листов"])}</strong>
          <span>
            {paperName && `${paperName} · `}
            {t("{pages} стр. × {copies} экз.", { pages: selectedPages, copies })}
          </span>
        </div>
      </div>
      <PreviewControls
        unit={duplex ? "side" : "sheet"}
        page={page}
        count={sideCount}
        onPage={onPage}
        fitWidth={fitWidth}
        onToggleWidth={onToggleWidth}
        hasPreview={hasPreview}
      />
    </div>
  );
}
