import {
  _electron as electron,
  expect,
  test,
  type Page,
} from "@playwright/test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

async function traceTheme(page: Page, theme: "light" | "dark") {
  return page.evaluate(async (nextTheme) => {
    const root = document.documentElement;
    const label = document.querySelector<HTMLElement>(
      ".navigation-item-label",
    )!;
    const heading = document.querySelector<HTMLElement>("h1")!;
    const started = performance.now();
    const fonts: string[] = [];
    const fontLoading = () => fonts.push(document.fonts.status);
    document.fonts.addEventListener("loading", fontLoading);
    const frames: {
      time: number;
      changing: boolean;
      theme?: string;
      color: string;
      headingColor: string;
      background: string;
      font: string;
      opacity: string;
    }[] = [];
    const sample = () => {
      const text = getComputedStyle(label);
      frames.push({
        time: performance.now() - started,
        changing: root.dataset.themeTransition === "true",
        theme: root.dataset.theme,
        color: text.color,
        headingColor: getComputedStyle(heading).color,
        background: getComputedStyle(root).backgroundColor,
        font: text.font,
        opacity: text.opacity,
      });
    };
    sample();
    document
      .querySelector<HTMLButtonElement>(
        `button[aria-label="${nextTheme === "dark" ? "Тёмная" : "Светлая"} тема"]`,
      )!
      .click();
    // Observe the whole transition and its cleanup, including the former replay
    // between 300 and 600 ms. RAF samples real renderer styles without sleeps.
    await new Promise<void>((resolve) => {
      const frame = () => {
        sample();
        if (performance.now() - started < 650) requestAnimationFrame(frame);
        else resolve();
      };
      requestAnimationFrame(frame);
    });
    document.fonts.removeEventListener("loading", fontLoading);
    return { frames, fonts };
  }, theme);
}

test("nested theme text does not blink or replay after the surface transition", async () => {
  const data = await mkdtemp(path.join(tmpdir(), "printer-theme-"));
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
  try {
    await expect(
      page.getByRole("heading", { name: "Сканирование", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await page.getByRole("button", { name: "Светлая тема" }).click();
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-theme-transition",
      "true",
    );
    await page.evaluate(() => document.fonts.ready);
    for (const motion of ["no-preference", "reduce"] as const) {
      await page.emulateMedia({ reducedMotion: motion });
      for (const theme of ["dark", "light"] as const) {
        const { frames, fonts } = await traceTheme(page, theme);
        expect(frames.some((frame) => frame.changing)).toBe(true);
        const settled = frames.filter(
          (frame) => frame.theme === theme && !frame.changing,
        );
        expect(settled.length).toBeGreaterThan(0);
        expect(
          new Set(settled.map((frame) => frame.color)).size,
          `${motion}/${theme}: text must stay final when the theme animation is cleaned up`,
        ).toBe(1);
        const channels = frames.map((frame) =>
          frame.color
            .match(/[\d.]+/g)!
            .slice(0, 3)
            .map(Number),
        );
        const direction = theme === "dark" ? 1 : -1;
        for (let i = 1; i < channels.length; i++)
          for (let channel = 0; channel < 3; channel++)
            expect(
              direction * (channels[i]![channel]! - channels[i - 1]![channel]!),
              `${motion}/${theme}: text color reversed at ${Math.round(frames[i]!.time)} ms`,
            ).toBeGreaterThanOrEqual(-1);
        // The active navigation label and heading use the same text token.
        // Animating each descendant separately used to send them out of sync.
        for (const frame of frames)
          expect(frame.color).toBe(frame.headingColor);
        expect(new Set(frames.map((frame) => frame.font)).size).toBe(1);
        expect(new Set(frames.map((frame) => frame.opacity))).toEqual(
          new Set(["1"]),
        );
        expect(fonts).toEqual([]);
        const surfaceColors = new Set(frames.map((frame) => frame.background))
          .size;
        if (motion === "reduce") expect(surfaceColors).toBeLessThanOrEqual(2);
        else expect(surfaceColors).toBeGreaterThan(2);
      }
    }
  } finally {
    await app.close();
  }
});
