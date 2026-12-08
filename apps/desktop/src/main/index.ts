import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  protocol,
  shell,
} from "electron";
import path from "node:path";
import { existsSync } from "node:fs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { ApplicationHost, type FileDialogs } from "./application";
import { WorkerClient } from "./worker-client";
import { validateCall } from "./ipc-validation";
import type { ReloadProfile } from "@printer/contracts";

app.setName("Printer Workspace");
app.setAppUserModelId("local.printer.workspace");
app.setPath(
  "userData",
  process.env.PRINTER_DATA_DIR
    ? path.resolve(process.env.PRINTER_DATA_DIR)
    : path.join(app.getPath("appData"), "Printer Workspace"),
);
protocol.registerSchemesAsPrivileged([
  {
    scheme: "app-asset",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);
let win: BrowserWindow | null = null,
  worker: WorkerClient | undefined;
const root = path.resolve(__dirname, "../..");
const workerPath = app.isPackaged
  ? path.join(process.resourcesPath, "worker", "Printer.Worker.exe")
  : path.join(
      root,
      "native",
      "Printer.Worker",
      "publish",
      "Printer.Worker.exe",
    );
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
  void app
    .whenReady()
    .then(async () => {
      const data = app.getPath("userData");
      await mkdir(data, { recursive: true });
      let lastFolder = app.getPath("documents");
      try {
        const settings = JSON.parse(
          await readFile(path.join(data, "ui-settings.json"), "utf8"),
        );
        if (
          typeof settings.lastFolder === "string" &&
          existsSync(settings.lastFolder)
        )
          lastFolder = settings.lastFolder;
      } catch {}
      const remember = async (folder: string) => {
        lastFolder = folder;
        await writeFile(
          path.join(data, "ui-settings.json"),
          JSON.stringify({ lastFolder }),
        );
      };
      const dialogs: FileDialogs = {
        showInFolder: (file) => shell.showItemInFolder(file),
        chooseInputs: async () => {
          const r = await dialog.showOpenDialog(win!, {
            title: "Открыть PDF или изображения",
            defaultPath: lastFolder,
            properties: ["openFile", "multiSelections"],
            filters: [
              {
                name: "PDF и изображения",
                extensions: ["pdf", "jpg", "jpeg", "png"],
              },
            ],
          });
          if (r.canceled) return null;
          if (r.filePaths[0]) await remember(path.dirname(r.filePaths[0]));
          return r.filePaths;
        },
        chooseSave: async (extension) => {
          const r = await dialog.showSaveDialog(win!, {
            title: "Сохранить документ",
            defaultPath: path.join(lastFolder, `Скан.${extension}`),
            filters: [
              { name: extension.toUpperCase(), extensions: [extension] },
            ],
            properties: ["createDirectory", "showOverwriteConfirmation"],
          });
          if (r.canceled || !r.filePath) return null;
          await remember(path.dirname(r.filePath));
          return r.filePath;
        },
        chooseDirectory: async () => {
          const r = await dialog.showOpenDialog(win!, {
            title: "Выберите папку для отдельных страниц",
            defaultPath: lastFolder,
            properties: ["openDirectory", "createDirectory"],
          });
          if (r.canceled || !r.filePaths[0]) return null;
          await remember(r.filePaths[0]);
          return r.filePaths[0];
        },
        confirmOverwrite: async (files) =>
          (
            await dialog.showMessageBox(win!, {
              type: "question",
              title: "Замена файлов",
              message: `Заменить существующие файлы (${files.length})?`,
              detail: files
                .slice(0, 8)
                .map((f) => path.basename(f))
                .join("\n"),
              buttons: ["Отмена", "Заменить"],
              defaultId: 0,
              cancelId: 0,
            })
          ).response === 1,
        confirmNew: async () =>
          (
            await dialog.showMessageBox(win!, {
              type: "question",
              title: "Новый документ",
              message: "Начать новый документ?",
              detail:
                "Текущие сканы больше не будут открыты в рабочем окне. При необходимости сначала сохраните их.",
              buttons: ["Отмена", "Новый документ"],
              defaultId: 0,
              cancelId: 0,
            })
          ).response === 1,
      };
      let reloadProfile: ReloadProfile | undefined;
      try {
        reloadProfile = JSON.parse(
          await readFile(path.join(root, "calibration/hp-m183fw.json"), "utf8"),
        ) as ReloadProfile;
      } catch {}
      worker = new WorkerClient(workerPath);
      const host = new ApplicationHost(data, worker, dialogs, reloadProfile);
      await host.init();
      protocol.handle("app-asset", async (request) => {
        try {
          const url = new URL(request.url);
          if (url.hostname !== "asset" || url.pathname.split("/").length !== 2)
            return new Response("Not found", { status: 404 });
          const id = decodeURIComponent(url.pathname.slice(1)),
            file = host.assets.get(id);
          const content = await readFile(file);
          const mime =
            path.extname(file) === ".pdf"
              ? "application/pdf"
              : path.extname(file) === ".png"
                ? "image/png"
                : "image/jpeg";
          return new Response(new Uint8Array(content), {
            headers: {
              "Content-Type": mime,
              "Access-Control-Allow-Origin": "*",
              "Cache-Control": "private, max-age=3600",
            },
          });
        } catch {
          return new Response("Not found", { status: 404 });
        }
      });
      const captionColors = () => ({
        color: "#00000000",
        symbolColor: nativeTheme.shouldUseDarkColors ? "#ededf0" : "#242427",
      });
      win = new BrowserWindow({
        icon: path.join(root, "assets", "app.ico"),
        width: 1280,
        height: 850,
        minWidth: 800,
        minHeight: 600,
        backgroundColor: "#111111",
        title: "Принтер",
        titleBarStyle: "hidden",
        titleBarOverlay: { ...captionColors(), height: 40 },
        autoHideMenuBar: true,
        webPreferences: {
          preload: path.join(root, "dist", "preload", "index.cjs"),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webSecurity: true,
        },
      });
      const renderer = path.join(root, "dist", "renderer", "index.html");
      nativeTheme.on("updated", () => win?.setTitleBarOverlay(captionColors()));
      ipcMain.on("printer:window-theme", (event, theme: unknown) => {
        if (
          win &&
          event.sender === win.webContents &&
          event.senderFrame === win.webContents.mainFrame &&
          (theme === "light" || theme === "dark" || theme === "system")
        )
          nativeTheme.themeSource = theme;
      });
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (event, url) => {
        if (url !== `file://${renderer.replaceAll("\\", "/")}`)
          event.preventDefault();
      });
      ipcMain.handle(
        "printer:call",
        async (event, method: unknown, args: unknown) => {
          if (
            !win ||
            event.sender !== win.webContents ||
            event.senderFrame !== win.webContents.mainFrame ||
            typeof method !== "string"
          )
            throw Error("Недоступная операция");
          const parsed = validateCall(method, args);
          const handler = (
            host as unknown as Record<string, (...a: unknown[]) => unknown>
          )[method];
          try {
            return await handler!.apply(host, parsed);
          } catch (e) {
            throw Error(
              (e as Error).message || "Не удалось выполнить операцию",
            );
          }
        },
      );
      host.subscribe((event) => {
        if (win && !win.isDestroyed())
          win.webContents.send("printer:event", event);
      });
      void host.listDevices().catch(() => {});
      await win.loadFile(renderer);
      win.on("closed", () => {
        win = null;
      });
    })
    .catch((error) => {
      dialog.showErrorBox(
        "Не удалось запустить приложение",
        (error as Error).message,
      );
      app.exit(1);
    });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => worker?.dispose());
}
