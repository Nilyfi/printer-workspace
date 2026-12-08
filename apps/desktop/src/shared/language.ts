export type Language = "ru" | "en";

export function isLanguage(value: unknown): value is Language {
  return value === "ru" || value === "en";
}

export function localized(
  language: Language,
  russian: string,
  english: string,
): string {
  return language === "ru" ? russian : english;
}
