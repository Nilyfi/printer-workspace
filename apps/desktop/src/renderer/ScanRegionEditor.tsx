import { useI18n } from "./i18n";
import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import type { CropRect } from "@printer/contracts";

type Handle = "nw" | "ne" | "sw" | "se" | "move";
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

export function ScanRegionEditor({
  url,
  widthMm,
  heightMm,
  rect,
  onChange,
}: {
  url: string;
  widthMm: number;
  heightMm: number;
  rect: CropRect;
  onChange: (rect: CropRect) => void;
}) {
  const { t } = useI18n();
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    handle: Handle;
    x: number;
    y: number;
    rect: CropRect;
  } | null>(null);
  const [active, setActive] = useState(false);
  const begin = (event: PointerEvent<HTMLElement>, handle: Handle) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { handle, x: event.clientX, y: event.clientY, rect };
    setActive(true);
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const initial = drag.current,
      bounds = surface.current?.getBoundingClientRect();
    if (!initial || !bounds?.width || !bounds.height) return;
    const dx = ((event.clientX - initial.x) / bounds.width) * widthMm;
    const dy = ((event.clientY - initial.y) / bounds.height) * heightMm;
    const original = initial.rect;
    if (initial.handle === "move") {
      onChange({
        ...original,
        x: clamp(original.x + dx, 0, widthMm - original.width),
        y: clamp(original.y + dy, 0, heightMm - original.height),
      });
      return;
    }
    let left = original.x,
      top = original.y,
      right = left + original.width,
      bottom = top + original.height;
    if (initial.handle.includes("w")) left = clamp(left + dx, 0, right - 1);
    if (initial.handle.includes("e"))
      right = clamp(right + dx, left + 1, widthMm);
    if (initial.handle.includes("n")) top = clamp(top + dy, 0, bottom - 1);
    if (initial.handle.includes("s"))
      bottom = clamp(bottom + dy, top + 1, heightMm);
    onChange({ x: left, y: top, width: right - left, height: bottom - top });
  };
  const end = () => {
    drag.current = null;
    setActive(false);
  };
  return (
    <div
      className="scan-region-viewport"
      style={{ "--region-ratio": widthMm / heightMm } as CSSProperties}
    >
      <div
        ref={surface}
        className={`scan-region-surface ${active ? "is-dragging" : ""}`}
      >
        <img
          src={url}
          alt={t("Предпросмотр всей области сканера")}
          draggable={false}
        />
        <svg
          className="scan-region-dimming"
          viewBox={`0 0 ${widthMm} ${heightMm}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d={`M0 0H${widthMm}V${heightMm}H0Z M${rect.x} ${rect.y}H${rect.x + rect.width}V${rect.y + rect.height}H${rect.x}Z`}
          />
        </svg>
        <div
          className="scan-region-frame"
          style={{
            left: `${(rect.x / widthMm) * 100}%`,
            top: `${(rect.y / heightMm) * 100}%`,
            width: `${(rect.width / widthMm) * 100}%`,
            height: `${(rect.height / heightMm) * 100}%`,
          }}
          onPointerDown={(e) => begin(e, "move")}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
        >
          {(["nw", "ne", "sw", "se"] as const).map((handle, i) => (
            <button
              key={handle}
              type="button"
              className={`scan-region-handle scan-region-${handle}`}
              aria-label={t("Угол области {number}", { number: i + 1 })}
              onPointerDown={(e) => {
                e.stopPropagation();
                begin(e, handle);
              }}
              onPointerMove={(e) => {
                e.stopPropagation();
                move(e);
              }}
              onPointerUp={end}
              onPointerCancel={end}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 5 : 1;
                const dx =
                  e.key === "ArrowLeft"
                    ? -step
                    : e.key === "ArrowRight"
                      ? step
                      : 0;
                const dy =
                  e.key === "ArrowUp"
                    ? -step
                    : e.key === "ArrowDown"
                      ? step
                      : 0;
                if (!dx && !dy) return;
                e.preventDefault();
                let left = rect.x,
                  top = rect.y,
                  right = left + rect.width,
                  bottom = top + rect.height;
                if (handle.includes("w")) left = clamp(left + dx, 0, right - 1);
                else right = clamp(right + dx, left + 1, widthMm);
                if (handle.includes("n")) top = clamp(top + dy, 0, bottom - 1);
                else bottom = clamp(bottom + dy, top + 1, heightMm);
                onChange({
                  x: left,
                  y: top,
                  width: right - left,
                  height: bottom - top,
                });
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
