import { NsisUpdater } from "electron-updater";
import type { UpdateState } from "../shared/update-contract";

export type UpdateDriver = {
  check(): Promise<string | undefined>;
  download(): Promise<void>;
  install(): void;
  onProgress(listener: (percent: number) => void): void;
  onError(listener: () => void): void;
};

function createNsisDriver(): UpdateDriver {
  const updater = new NsisUpdater({
    provider: "github",
    owner: "Nilyfi",
    repo: "printer-workspace",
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
      const result = await updater.checkForUpdates();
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
      return version;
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
        !["idle", "up-to-date", "available"].includes(state.phase)
      ) {
        return getState();
      }
      publish({ phase: "checking" });
      try {
        const version = await driver.check();
        return version
          ? publish({ phase: "available", availableVersion: version })
          : publish({ phase: "up-to-date" });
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
