import { Download, ExternalLink, RefreshCw, RotateCw } from "lucide-react";
import { localized, type Language } from "../shared/language";
import type { UpdateState } from "../shared/update-contract";
import { Button } from "./components";
import type { AppUpdates } from "./useAppUpdates";

function updateStatus(language: Language, state: UpdateState | null): string {
  const tr = (russian: string, english: string) => localized(language, russian, english);
  if (!state || state.phase === "disabled") {
    return tr(
      "Проверка обновлений доступна в установленной версии приложения.",
      "Update checks are available in the installed app.",
    );
  }
  switch (state.phase) {
    case "idle":
      return tr("Проверьте, вышла ли новая версия.", "Check for a new version.");
    case "checking":
      return tr("Проверяем обновления…", "Checking for updates…");
    case "up-to-date":
      return tr("Установлена последняя версия.", "You have the latest version.");
    case "manual-update":
      return tr(
        `Версия ${state.availableVersion} опубликована без автообновления. Подробности на GitHub.`,
        `Version ${state.availableVersion} was published without automatic updates. See GitHub for details.`,
      );
    case "available":
      return tr(
        `Доступна версия ${state.availableVersion}.`,
        `Version ${state.availableVersion} is available.`,
      );
    case "downloading":
      return tr("Скачиваем обновление…", "Downloading update…");
    case "ready":
      return tr(
        "Обновление скачано. Перезапустите приложение, когда закончите работу.",
        "The update is downloaded. Restart the app when you are ready.",
      );
    case "installing":
      return tr("Устанавливаем обновление…", "Installing update…");
  }
}

export function UpdatesPanel({ language, updates }: { language: Language; updates: AppUpdates }) {
  const { state, pending, actionError, request } = updates;
  const tr = (russian: string, english: string) => localized(language, russian, english);
  const error = {
    check: tr("Не удалось проверить обновления. Попробуйте ещё раз.", "Could not check for updates. Try again."),
    download: tr("Не удалось скачать обновление. Попробуйте ещё раз.", "Could not download the update. Try again."),
    install: tr("Не удалось запустить установщик. Попробуйте ещё раз.", "Could not start the installer. Try again."),
    openRelease: tr("Не удалось открыть GitHub.", "Could not open GitHub."),
    blocked: tr(
      "Завершите текущую операцию с документом или печатью перед перезапуском.",
      "Finish the current document or print operation before restarting.",
    ),
  };
  const problem = actionError ?? state?.error;
  const canCheck = state && ["idle", "checking", "up-to-date", "manual-update"].includes(state.phase);

  return (
    <section className="settings-group">
      <h3>{tr("Обновления приложения", "App updates")}</h3>
      <div className="settings-card update-setting">
        {state && <strong>{tr(`Версия ${state.currentVersion}`, `Version ${state.currentVersion}`)}</strong>}
        <p className="muted" role="status">{updateStatus(language, state)}</p>
        {state?.phase === "downloading" && (
          <progress
            max={100}
            value={state.progress}
            aria-label={tr("Скачивание обновления", "Update download")}
          />
        )}
        {problem && <p className="notice error" role="alert">{error[problem]}</p>}
        <div className="update-actions">
          {state?.phase === "manual-update" ? (
            <Button icon={ExternalLink} disabled={!!pending} onClick={() => request("openRelease")}>
              {tr("Открыть релизы на GitHub", "Open GitHub releases")}
            </Button>
          ) : null}
          {state?.phase === "available" && (
            <Button icon={Download} disabled={!!pending} onClick={() => request("download")}>
              {tr("Скачать обновление", "Download update")}
            </Button>
          )}
          {state?.phase === "ready" && (
            <Button icon={RotateCw} disabled={!!pending} onClick={() => request("install")}>
              {tr("Перезапустить и обновить", "Restart and update")}
            </Button>
          )}
          {canCheck && (
            <Button icon={RefreshCw} disabled={!!pending || state.phase === "checking"} onClick={() => request("check")}>
              {tr("Проверить обновления", "Check for updates")}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
