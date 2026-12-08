import type { Language } from "./language";
import type { UpdateState } from "./update-contract";

export interface PrinterPreferencesBridge {
  getLanguage(): Promise<Language>;
  setLanguage(language: Language): Promise<void>;
}

export interface PrinterUpdatesBridge {
  getState(): Promise<UpdateState>;
  subscribe(listener: (state: UpdateState) => void): () => void;
  check(): Promise<UpdateState>;
  download(): Promise<UpdateState>;
  install(): Promise<UpdateState | "blocked">;
  openRelease(): Promise<void>;
}
