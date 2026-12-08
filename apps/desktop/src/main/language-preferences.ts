import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { isLanguage, type Language } from "../shared/language";

export async function loadLanguagePreferences(
  dataDir: string,
  preferredLanguages: readonly string[],
) {
  const file = path.join(dataDir, "language.json");
  const preferred = preferredLanguages
    .map((locale) => locale.split(/[-_]/)[0]?.toLowerCase())
    .find(isLanguage);
  let language: Language = preferred ?? "en";
  try {
    const stored: unknown = JSON.parse(await readFile(file, "utf8"));
    if (isLanguage(stored)) language = stored;
  } catch {
    // A missing or unreadable preference leaves the system language in effect.
  }
  let writes = Promise.resolve();
  return {
    getLanguage: () => language,
    setLanguage(value: Language) {
      writes = writes
        .catch(() => {})
        .then(async () => {
          await mkdir(dataDir, { recursive: true });
          const temp = path.join(dataDir, `language-${randomUUID()}.tmp`);
          try {
            await writeFile(temp, JSON.stringify(value), { flag: "wx" });
            await rename(temp, file);
            language = value;
          } finally {
            await unlink(temp).catch(() => {});
          }
        });
      return writes;
    },
  };
}
