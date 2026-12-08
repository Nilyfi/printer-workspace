import { useI18n } from "./i18n";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { X, type LucideIcon } from "lucide-react";

export function Button({
  icon: Icon,
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: LucideIcon }) {
  return (
    <button
      type="button"
      className={`button ${className}`}
      {...props}
      title={
        props.title ?? (Icon && !children ? props["aria-label"] : undefined)
      }
    >
      {Icon && <Icon size={16} aria-hidden="true" />}
      {children}
    </button>
  );
}
export function PaperIllustration({
  icon: Icon,
  loading = false,
}: {
  icon: LucideIcon;
  loading?: boolean;
}) {
  return (
    <div className="paper-illustration" aria-hidden="true">
      <div className="illustration-sheet">
        <i />
        <i />
        <i />
      </div>
      <span className="illustration-tool">
        <Icon
          size={22}
          strokeWidth={1.7}
          className={loading ? "spin" : undefined}
        />
      </span>
    </div>
  );
}
export function Field({
  children,
  label,
  className = "",
}: {
  children: ReactNode;
  label: string;
  className?: string;
}) {
  return (
    <label className={`field ${className}`}>
      <span>{label}</span>
      {children}
    </label>
  );
}
export function ChoiceOption({
  group,
  value,
  label,
  description,
  icon: Icon,
  checked,
  disabled,
  onSelect,
}: {
  group: string;
  value: string;
  label: string;
  description?: string;
  icon: LucideIcon;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <label className="choice-option">
      <input
        type="radio"
        name={group}
        value={value}
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
      />
      <Icon aria-hidden="true" size={18} />
      <span>
        {label}
        {description && <small>{description}</small>}
      </span>
    </label>
  );
}
export function Modal({
  title,
  open,
  onClose,
  children,
  wide = false,
  className = "",
  sectionTitle,
}: {
  title: string;
  open: boolean;
  onClose?: () => void;
  children: ReactNode;
  wide?: boolean;
  className?: string;
  sectionTitle?: string;
}) {
  const { t } = useI18n();
  return (
    <Dialog.Root
      open={open}
      disablePointerDismissal={!onClose}
      onOpenChange={(next, event) => {
        if (!next && onClose) onClose();
        else event.cancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="modal-backdrop" />
        <Dialog.Viewport className="modal-viewport">
          <Dialog.Popup
            className={`modal ${wide ? "modal-wide" : ""} ${className}`}
          >
            <div className="modal-header">
              <Dialog.Title>{title}</Dialog.Title>
              {sectionTitle && (
                <span className="settings-breadcrumb">
                  <span aria-hidden="true">/</span>
                  {sectionTitle}
                </span>
              )}
              <Dialog.Close
                className="button icon-button"
                disabled={!onClose}
                aria-label={t("Закрыть: {title}", { title })}
                title={t("Закрыть: {title}", { title })}
              >
                <X size={16} aria-hidden="true" />
              </Dialog.Close>
            </div>
            {children}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
