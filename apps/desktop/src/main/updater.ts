import { net } from "electron";
import { NsisUpdater } from "electron-updater";
import { z } from "zod";
import type { UpdateState } from "../shared/update-contract";

const repository = { owner: "Nilyfi", repo: "printer-workspace" };
export const latestReleaseUrl = `https://github.com/${repository.owner}/${repository.repo}/releases/latest`;
const latestReleaseApi = `https://api.github.com/repos/${repository.owner}/${repository.repo}/releases/latest`;
const githubRelease = z.object({
  tag_name: z.string().regex(/^v?\d+\.\d+\.\d+$/),
  draft: z.literal(false),
  prerelease: z.literal(false),
  assets: z.array(z.object({ name: z.string() })),
});

type UpdateOffer = { version: string; method: "automatic" | "manual" };

export type UpdateDriver = {
  check(): Promise<UpdateOffer | undefined>;
  download(): Promise<void>;
  install(): void;
  onProgress(listener: (percent: number) => void): void;
  onError(listener: () => void): void;
};

function createNsisDriver(): UpdateDriver {
  const updater = new NsisUpdater({
    provider: "github",
    ...repository,
    protocol: "https",
    private: false,
  });
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.disableWebInstaller = true;

  return {
    async check() {
      let result;
      try {
        result = await updater.checkForUpdates();
      } catch (error) {
        if (
          typeof error !== "object" ||
          error === null ||
          !("code" in error) ||
          error.code !== "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND"
        ) throw error;
        // The GitHub provider reads latest.yml before comparing versions.
        // Confirm the release independently so a bad manifest URL is not hidden.
        const response = await net.fetch(latestReleaseApi, {
          headers: { Accept: "application/vnd.github+json" },
          redirect: "error",
          cache: "no-cache",
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw error;
        const release = githubRelease.parse(await response.json());
        const version = release.tag_name.replace(/^v/, "");
        if (updater.currentVersion.compare(version) >= 0) return;
        if (!release.assets.some(({ name }) => name === "latest.yml")) {
          return { version, method: "manual" };
        }
        // The asset may have appeared since the first check. Keep hash validation.
        result = await updater.checkForUpdates();
      }
      if (!result?.isUpdateAvailable) return;
      const { version, files } = result.updateInfo;
      const installer = files?.length === 1 ? files[0] : undefined;
      if (
        !installer ||
        installer.url !== `Printer-Workspace-Setup-${version}.exe` ||
        !/^[A-Za-z0-9+/]{86}==$/.test(installer.sha512)
      ) {
        throw new Error("Missing or invalid installer in the update manifest");
      }
      return { version, method: "automatic" };
    },
    async download() {
      await updater.downloadUpdate();
    },
    install() {
      updater.quitAndInstall(false, true);
    },
    onProgress(listener) {
      updater.on("download-progress", ({ percent }) => listener(percent));
    },
    onError(listener) {
      updater.on("error", listener);
    },
  };
}

export function createUpdateController({
  enabled,
  currentVersion,
  onState,
  driver = enabled ? createNsisDriver() : undefined,
}: {
  enabled: boolean;
  currentVersion: string;
  onState?: (state: UpdateState) => void;
  driver?: UpdateDriver;
}) {
  let state: UpdateState = {
    phase: enabled ? "idle" : "disabled",
    currentVersion,
  };
  const getState = () => ({ ...state });
  function publish(next: Omit<UpdateState, "currentVersion">) {
    state = { currentVersion, ...next };
    onState?.(getState());
    return getState();
  }

  if (enabled && driver) {
    driver.onProgress((percent) => {
      if (state.phase !== "downloading" || !Number.isFinite(percent)) return;
      const progress = Math.max(0, Math.min(100, Math.round(percent)));
      if (progress === state.progress) return;
      publish({
        phase: "downloading",
        availableVersion: state.availableVersion,
        progress,
      });
    });
    driver.onError(() => {
      // electron-updater may report an install failure as an event instead of throwing.
      if (state.phase === "installing") {
        publish({
          phase: "ready",
          availableVersion: state.availableVersion,
          error: "install",
        });
      }
    });
  }

  return {
    getState,
    async check(): Promise<UpdateState> {
      if (
        !enabled ||
        !driver ||
        !["idle", "up-to-date", "available", "manual-update"].includes(state.phase)
      ) {
        return getState();
      }
      publish({ phase: "checking" });
      try {
        const offer = await driver.check();
        if (!offer) return publish({ phase: "up-to-date" });
        return publish({
          phase: offer.method === "manual" ? "manual-update" : "available",
          availableVersion: offer.version,
        });
      } catch {
        return publish({ phase: "idle", error: "check" });
      }
    },
    async download(): Promise<UpdateState> {
      if (!enabled || !driver || state.phase !== "available") return getState();
      const availableVersion = state.availableVersion;
      publish({ phase: "downloading", availableVersion, progress: 0 });
      try {
        await driver.download();
        return publish({ phase: "ready", availableVersion });
      } catch {
        return publish({
          phase: "available",
          availableVersion,
          error: "download",
        });
      }
    },
    install(): UpdateState {
      if (!enabled || !driver || state.phase !== "ready") return getState();
      const availableVersion = state.availableVersion;
      publish({ phase: "installing", availableVersion });
      try {
        driver.install();
      } catch {
        return publish({ phase: "ready", availableVersion, error: "install" });
      }
      return getState();
    },
  };
}
