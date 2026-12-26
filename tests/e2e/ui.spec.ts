import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createTestData } from "./test-data";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import sharp from "sharp";

const output = path.resolve("outputs/ui-qa");
async function clickOutside(page: Page, panel: Locator) {
  const bounds = (await panel.boundingBox())!;
  await page.mouse.click(bounds.x - 8, bounds.y + bounds.height / 2);
}
async function chooseFiles(app: ElectronApplication, files: string[]) {
  await app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths });
  }, files);
}
async function screenshot(page: Page, name: string) {
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-theme-transition",
    "true",
  );
  await page.evaluate(async () => {
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(
          (animation) => animation.effect?.getTiming().iterations !== Infinity,
        )
        .map((animation) => animation.finished),
    );
  });
  await page.screenshot({ path: path.join(output, name), fullPage: true });
}

test("real Electron imports, edits, exports and previews documents without scanning or printing", async () => {
  test.setTimeout(120000);
  await mkdir(output, { recursive: true });
  const data = await createTestData("printer-ui-");
  const input = path.join(data, "План.png"),
    pdfPath = path.join(data, "Reference.pdf"),
    savedPdf = path.join(data, "Результат.pdf");
  const svg = `<svg width="1240" height="1754" xmlns="http://www.w3.org/2000/svg"><rect width="1240" height="1754" fill="white"/><g font-family="Segoe UI,Arial,sans-serif" fill="#303038"><text x="130" y="185" font-size="19" fill="#84848b" letter-spacing="4">РАБОЧИЕ ЗАПИСИ</text><text x="130" y="280" font-size="57" font-weight="600">План работы</text><text x="130" y="340" font-size="25" fill="#797983">Документ для проверки приложения</text><path d="M130 405H1110" stroke="#dddde3" stroke-width="2"/><text x="130" y="490" font-size="29" font-weight="600">1. Подготовка</text><text x="130" y="548" font-size="25">Проверить страницы и выбрать нужную область.</text><text x="130" y="660" font-size="29" font-weight="600">2. Обработка</text><text x="130" y="718" font-size="25">Уточнить края, повернуть изображение</text><text x="130" y="760" font-size="25">и добавить следующий лист в документ.</text><rect x="130" y="850" width="980" height="160" rx="8" fill="#f1f1f4"/><text x="165" y="910" font-size="23">Оригинал сохраняется при редактировании.</text><text x="165" y="952" font-size="23">PDF и JPG используют выбранные границы.</text><g stroke="#e0e0e6" stroke-width="9"><path d="M130 1120H1110M130 1170H1110M130 1220H900M130 1315H1110M130 1365H1110M130 1415H840"/></g><text x="130" y="1600" font-size="20" fill="#888891">Страница 1 · тестовый документ</text></g></svg>`;
  await sharp(Buffer.from(svg))
    .withMetadata({ density: 150 })
    .png()
    .toFile(input);
  const pdf = await PDFDocument.create(),
    font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i++) {
    const page = pdf.addPage([595.28, 841.89]);
    page.drawText(`Reference page ${i}`, {
      x: 70,
      y: 740,
      size: 30,
      font,
      color: rgb(0.15, 0.15, 0.18),
    });
    page.drawText("Native PDF import / local preview", {
      x: 70,
      y: 700,
      size: 14,
      font,
    });
    page.drawRectangle({
      x: 70,
      y: 120,
      width: 455,
      height: 500,
      borderWidth: 1,
      borderColor: rgb(0.7, 0.7, 0.75),
    });
  }
  await writeFile(pdfPath, await pdf.save());
  const environment: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    ),
    PRINTER_DATA_DIR: data,
  };
  delete environment.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath: process.env.PRINTER_ELECTRON_EXECUTABLE,
    args: [path.resolve("dist/main/index.cjs")],
    env: environment,
  });
  const page = await app.firstWindow();
  const rendererErrors: string[] = [];
  page.on("pageerror", (error) => rendererErrors.push(error.message));
  try {
    await expect(
      page.getByRole("heading", { name: "Сканирование", exact: true }),
    ).toBeVisible();
    await expect(page.locator("footer")).toHaveCount(0);
    await expect(
      page.getByText(/РАБОЧЕЕ ПРОСТРАНСТВО|Готово к работе|Пустой документ/),
    ).toHaveCount(0);
    const settings = page.getByRole("button", {
      name: "Настройки",
      exact: true,
    });
    const closeSettings = page.getByRole("button", {
      name: "Закрыть: Настройки",
    });
    await settings.click();
    await page.getByRole("button", { name: "Тёмная тема" }).click();
    expect(
      await page
        .locator("html")
        .evaluate((el) => getComputedStyle(el).transitionDuration),
    ).toBe("0.28s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("button", { name: "Светлая тема" }).click();
    expect(
      await page
        .locator("html")
        .evaluate((el) => getComputedStyle(el).transitionDuration),
    ).toBe("0s");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.getByRole("button", { name: "Тёмная тема" }).click();
    await closeSettings.click();
    await expect(page.getByText("Вписать в окно", { exact: true })).toHaveCount(
      0,
    );
    const workspaceBounds = await page.locator(".scan-workspace").boundingBox();
    const mainBounds = await page.locator(".main-content").boundingBox();
    expect(workspaceBounds?.x).toBe(mainBounds?.x);
    expect(workspaceBounds?.width).toBe(mainBounds?.width);
    await page
      .getByRole("button", { name: "Свернуть навигацию", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Развернуть навигацию", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await expect
      .poll(
        async () => (await page.locator(".main-content").boundingBox())!.width,
      )
      .toBeGreaterThan(mainBounds!.width + 160);
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await page.getByRole("button", { name: "Развернуть навигацию" }).click();
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Печать", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Печать", exact: true }),
    ).toBeVisible();
    const emptyPrint = page.getByRole("region", {
      name: "Предпросмотр печати",
    });
    await expect(
      emptyPrint.getByRole("button", { name: "Открыть PDF или изображение" }),
    ).toBeVisible();
    await screenshot(page, "11-open-print-dark.png");
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Сканирование", exact: true })
      .click();
    await screenshot(page, "01-empty-dark.png");
    await chooseFiles(app, [input]);
    // Seed a scan through the bridge: importing files is intentionally absent
    // from the scan UI; this fixture must not acquire hardware.
    await page.evaluate(() => window.printer.importFiles());
    const image = page.getByRole("img", { name: "Страница 1", exact: true });
    await expect
      .poll(() =>
        image.evaluate((element) => (element as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    await screenshot(page, "02-image-dark.png");
    const stageWidth = (await page.locator(".document-stage").boundingBox())!
      .width;
    await page
      .getByRole("button", { name: "Скрыть страницы", exact: true })
      .click();
    await expect(
      page.getByRole("complementary", { name: "Страницы сканирования" }),
    ).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (await page.locator(".document-stage").boundingBox())!.width,
      )
      .toBeGreaterThan(stageWidth + 90);
    await page.getByRole("button", { name: "Увеличить по ширине" }).click();
    const zoomed = page.getByRole("region", { name: "Увеличенная страница" });
    await expect
      .poll(() =>
        image.evaluate((el) => (el as HTMLImageElement).naturalHeight),
      )
      .toBe(1754);
    expect(
      await zoomed.evaluate((el) => el.scrollHeight > el.clientHeight),
    ).toBe(true);
    await zoomed.focus();
    await page.keyboard.press("End");
    await expect
      .poll(() => zoomed.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
    await page.getByRole("button", { name: "Показать лист целиком" }).click();
    await expect(zoomed).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        window.printer.getState().then((s) => s.scanSession.pages.length),
      ),
    ).toBe(1);
    await page
      .getByRole("button", { name: "Показать страницы", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Страница 1", exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 2560, height: 1440 });
    await page.getByRole("button", { name: "Обрезка", exact: true }).click();
    const cropImage = page.locator(".perspective-image");
    await expect
      .poll(async () => (await cropImage.boundingBox())?.height ?? 0)
      .toBeGreaterThan(900);
    await expect(page.getByRole("spinbutton")).toHaveCount(0);
    for (const name of ["Верхний левый угол", "Нижний левый угол"]) {
      const corner = page.getByRole("button", { name });
      await corner.focus();
      for (let i = 0; i < 9; i++) await page.keyboard.press("Shift+ArrowRight");
      for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
    }
    for (const name of ["Верхний правый угол", "Нижний правый угол"]) {
      const corner = page.getByRole("button", { name });
      await corner.focus();
      for (let i = 0; i < 10; i++) await page.keyboard.press("Shift+ArrowLeft");
      for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
    }
    await screenshot(page, "03-crop-dark.png");
    await page.getByRole("button", { name: "Применить обрезку" }).click();
    await page.setViewportSize({ width: 1280, height: 850 });
    await page
      .getByRole("button", { name: "Повернуть страницу на 90 градусов" })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.printer
            .getState()
            .then((state) => state.scanSession.pages[0]?.rotation),
        ),
      )
      .toBe(90);
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, savedPdf);
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    const saveDialog = page.getByRole("dialog", { name: "Сохранить документ" });
    await expect(saveDialog).toBeVisible();
    await clickOutside(page, saveDialog);
    await expect(saveDialog).toBeHidden();
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    await screenshot(page, "09-export-dark.png");
    await page
      .getByRole("button", { name: "Выбрать место и сохранить" })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Сохранить документ" }),
    ).not.toBeVisible();
    await expect(
      page.locator("footer, .statusbar, .status-document"),
    ).toHaveCount(0);
    await expect(
      page.getByRole("status").filter({ hasText: "Результат.pdf" }),
    ).toBeVisible();
    await app.evaluate(({ shell }) => {
      shell.showItemInFolder = (file) => {
        process.env.PRINTER_E2E_REVEALED = file;
      };
    });
    await page.getByRole("button", { name: "Показать в папке" }).click();
    await expect
      .poll(() => app.evaluate(() => process.env.PRINTER_E2E_REVEALED))
      .toBe(savedPdf);
    await page
      .getByRole("button", { name: "Скрыть результат сохранения" })
      .click();
    const result = await PDFDocument.load(await readFile(savedPdf));
    expect(result.getPageCount()).toBe(1);
    expect(result.getPage(0).getWidth()).toBeCloseTo((1754 * 72) / 150, 0);
    expect(result.getPage(0).getHeight()).toBeCloseTo((1040 * 72) / 150, 0);
    await settings.click();
    await page.getByRole("button", { name: "Светлая тема" }).click();
    await closeSettings.click();
    await screenshot(page, "04-image-light.png");
    await page.getByRole("button", { name: "Печатать документ" }).click();
    await page.evaluate(() => window.printer.listDevices());
    const printOptions = page.getByRole("complementary", {
      name: "Параметры печати",
    });
    await expect(
      printOptions.getByRole("combobox", { name: "Принтер" }),
    ).not.toHaveValue("");
    await expect(
      page.getByRole("img", { name: "Лист печати 1 из 1" }),
    ).toBeVisible();
    const pages = printOptions.getByRole("combobox", {
      name: "Страницы",
      exact: true,
    });
    await pages.click();
    await expect(pages).toHaveCSS("outline-style", "none");
    await page.keyboard.press("Escape");
    await printOptions.getByRole("spinbutton", { name: "Копии" }).focus();
    await page.keyboard.press("Tab");
    await expect(pages).toBeFocused();
    await expect(pages).toHaveCSS("outline-style", "solid");
    await screenshot(page, "05-print-light.png");
    await settings.click();
    await page.getByRole("button", { name: "Тёмная тема" }).click();
    await closeSettings.click();
    await printOptions
      .getByRole("combobox", { name: "Ориентация" })
      .selectOption("landscape");
    await printOptions.getByText("Дополнительные параметры").click();
    await printOptions
      .getByRole("combobox", { name: "Страниц на стороне" })
      .selectOption("2");
    await expect(
      page.getByRole("status", {
        name: "Обновление предпросмотра",
        exact: true,
      }),
    ).toHaveCount(0);
    await screenshot(page, "06-print-dark.png");
    await chooseFiles(app, [pdfPath]);
    await page
      .getByRole("button", { name: "Открыть PDF или изображение" })
      .click();
    await expect(
      page.getByText("Reference.pdf", { exact: true }).first(),
    ).toBeVisible();
    await printOptions
      .getByRole("combobox", { name: "Страниц на стороне" })
      .selectOption("2");
    await expect(
      page.getByRole("img", { name: "Лист печати 1 из 2" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Следующий лист" }).click();
    await expect(
      page.getByRole("img", { name: "Лист печати 2 из 2" }),
    ).toBeVisible();
    await page.setViewportSize({ width: 800, height: 600 });
    const sheetNumber = page.getByRole("spinbutton", { name: "Номер листа" });
    await sheetNumber.fill("1");
    await sheetNumber.press("Enter");
    await expect(
      page.getByRole("img", { name: "Лист печати 1 из 2" }),
    ).toBeVisible();
    await sheetNumber.fill("2");
    await sheetNumber.press("Enter");
    await expect(
      page.getByRole("img", { name: "Лист печати 2 из 2" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Увеличить по ширине" }).click();
    const canvasArea = page.locator(".pdf-canvas-area");
    expect(
      await canvasArea.evaluate((el) => el.scrollHeight > el.clientHeight + 50),
    ).toBe(true);
    await canvasArea.evaluate((el) => {
      el.scrollTop = 90;
    });
    expect(await canvasArea.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Показать лист целиком" }).click();
    expect(
      await canvasArea.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    ).toBe(true);
    await page.setViewportSize({ width: 2560, height: 1440 });
    await page.getByRole("button", { name: "Увеличить по ширине" }).click();
    await expect
      .poll(() =>
        canvasArea
          .locator("canvas")
          .evaluate(
            (canvas) =>
              (canvas as HTMLCanvasElement).width >=
              Math.floor(canvas.clientWidth),
          ),
      )
      .toBe(true);
    await page.getByRole("button", { name: "Показать лист целиком" }).click();
    await page.setViewportSize({ width: 800, height: 600 });
    await expect
      .poll(
        async () =>
          (
            await page
              .getByRole("img", { name: "Лист печати 2 из 2" })
              .boundingBox()
          )?.height ?? 0,
      )
      .toBeGreaterThan(100);
    await expect
      .poll(() =>
        page.getByRole("img", { name: "Лист печати 2 из 2" }).evaluate((el) => {
          const canvas = el as HTMLCanvasElement;
          return canvas
            .getContext("2d")!
            .getImageData(
              Math.floor(canvas.width / 2),
              Math.floor(canvas.height / 2),
              1,
              1,
            ).data[3];
        }),
      )
      .toBe(255);
    await screenshot(page, "07-print-800x600.png");
    await page
      .getByRole("button", { name: "Параметры печати", exact: true })
      .click();
    await expect(printOptions).toBeVisible();
    await screenshot(page, "08-inspector-800x600.png");
    await expect(
      page.getByRole("button", { name: "Закрыть параметры печати" }),
    ).toBeFocused();
    await clickOutside(page, printOptions);
    await expect(printOptions).toBeHidden();
    await page
      .getByRole("button", { name: "Параметры печати", exact: true })
      .click();
    await page.keyboard.press("Escape");
    await expect(printOptions).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Параметры печати", exact: true }),
    ).toBeFocused();
    await page
      .getByRole("button", { name: "Сканирование", exact: true })
      .click();
    await expect(
      page.getByRole("img", { name: "Страница 1", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Параметры сканирования", exact: true })
      .click();
    const scanOptions = page.getByRole("complementary", {
      name: "Параметры сканирования",
    });
    await expect(scanOptions).toBeVisible();
    await scanOptions
      .getByRole("heading", { name: "Параметры сканирования" })
      .click();
    await clickOutside(page, scanOptions);
    await expect(scanOptions).toBeHidden();
    const retained = await page.evaluate(() =>
      window.printer.getState().then((state) => state.scanSession.pages),
    );
    expect(retained).toHaveLength(1);
    expect(retained[0]?.rotation).toBe(90);
    expect(retained[0]?.perspective).toEqual([
      { x: 95, y: 0 },
      { x: 1135, y: 0 },
      { x: 1135, y: 1754 },
      { x: 95, y: 1754 },
    ]);
    await chooseFiles(app, [pdfPath]);
    await page.evaluate(() => window.printer.importFiles());
    await page.getByRole("button", { name: "Страница 2", exact: true }).click();
    const pdfImage = page.getByRole("img", { name: "Страница 2", exact: true });
    await expect
      .poll(() =>
        pdfImage.evaluate(
          (element) => (element as HTMLImageElement).naturalWidth,
        ),
      )
      .toBeGreaterThan(0);
    await expect(
      page.getByRole("button", { name: "Обрезка", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Повернуть страницу на 90 градусов" }),
    ).toBeEnabled();
    await screenshot(page, "10-pdf-page-800x600.png");
    await page.getByRole("button", { name: "Скрыть страницы" }).click();
    const pageNumber = page.getByRole("spinbutton", { name: "Номер страницы" });
    await pageNumber.fill("4");
    await pageNumber.press("Enter");
    await expect(
      page.getByRole("img", { name: "Страница 4", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Предыдущая страница" }).click();
    await expect(pageNumber).toHaveValue("3");
    await expect(
      page.getByRole("button", { name: "Сохранить", exact: true }),
    ).toBeEnabled();
    await page.keyboard.press("Control+s");
    const exportDialog = page.getByRole("dialog", {
      name: "Сохранить документ",
    });
    await exportDialog
      .getByRole("combobox", { name: "Страницы", exact: true })
      .selectOption("ranges");
    await exportDialog.getByLabel("Диапазон страниц").fill("4, 2");
    await expect(exportDialog.getByRole("status")).toContainText(
      "1 файл PDF · 2 стр.",
    );
    await screenshot(page, "13-export-range-800x600.png");
    const subset = path.join(data, "Выборка.pdf");
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, subset);
    await exportDialog
      .getByRole("button", { name: "Выбрать место и сохранить" })
      .click();
    await expect(exportDialog).toBeHidden();
    expect(
      (await PDFDocument.load(await readFile(subset))).getPageCount(),
    ).toBe(2);
    expect(rendererErrors).toEqual([]);
  } catch (error) {
    await screenshot(page, "failure.png");
    throw error;
  } finally {
    await app.close();
  }
});

test("restoring a scan slides a notification away without resizing the preview", async () => {
  const data = await createTestData("printer-restored-toast-");
  const file = path.join(data, "Страница.png");
  await sharp({
    create: { width: 80, height: 120, channels: 3, background: "white" },
  })
    .png()
    .toFile(file);
  const env = { ...process.env, PRINTER_DATA_DIR: data };
  delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
  const options = {
    executablePath: process.env.PRINTER_ELECTRON_EXECUTABLE,
    args: [path.resolve("dist/main/index.cjs")],
    env,
  };
  const first = await electron.launch(options);
  try {
    const page = await first.firstWindow();
    await chooseFiles(first, [file]);
    await page.evaluate(() => window.printer.importFiles());
  } finally {
    await first.close();
  }
  const restored = await electron.launch(options);
  try {
    const page = await restored.firstWindow();
    const message = page
      .getByRole("status")
      .filter({ hasText: "Восстановлен предыдущий документ" });
    const toast = page.locator(".recovery-toast");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(message).toBeVisible();
    await expect(toast).toHaveCSS("transition-duration", "0s");
    await page
      .getByRole("button", { name: "Закрыть уведомление о восстановлении" })
      .click();
    await expect(toast).toHaveCSS("display", "none");

    // Install before reload so the recovery timer starts on the test clock.
    // Only skip the five-second dwell. Chromium still runs the CSS slide.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.clock.install();
    await page.reload();
    await expect(message).toBeVisible();
    await screenshot(page, "14-restored-scan.png");
    const stage = page.getByRole("region", {
      name: "Предпросмотр сканирования",
    });
    const before = await stage.boundingBox();
    // Start sampling before advancing the clock, even on a busy test runner.
    const slide = await message.evaluateHandle((el) => {
      const start = el.getBoundingClientRect().top;
      return {
        movedUp: new Promise<boolean>((resolve) => {
          let moved = false;
          function sample() {
            if (!el.getClientRects().length) return resolve(moved);
            if (el.getBoundingClientRect().top < start - 2) moved = true;
            requestAnimationFrame(sample);
          }
          requestAnimationFrame(sample);
        }),
      };
    });
    await page.clock.fastForward(5000);
    const movedUp = await slide.evaluate((sample) => sample.movedUp);
    await slide.dispose();
    expect(await stage.boundingBox()).toEqual(before);
    expect(movedUp).toBe(true);
    await expect(message).toHaveCount(0);
  } finally {
    await restored.close();
  }
});

test("sidebar slides fully away while the titlebar toggle stays fixed at all window sizes", async () => {
  const data = await createTestData("printer-navigation-");
  const thumbnailFile = path.join(data, "Страница.png");
  await sharp({
    create: { width: 40, height: 60, channels: 3, background: "white" },
  })
    .png()
    .toFile(thumbnailFile);
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete environment.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath: process.env.PRINTER_ELECTRON_EXECUTABLE,
    args: [path.resolve("dist/main/index.cjs")],
    env: { ...environment, PRINTER_DATA_DIR: data },
  });
  const page = await app.firstWindow();
  const navigation = page.getByRole("navigation", {
    name: "Разделы приложения",
  });
  const frame = page.locator(".navigation-frame");
  const toggle = page.getByRole("banner").getByRole("button");
  try {
    await expect(
      page.getByRole("heading", { name: "Сканирование", exact: true }),
    ).toBeVisible();
    const overlay = await page.evaluate(() => {
      const { windowControlsOverlay } = navigator as Navigator & {
        windowControlsOverlay: {
          visible: boolean;
          getTitlebarAreaRect(): DOMRect;
        };
      };
      return {
        visible: windowControlsOverlay.visible,
        height: windowControlsOverlay.getTitlebarAreaRect().height,
        headerHeight: document.querySelector("header")!.getBoundingClientRect()
          .height,
      };
    });
    expect(overlay.visible).toBe(true);
    expect(overlay.height).toBeGreaterThan(0);
    expect(overlay.headerHeight).toBe(overlay.height);
    await expect(
      page.getByRole("complementary", { name: "Страницы сканирования" }),
    ).toHaveCount(0);
    await chooseFiles(app, [thumbnailFile]);
    await page.evaluate(() => window.printer.importFiles());
    for (const viewport of [
      { width: 1280, height: 850 },
      { width: 900, height: 700 },
      { width: 800, height: 600 },
    ]) {
      await page.setViewportSize(viewport);
      await expect
        .poll(async () => (await navigation.boundingBox())?.width)
        .toBe(168);
      const anchor = await toggle.boundingBox();
      await toggle.click();
      await expect.poll(async () => (await frame.boundingBox())?.width).toBe(0);
      await expect(navigation).toHaveCount(0);
      await expect(toggle).toBeFocused();
      expect(await toggle.boundingBox()).toEqual(anchor);
      await page.keyboard.press("Enter");
      await expect
        .poll(async () => (await frame.boundingBox())?.width)
        .toBe(168);
      await expect(
        navigation.getByRole("button", { name: "Устройства" }),
      ).toHaveCount(0);
      await navigation.getByRole("button", { name: "Настройки" }).click();
      const settings = page.getByRole("dialog", { name: "Настройки" });
      const appearance = settings.getByRole("tab", { name: "Оформление" });
      await appearance.click();
      await settings.getByRole("tabpanel", { name: "Оформление" }).click({
        position: { x: 40, y: 240 },
      });
      await expect(settings).toBeVisible();
      await appearance.press("ArrowDown");
      const devices = settings.getByRole("tabpanel", { name: "Устройства" });
      await expect(
        devices.getByRole("button", { name: "Обновить список" }),
      ).toBeVisible();
      await expect(
        devices.getByRole("region", { name: "Уровни картриджей" }),
      ).toBeAttached();
      await expect(
        settings.getByRole("tab", { name: "Устройства" }),
      ).toBeFocused();
      if (viewport.width === 800) {
        await screenshot(page, "15-settings-devices-800x600.png");
        await page.keyboard.press("Escape");
      } else {
        await clickOutside(page, settings);
      }
      await expect(settings).toBeHidden();
      await expect(
        navigation.getByRole("button", { name: "Настройки" }),
      ).toBeFocused();
      await navigation
        .getByRole("button", { name: "Печать", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Печать", exact: true }),
      ).toBeVisible();
      await navigation
        .getByRole("button", { name: "Сканирование", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Скрыть страницы", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Скрыть страницы", exact: true })
        .click();
      await expect(
        page.getByRole("complementary", { name: "Страницы сканирования" }),
      ).toHaveCount(0);
      await page
        .getByRole("button", { name: "Показать страницы", exact: true })
        .click();
    }
    // Sample one full slide in the renderer so a jump to the final width
    // cannot satisfy the same assertions as an animated transition.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const slideWidths = await toggle.evaluate(async (button) => {
      const frame = document.querySelector(".navigation-frame")!;
      const width = () => frame.getBoundingClientRect().width;
      const samples = [width()];
      (button as HTMLButtonElement).click();
      await new Promise<void>((resolve) => {
        function sample() {
          samples.push(width());
          if (width() === 0) resolve();
          else requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      });
      return samples;
    });
    expect(slideWidths.some((width) => width > 0 && width < 168)).toBe(true);
    await toggle.click();
    await expect(frame).toHaveCSS("width", "168px");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await toggle.click();
    await expect(frame).toHaveCSS("transition-duration", "0s");
    await expect(frame).toHaveCSS("width", "0px");
    await page.reload();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(frame).toHaveCSS("width", "0px");
    await expect(page.locator("footer")).toHaveCount(0);
  } finally {
    await app.close();
  }
});
