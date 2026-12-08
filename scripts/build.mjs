import { build } from "esbuild";
import { build as viteBuild } from "vite";
import react from "@vitejs/plugin-react";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
process.chdir(repoRoot);
await mkdir("dist/main", { recursive: true });
await build({
  absWorkingDir: repoRoot,
  entryPoints: ["apps/desktop/src/main/index.ts"],
  outfile: "dist/main/index.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron", "electron-updater", "sharp"],
  sourcemap: true,
});
await build({
  absWorkingDir: repoRoot,
  entryPoints: ["apps/desktop/src/preload/index.ts"],
  outfile: "dist/preload/index.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron"],
  sourcemap: true,
});
await viteBuild({
  root: path.join(repoRoot, "apps/desktop"),
  base: "./",
  plugins: [react()],
  build: { outDir: path.join(repoRoot, "dist/renderer"), emptyOutDir: true },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
