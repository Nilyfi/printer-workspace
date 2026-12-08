/// <reference types="vite/client" />
import type { PrinterBridge } from "@printer/contracts";
declare global {
  interface Window {
    printer: PrinterBridge;
    windowChrome?: { setTheme(theme: "system" | "light" | "dark"): void };
  }
}
export {};
