import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";

/** The same settings pane is a sidebar on desktop and a drawer on smaller windows. */
export function useInspector() {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);

  function show(event: MouseEvent<HTMLButtonElement>) {
    opener.current = event.currentTarget;
    setOpen(true);
  }
  function close() {
    setOpen(false);
    if (open) opener.current?.focus({ preventScroll: true });
  }
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape" && open && !event.defaultPrevented) {
      event.preventDefault();
      close();
    }
  }
  useEffect(() => {
    if (open)
      panel.current
        ?.querySelector<HTMLButtonElement>(".inspector-heading button")
        ?.focus({ preventScroll: true });
  }, [open]);
  return { open, show, close, panel, onKeyDown };
}
