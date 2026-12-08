import { contextBridge, ipcRenderer } from "electron";
import type { PrinterBridge, AppEvent } from "@printer/contracts";
import type { PrinterPreferencesBridge, PrinterUpdatesBridge } from "../shared/window-bridge";
import type { UpdateState } from "../shared/update-contract";
const methods = [
  "getState",
  "listDevices",
  "getPrinterSupplies",
  "applyCommand",
  "startScan",
  "previewScan",
  "cancelJob",
  "importFiles",
  "saveDocument",
  "revealLastExport",
  "newDocument",
  "createPrintFromScan",
  "openPrintFiles",
  "updatePrintSettings",
  "getPagePreview",
  "getPrintPreview",
  "submitPrint",
  "continueDuplex",
  "abandonDuplex",
] as const;
const bridge = {
  ...Object.fromEntries(
    methods.map((method) => [
      method,
      (...args: unknown[]) => ipcRenderer.invoke("printer:call", method, args),
    ]),
  ),
  subscribe: (listener: (event: AppEvent) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, value: AppEvent) =>
      listener(value);
    ipcRenderer.on("printer:event", handler);
    return () => {
      ipcRenderer.removeListener("printer:event", handler);
    };
  },
};
contextBridge.exposeInMainWorld("printer", bridge as unknown as PrinterBridge);
const preferences: PrinterPreferencesBridge = {
  getLanguage: () => ipcRenderer.invoke("printer:get-language"),
  setLanguage: (language) => ipcRenderer.invoke("printer:set-language", language),
};
contextBridge.exposeInMainWorld("printerPreferences", preferences);
const updates: PrinterUpdatesBridge = {
  getState: () => ipcRenderer.invoke("printer:updates:get"),
  check: () => ipcRenderer.invoke("printer:updates:check"),
  download: () => ipcRenderer.invoke("printer:updates:download"),
  install: () => ipcRenderer.invoke("printer:updates:install"),
  openRelease: () => ipcRenderer.invoke("printer:updates:open-release"),
  subscribe(listener) {
    const handler = (_event: Electron.IpcRendererEvent, state: UpdateState) => listener(state);
    ipcRenderer.on("printer:updates:state", handler);
    return () => { ipcRenderer.removeListener("printer:updates:state", handler); };
  },
};
contextBridge.exposeInMainWorld("printerUpdates", updates);
contextBridge.exposeInMainWorld("windowChrome", {
  setTheme: (theme: string) => ipcRenderer.send("printer:window-theme", theme),
});
