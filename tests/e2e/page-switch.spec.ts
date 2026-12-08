import {
  _electron as electron,
  expect,
  test,
  type Page,
} from "@playwright/test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

async function observeSwitch(
  page: Page,
  button: string,
  preview: string,
  expected: string,
) {
  return page.getByRole("button", { name: button, exact: true }).evaluate(
    async (trigger, { preview, expected }) => {
      const heading = document.querySelector("h1")!;
      const stage = document.querySelector(".workspace-stack")!;
      const headingY = heading.getBoundingClientRect().y;
      const stageY = stage.getBoundingClientRect().y;
      const samples = {
        headingShift: 0,
        stageShift: 0,
        blank: false,
        faded: false,
      };
      function sample() {
        const sheet = document.querySelector<
          HTMLImageElement | HTMLCanvasElement
        >(preview);
        samples.headingShift = Math.max(
          samples.headingShift,
          Math.abs(heading.getBoundingClientRect().y - headingY),
        );
        samples.stageShift = Math.max(
          samples.stageShift,
          Math.abs(stage.getBoundingClientRect().y - stageY),
        );
        samples.blank ||=
          !sheet ||
          !sheet.getClientRects().length ||
          (sheet instanceof HTMLImageElement && !sheet.naturalWidth);
        samples.faded ||=
          !!sheet && Number(getComputedStyle(sheet).opacity) < 1;
        return (
          sheet?.getAttribute("alt") === expected ||
          sheet?.getAttribute("aria-label") === expected
        );
      }
      const changes = new MutationObserver(sample);
      changes.observe(stage.parentElement!, {
        childList: true,
        attributes: true,
        subtree: true,
      });
      try {
        (trigger as HTMLButtonElement).click();
        const deadline = performance.now() + 10000;
        do {
          await new Promise(requestAnimationFrame);
          if (sample()) return samples;
        } while (performance.now() < deadline);
        throw new Error("Page did not switch: " + expected);
      } finally {
        changes.disconnect();
      }
    },
    { preview, expected },
  );
}

test("scan and print switch sheets without moving the header, blanking or fading the preview", async () => {
  const data = await mkdtemp(path.join(tmpdir(), "printer-sheet-switch-"));
  const files = await Promise.all(
    ["white", "gray"].map(async (color) => {
      const file = path.join(data, color + ".png");
      await sharp({
        create: { width: 1250, height: 1750, channels: 3, background: color },
      })
        .png()
        .toFile(file);
      return file;
    }),
  );
  const env = { ...process.env, PRINTER_DATA_DIR: data };
  delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath: process.env.PRINTER_ELECTRON_EXECUTABLE,
    args: [path.resolve("dist/main/index.cjs")],
    env,
  });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await app.evaluate(({ dialog }, filePaths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths });
    }, files);
    await page.evaluate(() => window.printer.importFiles());
    await expect(
      page.getByRole("img", { name: "Страница 2", exact: true }),
    ).toBeVisible();
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => {})),
      ),
    );
    const scan = await observeSwitch(
      page,
      "Страница 1",
      ".page-image",
      "Страница 1",
    );
    await page
      .getByRole("button", { name: "Печатать документ", exact: true })
      .click();
    await expect(
      page.getByRole("img", { name: "Лист печати 1 из 2" }),
    ).toBeVisible();
    const print = await observeSwitch(
      page,
      "Следующий лист",
      ".pdf-canvas-area canvas",
      "Лист печати 2 из 2",
    );
    const stable = {
      headingShift: 0,
      stageShift: 0,
      blank: false,
      faded: false,
    };
    expect({ scan, print }).toEqual({ scan: stable, print: stable });
  } finally {
    await app.close();
  }
});
