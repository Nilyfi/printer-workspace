import {
  mkdir,
  readFile,
  writeFile,
  copyFile,
  rename,
  stat,
} from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
export class AssetStore {
  private entries: Record<string, string> = {};
  private writes: Promise<void> = Promise.resolve();
  constructor(public root: string) {
    this.root = path.resolve(root);
  }
  async init(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    try {
      const parsed: unknown = JSON.parse(
        await readFile(path.join(this.root, "assets.json"), "utf8"),
      );
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error("Повреждён реестр документов");
      for (const [id, name] of Object.entries(parsed)) {
        if (
          typeof name !== "string" ||
          path.basename(name) !== name ||
          !/^[\w.-]+$/.test(name)
        )
          throw new Error("Некорректный путь ресурса");
        this.entries[id] = name;
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
  async ingest(source: string): Promise<string> {
    const ext = path.extname(source).toLowerCase();
    if (![".pdf", ".png", ".jpg", ".jpeg"].includes(ext))
      throw new Error("Поддерживаются PDF, JPG и PNG");
    if (!(await stat(source)).isFile()) throw new Error("Не выбран файл");
    const id = randomUUID();
    const name = `${id}${ext}`;
    await copyFile(source, path.join(this.root, name));
    this.entries[id] = name;
    this.writes = this.writes
      .catch(() => {})
      .then(async () => {
        const temp = path.join(this.root, `assets-${randomUUID()}.tmp`);
        await writeFile(temp, JSON.stringify(this.entries), { flag: "wx" });
        await rename(temp, path.join(this.root, "assets.json"));
      });
    await this.writes;
    return id;
  }
  get(id: string): string {
    if (!Object.hasOwn(this.entries, id))
      throw new Error("Ресурс документа не найден");
    return path.join(this.root, this.entries[id]!);
  }
  has(id: string): boolean {
    return Object.hasOwn(this.entries, id);
  }
}
