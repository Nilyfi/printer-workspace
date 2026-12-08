import { contextBridge, ipcRenderer } from "electron";
import type { PrinterBridge, AppEvent } from "@printer/contracts";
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
contextBridge.exposeInMainWorld("windowChrome", {
  setTheme: (theme: string) => ipcRenderer.send("printer:window-theme", theme),
});
