import { Copy } from "lucide-react";
import { PreviewControls } from "./PreviewControls";

const plurals = new Intl.PluralRules("ru");
function sheetLabel(count: number) {
  const form = plurals.select(count);
  return `${count} ${form === "one" ? "лист" : form === "few" ? "листа" : "листов"}`;
}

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
  // Duplex pairs sides within each copy. An odd last side still needs a sheet.
  const sheetsPerCopy = duplex ? Math.ceil(sideCount / 2) : sideCount;
  return (
    <div className="print-preview-footer">
      <div className="paper-estimate" role="group" aria-label="Расход бумаги">
        <Copy size={18} aria-hidden="true" />
        <div>
          <strong>{sheetLabel(sheetsPerCopy * copies)}</strong>
          <span>
            {paperName && `${paperName} · `}
            {selectedPages} стр. × {copies} экз.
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
