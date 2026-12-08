import { useEffect, useState } from "react";
import type { UpdateState } from "../shared/update-contract";

export type UpdateAction = "check" | "download" | "install" | "openRelease";
export interface AppUpdates {
  state: UpdateState | null;
  pending?: UpdateAction;
  actionError?: UpdateAction | "blocked";
  request(action: UpdateAction): void;
}

export function useAppUpdates(): AppUpdates {
  const bridge = window.printerUpdates;
  const [state, setState] = useState<UpdateState | null>(null);
  const [pending, setPending] = useState<UpdateAction>();
  const [actionError, setActionError] = useState<AppUpdates["actionError"]>();

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    let receivedEvent = false;
    const unsubscribe = bridge.subscribe((next) => {
      receivedEvent = true;
      if (active) setState(next);
    });
    void bridge.getState().then((next) => {
      if (active && !receivedEvent) setState(next);
    }).catch(() => {
      if (active && !receivedEvent) setActionError("check");
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [bridge]);

  return {
    state,
    pending,
    actionError,
    request(action) {
      if (!bridge || pending) return;
      setPending(action);
      setActionError(undefined);
      void bridge[action]().then((result) => {
        if (result === "blocked") setActionError("blocked");
      }).catch(() => {
        setActionError(action);
      }).finally(() => setPending(undefined));
    },
  };
}
