# Sources for the Windows x64 release

## NAPS2 1.6.0

NAPS2.Sdk, NAPS2.Sdk.Worker.Win32, NAPS2.Images.Gdi, NAPS2.Images, NAPS2.Internals and NAPS2.Escl are built from [commit f914a4ec2af090aca4fa55eb3242ec91641482c3](https://github.com/cyanfish/naps2/commit/f914a4ec2af090aca4fa55eb3242ec91641482c3). The [NAPS2 source archive](https://github.com/Nilyfi/printer-workspace/releases/download/v0.1.10/NAPS2-1.6.0-source.zip) is available alongside the installer.

## sharp 0.35.5 and libvips 8.18.7

- [sharp v0.35.5 source](https://github.com/lovell/sharp/tree/51a990faa26ade5586a4934ac9673c98d8893326), including the Windows x64 npm package.
- [sharp-libvips 1.3.4 sources and version manifest](https://github.com/lovell/sharp-libvips/tree/ebb95f8add54eee8bed840e3fb587e4cbec857d7) and its [Windows build recipe](https://github.com/lovell/sharp-libvips/blob/ebb95f8add54eee8bed840e3fb587e4cbec857d7/build/win.sh).
- [libvips 8.18.7 source](https://github.com/libvips/libvips/tree/24ad4d042940e6bf99a68871ba886ca8847c9c82) and the [pinned MXE build, patches and dependency recipes](https://github.com/libvips/build-win64-mxe/tree/ef19ca09af2453d127453d677c849ccb37cf5694) used for the Windows DLLs.
- [Source and build recipe archives](https://github.com/Nilyfi/printer-workspace/releases/download/v0.1.10/libvips-8.18.7-sources.zip) are available alongside the installer. The version manifest and MXE recipes in the bundle identify the other libraries built into the DLL and give their upstream download locations.

## PDFium

[NAPS2.Pdfium.Binaries 1.3.0](https://github.com/cyanfish/naps2-pdfium/tree/2b189e0edae6c0b4f9bdd97681bde8eea8b44661) publishes its PDFium version, runtime binaries and build configuration. The PDFium project source and notices are at [pdfium.googlesource.com/pdfium](https://pdfium.googlesource.com/pdfium/).
