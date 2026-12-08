# Printer Workspace

[Русский](README.md)

A local Windows x64 app for printing and scanning. Scan a document, put its pages in order, and save or print it without signing in.

[Download the installer](https://github.com/Nilyfi/printer-workspace/releases/latest)

Choose English or Russian in **Settings → Appearance**.

Starting with 0.1.11, the installed app checks GitHub for updates. Open **Settings → Updates** to download an update, then restart when you are ready. If you have 0.1.10, run the new installer manually. Your scan workspace and app settings are preserved.

## Features

- Scan from the glass or automatic document feeder when the Windows WIA driver supports it. Choose the area, resolution, and color mode.
- Crop, straighten perspective, rotate, and reorder pages. Export all or selected pages to PDF or JPG.
- Print PDF, JPG, PNG, and current scans with a preview. Choose page ranges, copies, scaling, and pages per sheet.
- Restore your working document after restarting.

## Compatibility

The app uses Windows print queues and WIA scanners. USB printing and scanning, toner levels, and a manual two-sided printing profile have been tested on the HP Color LaserJet Pro MFP M183fw. Compatibility with other devices depends on their Windows drivers.

## Build and contribute

Use Windows x64, Node.js 24+, and the .NET 10 SDK.

```powershell
npm ci
npx install-electron
npm run package:win
npm run verify:package
```

The installer, `latest.yml`, and `.exe.blockmap` are generated in `release`. Upload those three files under their original names when publishing an update. Exact dependency sources are listed in [SOURCES.md](licenses/SOURCES.md).

Pull requests are welcome, including support for more printers and scanners. For hardware changes, include the model, connection type, and what you tested.

The app is licensed under [MIT](LICENSE). See the [third-party notices](licenses/THIRD-PARTY-NOTICES.txt) for bundled dependencies.
