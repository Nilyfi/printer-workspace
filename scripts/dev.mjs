import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const build = spawn(process.execPath, ["scripts/build.mjs"], {
  stdio: "inherit",
});
build.on("exit", async (code) => {
  if (code) process.exit(code);
  const { default: electron } = await import("electron");
  const child = spawn(electron, ["dist/main/index.cjs"], {
    stdio: "inherit",
    env: process.env,
  });
  child.on("exit", (code) => process.exit(code ?? 0));
});
