export type UpdatePhase =
  | "disabled"
  | "idle"
  | "checking"
  | "up-to-date"
  | "manual-update"
  | "available"
  | "downloading"
  | "ready"
  | "installing";

export type UpdateState = {
  phase: UpdatePhase;
  currentVersion: string;
  availableVersion?: string;
  progress?: number;
  error?: "check" | "download" | "install";
};
