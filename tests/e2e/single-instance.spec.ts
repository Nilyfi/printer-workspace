import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
} from "@playwright/test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
test("a second launch focuses the existing owner instead of opening another recovery writer", async () => {
  const data = await mkdtemp(path.join(tmpdir(), "printer-single-"));
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (e): e is [string, string] => e[1] !== undefined,
      ),
    ),
    PRINTER_DATA_DIR: data,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const options = {
    executablePath: process.env.PRINTER_ELECTRON_EXECUTABLE,
    args: [path.resolve("dist/main/index.cjs")],
    env,
    timeout: 10000,
  };
  const first = await electron.launch(options);
  let second: ElectronApplication | undefined;
  try {
    await first.firstWindow();
    await first.evaluate(({ app }) => {
      (globalThis as typeof globalThis & { secondSeen: number }).secondSeen = 0;
      app.on("second-instance", () => {
        (globalThis as typeof globalThis & { secondSeen: number }).secondSeen++;
      });
    });
    try {
      second = await electron.launch(options);
    } catch {}
    await expect
      .poll(
        () =>
          first.evaluate(
            () =>
              (globalThis as typeof globalThis & { secondSeen: number })
                .secondSeen,
          ),
        { timeout: 1000 },
      )
      .toBe(1);
    expect(second).toBeUndefined();
  } finally {
    if (second) await second.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await first.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await second?.close().catch(() => {});
    await first.close().catch(() => {});
  }
});
