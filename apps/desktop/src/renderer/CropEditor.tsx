import { useI18n } from "./i18n";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { CropRect, PerspectiveQuad } from "@printer/contracts";
import { validateQuad } from "@printer/document-core";
import { Field } from "./components";
import "./styles/perspective-editor.css";

export function clampCrop(
  rect: CropRect,
  width: number,
  height: number,
): CropRect {
  const x = Math.max(
    0,
    Math.min(width - 1, Number.isFinite(rect.x) ? Math.round(rect.x) : 0),
  );
  const y = Math.max(
    0,
    Math.min(height - 1, Number.isFinite(rect.y) ? Math.round(rect.y) : 0),
  );
  return {
    x,
    y,
    width: Math.max(1, Math.min(width - x, Math.round(rect.width) || 1)),
    height: Math.max(1, Math.min(height - y, Math.round(rect.height) || 1)),
  };
}
type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
const handles: [Handle, string][] = [
  ["nw", "Верхний левый угол"],
  ["n", "Верхний край"],
  ["ne", "Верхний правый угол"],
  ["e", "Правый край"],
  ["se", "Нижний правый угол"],
  ["s", "Нижний край"],
  ["sw", "Нижний левый угол"],
  ["w", "Левый край"],
];
export function CropEditor({
  url,
  width,
  height,
  rect,
  onChange,
  showFields = true,
  quad,
  onQuadChange,
}: {
  url: string;
  width: number;
  height: number;
  rect: CropRect;
  onChange: (rect: CropRect) => void;
  showFields?: boolean;
  quad?: PerspectiveQuad;
  onQuadChange?: (quad: PerspectiveQuad) => void;
}) {
  const { t } = useI18n();
  const frame = useRef<HTMLDivElement>(null);
  const resize = (handle: Handle, x: number, y: number, current: CropRect) => {
    let left = current.x,
      top = current.y,
      right = left + current.width,
      bottom = top + current.height;
    if (handle.includes("w")) left = Math.max(0, Math.min(right - 1, x));
    if (handle.includes("e")) right = Math.min(width, Math.max(left + 1, x));
    if (handle.includes("n")) top = Math.max(0, Math.min(bottom - 1, y));
    if (handle.includes("s")) bottom = Math.min(height, Math.max(top + 1, y));
    onChange(
      clampCrop(
        { x: left, y: top, width: right - left, height: bottom - top },
        width,
        height,
      ),
    );
  };
  const pointer = (event: PointerEvent<HTMLButtonElement>, handle: Handle) => {
    event.preventDefault();
    const bounds = frame.current?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return;
    const target = event.currentTarget,
      initial = { ...rect };
    target.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) =>
      resize(
        handle,
        ((e.clientX - bounds.left) / bounds.width) * width,
        ((e.clientY - bounds.top) / bounds.height) * height,
        initial,
      );
    const end = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", end);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);
  };
  const keyboard = (
    event: KeyboardEvent<HTMLButtonElement>,
    handle: Handle,
  ) => {
    if (
      !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
    )
      return;
    event.preventDefault();
    const delta = event.shiftKey ? 10 : 1;
    const x =
      (handle.includes("w") ? rect.x : rect.x + rect.width) +
      (event.key === "ArrowLeft"
        ? -delta
        : event.key === "ArrowRight"
          ? delta
          : 0);
    const y =
      (handle.includes("n") ? rect.y : rect.y + rect.height) +
      (event.key === "ArrowUp"
        ? -delta
        : event.key === "ArrowDown"
          ? delta
          : 0);
    resize(handle, x, y, rect);
  };
  if (quad && onQuadChange)
    return (
      <PerspectiveEditor
        url={url}
        width={width}
        height={height}
        quad={quad}
        onChange={onQuadChange}
      />
    );
  return (
    <div className="crop-editor">
      <div
        ref={frame}
        className="crop-image"
        style={
          {
            aspectRatio: `${width}/${height}`,
            "--crop-ratio": width / height,
          } as CSSProperties
        }
      >
        <img
          src={url}
          alt={t("Исходная страница для выбора границ")}
          draggable={false}
        />
        <svg
          className="crop-dimming"
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            fill="#0006"
            fillRule="evenodd"
            d={`M0 0H${width}V${height}H0Z M${rect.x} ${rect.y}H${rect.x + rect.width}V${rect.y + rect.height}H${rect.x}Z`}
          />
        </svg>
        <div
          className="crop-box"
          style={{
            left: `${(rect.x / width) * 100}%`,
            top: `${(rect.y / height) * 100}%`,
            width: `${(rect.width / width) * 100}%`,
            height: `${(rect.height / height) * 100}%`,
          }}
          aria-label={t("Область обрезки")}
        >
          {handles.map(([handle, label]) => (
            <button
              key={handle}
              type="button"
              className={`crop-handle handle-${handle}`}
              aria-label={t(label)}
              onPointerDown={(event) => pointer(event, handle)}
              onKeyDown={(event) => keyboard(event, handle)}
            />
          ))}
        </div>
      </div>
      {showFields && (
        <div
          className="crop-fields"
          aria-label={t("Координаты обрезки в пикселях исходника")}
        >
          {(
            [
              ["x", t("Слева, px")],
              ["y", t("Сверху, px")],
              ["width", t("Ширина, px")],
              ["height", t("Высота, px")],
            ] as const
          ).map(([key, label]) => (
            <CropField
              key={key}
              label={label}
              min={key === "x" || key === "y" ? 0 : 1}
              max={key === "x" || key === "width" ? width : height}
              value={rect[key]}
              onChange={(value) =>
                onChange(clampCrop({ ...rect, [key]: value }, width, height))
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}

function PerspectiveEditor({
  url,
  width,
  height,
  quad,
  onChange,
}: {
  url: string;
  width: number;
  height: number;
  quad: PerspectiveQuad;
  onChange: (quad: PerspectiveQuad) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const { t } = useI18n();
  const frame = useRef<HTMLDivElement>(null);
  const latest = useRef(quad);
  latest.current = quad;
  const [available, setAvailable] = useState({ width: 1, height: 1 });
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () =>
      setAvailable({
        width: Math.max(1, element.clientWidth - 44),
        height: Math.max(1, element.clientHeight - 44),
      });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scale = Math.min(available.width / width, available.height / height);
  const updateCorner = (index: number, x: number, y: number) => {
    const next = latest.current.map((p, i) =>
      i === index
        ? {
            x: Math.max(0, Math.min(width, x)),
            y: Math.max(0, Math.min(height, y)),
          }
        : { ...p },
    ) as PerspectiveQuad;
    try {
      validateQuad(next, { width, height });
    } catch {
      return;
    }
    latest.current = next;
    onChange(next);
  };
  const pointer = (event: PointerEvent<HTMLButtonElement>, index: number) => {
    event.preventDefault();
    const bounds = frame.current?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return;
    const button = event.currentTarget;
    button.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) =>
      updateCorner(
        index,
        ((e.clientX - bounds.left) / bounds.width) * width,
        ((e.clientY - bounds.top) / bounds.height) * height,
      );
    const end = () => {
      button.removeEventListener("pointermove", move);
      button.removeEventListener("pointerup", end);
      button.removeEventListener("pointercancel", end);
      button.removeEventListener("lostpointercapture", end);
    };
    button.addEventListener("pointermove", move);
    button.addEventListener("pointerup", end);
    button.addEventListener("pointercancel", end);
    button.addEventListener("lostpointercapture", end);
  };
  const keyboard = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = event.shiftKey ? 10 : 1;
    const dx =
      event.key === "ArrowLeft"
        ? -delta
        : event.key === "ArrowRight"
          ? delta
          : 0;
    const dy =
      event.key === "ArrowUp" ? -delta : event.key === "ArrowDown" ? delta : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    updateCorner(index, quad[index].x + dx, quad[index].y + dy);
  };
  const points = quad.map((p) => `${p.x},${p.y}`).join(" ");
  return (
    <div
      className="perspective-editor"
      ref={container}
      aria-label={t("Выравнивание по четырём углам")}
    >
      <div
        className="perspective-image"
        ref={frame}
        style={{ width: width * scale, height: height * scale }}
      >
        <img
          src={url}
          draggable={false}
          alt={t("Исходная страница для выбора четырёх углов")}
        />
        <svg
          className="perspective-overlay"
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            fill="#0008"
            fillRule="evenodd"
            d={`M0 0H${width}V${height}H0Z M${quad.map((p) => `${p.x} ${p.y}`).join("L")}Z`}
          />
          <polygon
            points={points}
            fill="none"
            stroke="#44a8ff"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {[
          t("Верхний левый угол"),
          t("Верхний правый угол"),
          t("Нижний правый угол"),
          t("Нижний левый угол"),
        ].map((label, index) => (
          <button
            key={label}
            className="perspective-corner"
            aria-label={t(label)}
            type="button"
            style={{
              left: `${(quad[index].x / width) * 100}%`,
              top: `${(quad[index].y / height) * 100}%`,
            }}
            onPointerDown={(e) => pointer(e, index)}
            onKeyDown={(e) => keyboard(e, index)}
          />
        ))}
      </div>
    </div>
  );
}
function CropField({
  label,
  min,
  max,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(String(value));
  }, [value]);
  return (
    <Field label={label}>
      <input
        type="number"
        min={min}
        max={max}
        value={draft}
        onFocus={() => {
          focused.current = true;
        }}
        onChange={(event) => {
          setDraft(event.target.value);
          if (
            event.target.value !== "" &&
            Number.isFinite(event.target.valueAsNumber)
          )
            onChange(event.target.valueAsNumber);
        }}
        onBlur={() => {
          focused.current = false;
          setDraft(String(value));
        }}
      />
    </Field>
  );
}
