import { beforeEach, describe, expect, it, vi } from "vitest";
import { NsisUpdater } from "electron-updater";
import { createUpdateController, type UpdateDriver } from "../src/main/updater";

const nsis = vi.hoisted(() => ({
  checkForUpdates: vi.fn(),
  currentVersion: { compare: vi.fn() },
  downloadUpdate: vi.fn(),
  quitAndInstall: vi.fn(),
  on: vi.fn(),
}));
const fetchRelease = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({ net: { fetch: fetchRelease } }));
vi.mock("electron-updater", () => ({
  NsisUpdater: vi.fn(function () {
    return nsis;
  }),
}));

function setup(enabled = true) {
  let progress: ((percent: number) => void) | undefined;
  let error: (() => void) | undefined;
  const driver = {
    check: vi.fn<UpdateDriver["check"]>().mockResolvedValue({ version: "0.1.12", method: "automatic" }),
    download: vi.fn<UpdateDriver["download"]>().mockResolvedValue(undefined),
    install: vi.fn<UpdateDriver["install"]>(),
    onProgress: vi.fn<UpdateDriver["onProgress"]>((listener) => {
      progress = listener;
    }),
    onError: vi.fn<UpdateDriver["onError"]>((listener) => {
      error = listener;
    }),
  } satisfies UpdateDriver;
  const onState = vi.fn();
  const controller = createUpdateController({
    enabled,
    currentVersion: "0.1.11",
    driver,
    onState,
  });
  return {
    controller,
    driver,
    onState,
    progress: (n: number) => progress?.(n),
    error: () => error?.(),
  };
}

describe("desktop updates", () => {
  it("disables update operations for unmanaged runs", async () => {
    const { controller, driver } = setup(false);
    expect(await controller.check()).toEqual({
      phase: "disabled",
      currentVersion: "0.1.11",
    });
    await controller.download();
    controller.install();
    expect(driver.check).not.toHaveBeenCalled();
    expect(driver.download).not.toHaveBeenCalled();
    expect(driver.install).not.toHaveBeenCalled();
  });

  it("checks, downloads on request, and only installs on explicit restart", async () => {
    const { controller, driver, progress, onState } = setup();
    controller.install();
    expect(await controller.check()).toMatchObject({
      phase: "available",
      availableVersion: "0.1.12",
    });
    expect(driver.download).not.toHaveBeenCalled();
    const downloading = controller.download();
    progress(42.4);
    expect(onState).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: "downloading", progress: 42 }),
    );
    expect(await downloading).toMatchObject({
      phase: "ready",
      availableVersion: "0.1.12",
    });
    expect(driver.install).not.toHaveBeenCalled();
    expect(controller.install()).toMatchObject({ phase: "installing" });
    controller.install();
    expect(driver.install).toHaveBeenCalledTimes(1);
  });

  it("keeps checks and downloads single-flight and ignores late progress", async () => {
    const { controller, driver, progress } = setup();
    const check = controller.check();
    expect((await controller.check()).phase).toBe("checking");
    await check;
    expect(driver.check).toHaveBeenCalledTimes(1);
    let finishDownload!: () => void;
    driver.download.mockReturnValueOnce(
      new Promise((resolve) => {
        finishDownload = resolve;
      }),
    );
    const download = controller.download();
    expect((await controller.download()).phase).toBe("downloading");
    expect((await controller.check()).phase).toBe("downloading");
    finishDownload();
    await download;
    progress(87);
    expect(driver.download).toHaveBeenCalledTimes(1);
    expect(controller.getState().phase).toBe("ready");
  });

  it("recovers after network and installer errors and accepts retries", async () => {
    const { controller, driver, error } = setup();
    driver.check.mockRejectedValueOnce(new Error("offline"));
    expect(await controller.check()).toMatchObject({
      phase: "idle",
      error: "check",
    });
    expect((await controller.check()).phase).toBe("available");
    expect(controller.getState()).not.toHaveProperty("error");
    driver.download.mockRejectedValueOnce(new Error("offline"));
    expect(await controller.download()).toMatchObject({
      phase: "available",
      error: "download",
    });
    expect((await controller.download()).phase).toBe("ready");
    expect(controller.getState()).not.toHaveProperty("error");
    controller.install();
    error();
    expect(controller.getState()).toMatchObject({
      phase: "ready",
      error: "install",
    });
    expect(controller.install().phase).toBe("installing");
    expect(controller.getState()).not.toHaveProperty("error");
  });

  it("reports up-to-date when the updater finds no supported newer version", async () => {
    const { controller, driver } = setup();
    driver.check.mockResolvedValue(undefined);
    expect(await controller.check()).toEqual({
      phase: "up-to-date",
      currentVersion: "0.1.11",
    });
  });
});

describe("NSIS update feed", () => {
  it("pins the public HTTPS repo and rejects an installer without a valid SHA-512 entry", async () => {
    const controller = createUpdateController({
      enabled: true,
      currentVersion: "0.1.11",
    });
    expect(NsisUpdater).toHaveBeenLastCalledWith({
      provider: "github",
      owner: "Nilyfi",
      repo: "printer-workspace",
      protocol: "https",
      private: false,
    });
    expect(nsis).toMatchObject({
      autoDownload: false,
      autoInstallOnAppQuit: false,
      allowPrerelease: false,
      allowDowngrade: false,
      disableWebInstaller: true,
    });
    nsis.checkForUpdates.mockResolvedValueOnce({
      isUpdateAvailable: true,
      updateInfo: {
        version: "0.1.12",
        files: [{ url: "Printer-Workspace-Setup-0.1.12.exe" }],
      },
    });
    expect(await controller.check()).toMatchObject({
      phase: "idle",
      error: "check",
    });
    expect((await controller.download()).phase).toBe("idle");
    expect(nsis.downloadUpdate).not.toHaveBeenCalled();
  });

  it("passes a compatible installer through the standard downloader and explicit install", async () => {
    const controller = createUpdateController({
      enabled: true,
      currentVersion: "0.1.11",
    });
    nsis.checkForUpdates.mockResolvedValueOnce({
      isUpdateAvailable: true,
      updateInfo: {
        version: "0.1.12",
        files: [
          {
            url: "Printer-Workspace-Setup-0.1.12.exe",
            sha512: Buffer.alloc(64).toString("base64"),
          },
        ],
      },
    });
    expect((await controller.check()).phase).toBe("available");
    expect((await controller.download()).phase).toBe("ready");
    expect(nsis.quitAndInstall).not.toHaveBeenCalled();
    controller.install();
    expect(nsis.quitAndInstall).toHaveBeenLastCalledWith(false, true);
  });
});

describe("GitHub releases without an update manifest", () => {
  beforeEach(() => {
    nsis.checkForUpdates.mockReset();
    nsis.currentVersion.compare.mockReset();
    fetchRelease.mockReset();
  });
  const missingManifest = () =>
    Object.assign(new Error("latest.yml not found"), {
      code: "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND",
    });

  function mockLatestRelease(tag: string, assets: string[] = []) {
    fetchRelease.mockResolvedValueOnce(
      Response.json({
        tag_name: tag,
        draft: false,
        prerelease: false,
        assets: assets.map((name) => ({ name })),
      }),
    );
  }

  it.each([["v0.1.10", 1], ["v0.1.11", 0]])(
    "reports up to date if stable %s has no manifest and is already covered by this version",
    async (tag, comparison) => {
      nsis.checkForUpdates.mockRejectedValueOnce(missingManifest());
      nsis.currentVersion.compare.mockReturnValueOnce(comparison);
      mockLatestRelease(tag, ["Printer-Workspace-Setup.exe"]);
      const controller = createUpdateController({ enabled: true, currentVersion: "0.1.11" });

      expect(await controller.check()).toEqual({ phase: "up-to-date", currentVersion: "0.1.11" });
      expect(fetchRelease).toHaveBeenLastCalledWith(
        "https://api.github.com/repos/Nilyfi/printer-workspace/releases/latest",
        expect.objectContaining({ redirect: "error" }),
      );
      expect(nsis.currentVersion.compare).toHaveBeenLastCalledWith(tag.slice(1));
    },
  );

  it("reports a newer release without a manifest and prevents automatic download", async () => {
    nsis.checkForUpdates.mockRejectedValueOnce(missingManifest());
    nsis.currentVersion.compare.mockReturnValueOnce(-1);
    mockLatestRelease("v0.1.12", ["Printer-Workspace-Setup-0.1.12.exe"]);
    const controller = createUpdateController({ enabled: true, currentVersion: "0.1.11" });

    expect(await controller.check()).toEqual({
      phase: "manual-update",
      currentVersion: "0.1.11",
      availableVersion: "0.1.12",
    });
    const downloadCalls = nsis.downloadUpdate.mock.calls.length;
    expect((await controller.download()).phase).toBe("manual-update");
    expect(nsis.downloadUpdate).toHaveBeenCalledTimes(downloadCalls);
  });

  it("retries once when the manifest appeared after the first request", async () => {
    nsis.checkForUpdates.mockRejectedValueOnce(missingManifest()).mockResolvedValueOnce({
      isUpdateAvailable: true,
      updateInfo: {
        version: "0.1.13",
        files: [{ url: "Printer-Workspace-Setup-0.1.13.exe", sha512: Buffer.alloc(64).toString("base64") }],
      },
    });
    nsis.currentVersion.compare.mockReturnValueOnce(-1);
    mockLatestRelease("v0.1.13", ["latest.yml"]);
    const controller = createUpdateController({ enabled: true, currentVersion: "0.1.11" });

    expect(await controller.check()).toMatchObject({
      phase: "available",
      availableVersion: "0.1.13",
    });
  });

  it("keeps the check error when the release metadata is also unavailable", async () => {
    nsis.checkForUpdates.mockRejectedValueOnce(missingManifest());
    fetchRelease.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const controller = createUpdateController({ enabled: true, currentVersion: "0.1.11" });

    expect(await controller.check()).toMatchObject({ phase: "idle", error: "check" });
  });

  it("does not use the release metadata fallback for unrelated network failures", async () => {
    nsis.checkForUpdates.mockRejectedValueOnce(new Error("offline"));
    const calls = fetchRelease.mock.calls.length;
    const controller = createUpdateController({ enabled: true, currentVersion: "0.1.11" });

    expect(await controller.check()).toMatchObject({ phase: "idle", error: "check" });
    expect(fetchRelease).toHaveBeenCalledTimes(calls);
  });
});
