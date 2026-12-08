import { build, Platform } from "electron-builder";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const run = (exe, args) => {
  const r = spawnSync(exe, args, {
    cwd: root,
    stdio: "inherit",
    windowsHide: true,
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run(process.execPath, ["scripts/build-icon.mjs"]);
const localDotnet = path.join(root, ".tools/dotnet/dotnet.exe");
const dotnet = process.env.PRINTER_DOTNET ?? (existsSync(localDotnet) ? localDotnet : "dotnet");
const workerProject = "native/Printer.Worker/Printer.Worker.csproj";
run(dotnet, ["clean", workerProject, "-c", "Release", "-r", "win-x64", "-v", "quiet"]);
run(dotnet, [
  "publish",
  workerProject,
  "-c",
  "Release",
  "-r",
  "win-x64",
  "--self-contained",
  "true",
  "-p:DebugType=None",
  "-p:DebugSymbols=false",
  "-o",
  "native/Printer.Worker/publish",
]);
run(process.execPath, ["scripts/build.mjs"]);
run(process.execPath, ["scripts/collect-licenses.mjs"]);
await build({
  publish: "never",
  targets: Platform.WINDOWS.createTarget(["nsis", "dir"]),
  projectDir: root,
  config: {
    appId: "local.printer.workspace",
    productName: "Printer Workspace",
    directories: { output: "release" },
    extraMetadata: {
      main: "dist/main/index.cjs",
      description: "Локальная печать и сканирование",
      author: "Printer Workspace",
    },
    files: [
      "dist/**/*",
      "assets/**/*",
      "package.json",
      "LICENSE",
      "licenses/**/*",
      "calibration/**/*",
    ],
    extraResources: [
      { from: "native/Printer.Worker/publish", to: "worker", filter: ["**/*", "!**/*.pdb"] },
    ],
    asar: true,
    asarUnpack: ["node_modules/sharp/**/*", "node_modules/@img/**/*"],
    win: { icon: "assets/app.ico", signExecutable: false, target: "nsis" },
    nsis: {
      artifactName: "Printer-Workspace-Setup-${version}.${ext}",
      differentialPackage: true,
      installerIcon: "assets/app.ico",
      uninstallerIcon: "assets/app.ico",
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      deleteAppDataOnUninstall: false,
      createDesktopShortcut: true,
    },
    forceCodeSigning: false,
    publish: {
      provider: "github",
      owner: "Nilyfi",
      repo: "printer-workspace",
      protocol: "https",
      private: false,
    },
  },
});
