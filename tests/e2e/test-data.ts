import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Language } from "../../apps/desktop/src/shared/language";

export async function createTestData(prefix: string, language: Language = "ru") {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  await writeFile(path.join(dir, "language.json"), JSON.stringify(language));
  return dir;
}
