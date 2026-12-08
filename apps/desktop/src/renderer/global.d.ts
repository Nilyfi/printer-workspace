/// <reference types="vite/client" />
import type { PrinterBridge } from "@printer/contracts";
import type { PrinterPreferencesBridge, PrinterUpdatesBridge } from "../shared/window-bridge";
declare global {
  interface Window {
    printer: PrinterBridge;
    printerPreferences?: PrinterPreferencesBridge;
    printerUpdates?: PrinterUpdatesBridge;
    windowChrome?: { setTheme(theme: "system" | "light" | "dark"): void };
  }
}
export {};
