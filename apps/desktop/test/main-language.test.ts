import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { ApplicationHost } from "../src/main/application";
import { loadLanguagePreferences } from "../src/main/language-preferences";
import type { Language } from "../src/shared/language";

it("uses the system language until a user's choice is persisted", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "printer-language-"));
  const preferences = await loadLanguagePreferences(root, ["ru-RU"]);
  expect(preferences.getLanguage()).toBe("ru");
  await preferences.setLanguage("en");
  expect(preferences.getLanguage()).toBe("en");
  const reopened = await loadLanguagePreferences(root, ["ru-RU"]);
  expect(reopened.getLanguage()).toBe("en");
});

it("can start with an invalid language file and serializes repeated changes", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "printer-language-"));
  await writeFile(path.join(root, "language.json"), "not JSON");
  const preferences = await loadLanguagePreferences(root, ["de-DE"]);
  expect(preferences.getLanguage()).toBe("en");
  await Promise.all([
    preferences.setLanguage("ru"),
    preferences.setLanguage("en"),
  ]);
  expect((await loadLanguagePreferences(root, ["ru-RU"])).getLanguage()).toBe(
    "en",
  );
});

it("relocalizes scanner descriptions while preserving device names", async () => {
  let language: Language = "ru";
  const worker = {
    call: async () => ({
      scanners: [
        {
          id: "scanner",
          name: "HP USB",
          driver: "wia",
          sources: ["glass"],
          dpi: [300],
          scanAreas: [
            {
              id: "full",
              name: "Вся область сканирования",
              widthMm: 210,
              heightMm: 297,
            },
          ],
        },
      ],
      printers: [],
      warnings: [],
    }),
    onEvent: () => () => {},
  };
  const host = new ApplicationHost(
    "unused",
    worker as never,
    {} as never,
    undefined,
    () => language,
  );
  await host.listDevices();
  const listener = vi.fn();
  host.subscribe(listener);
  language = "en";
  host.refreshLanguage();
  expect(host.getState().devices.scanners[0]).toMatchObject({
    name: "HP USB",
    scanAreas: [{ id: "full", name: "Entire scan area" }],
  });
  expect(listener).toHaveBeenCalledWith({
    type: "state",
    state: host.getState(),
  });
});

it("keeps scan progress and a native failure in the chosen language", async () => {
  let language: Language = "en";
  let publish!: (event: Record<string, unknown>) => void;
  const worker = {
    call: async (method: string) =>
      method === "devices/list"
        ? {
            scanners: [
              {
                id: "scanner",
                name: "HP USB",
                driver: "wia",
                sources: ["glass"],
                dpi: [300],
              },
            ],
            printers: [],
            warnings: [],
          }
        : { accepted: true },
    onEvent: (handler: typeof publish) => {
      publish = handler;
      return () => {};
    },
  };
  const host = new ApplicationHost(
    "unused",
    worker as never,
    {} as never,
    undefined,
    () => language,
  );
  await host.listDevices();
  const jobId = await host.startScan(host.getState().scanSettings!, {
    kind: "append",
  });
  publish({
    event: "progress",
    jobId,
    message: "Получение предварительного скана со стекла…",
  });
  await vi.waitFor(() =>
    expect(host.getState().message).toBe(
      "Acquiring a preview scan from the flatbed…",
    ),
  );
  publish({
    event: "jobFailed",
    jobId,
    error: { code: "NO_PAGES", message: "The scanner returned no pages." },
  });
  await vi.waitFor(() => expect(host.getState().busy).toBe(false));
  expect(host.getState().message).toBe("The scanner returned no pages.");
  language = "ru";
  expect(host.getState().message).toBe("Сканер не вернул ни одной страницы.");
});
