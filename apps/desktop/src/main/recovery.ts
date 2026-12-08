import { localized, type Language } from "../shared/language";
import type { DocumentSession } from "@printer/contracts";
import { mkdir, writeFile, readFile, rename } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
export class RecoveryStore {
  private writes: Promise<void> = Promise.resolve();
  constructor(
    private root: string,
    private getLanguage: () => Language = () => "ru",
  ) {}
  async save(session: DocumentSession): Promise<void> {
    const bytes = JSON.stringify(session);
    const next = this.writes
      .catch(() => {})
      .then(async () => {
        await mkdir(this.root, { recursive: true });
        const temp = path.join(this.root, `session-${randomUUID()}.tmp`);
        await writeFile(temp, bytes, { flag: "wx" });
        await rename(temp, path.join(this.root, "session.json"));
      });
    this.writes = next;
    await next;
  }
  async load(): Promise<DocumentSession | null> {
    try {
      const data = JSON.parse(
        await readFile(path.join(this.root, "session.json"), "utf8"),
      ) as DocumentSession;
      if (
        !data ||
        typeof data.id !== "string" ||
        !Number.isInteger(data.revision) ||
        !Array.isArray(data.pages) ||
        !Array.isArray(data.history)
      )
        throw Error(
          localized(
            this.getLanguage(),
            "Повреждён черновик. Исходные страницы сохранены.",
            "The draft is corrupted. The original pages are still saved.",
          ),
        );
      return data;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }
}
