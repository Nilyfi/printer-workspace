import { _electron as electron, expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createTestData } from "./test-data";

test("the English selection survives restart and the development updater stays disabled", async () => {
  const data = await createTestData("printer-language-");
  const env = { ...process.env, PRINTER_DATA_DIR: data };
  delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
  const launch = () => electron.launch({
    executablePath: process.env.PRINTER_ELECTRON_EXECUTABLE,
    args: [path.resolve("dist/main/index.cjs")],
    env,
  });
  const first = await launch();
  try {
    const page = await first.firstWindow();
    await expect(page.getByRole("heading", { name: "Сканирование", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await page.getByLabel("Язык интерфейса").selectOption("en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByLabel("Interface language")).toHaveValue("en");
    await page.getByRole("tab", { name: "Updates", exact: true }).click();
    await expect(page.getByText("Update checks are available in the installed app.")).toBeVisible();
    expect(JSON.parse(await readFile(path.join(data, "language.json"), "utf8"))).toBe("en");
  } finally {
    await first.close();
  }

  const restarted = await launch();
  try {
    const page = await restarted.firstWindow();
    await expect(page.getByRole("heading", { name: "Scan", exact: true })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  } finally {
    await restarted.close();
  }
});
