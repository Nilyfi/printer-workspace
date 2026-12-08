import {
  mkdir,
  stat,
  writeFile,
  rename,
  unlink,
  link,
  copyFile,
  constants,
} from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
export type OutputEntry = { path: string; prepare: () => Promise<Uint8Array> };
export class PartialExportError extends Error {
  constructor(
    message: string,
    public files: string[],
  ) {
    super(message);
  }
}
export async function writeOutputSet(
  outputs: OutputEntry[],
  overwrite: boolean,
): Promise<string[]> {
  const staged: {
    temp: string;
    target: string;
    previous?: { size: number; mtimeMs: number };
  }[] = [];
  const committed: string[] = [];
  try {
    for (const out of outputs) {
      let previous: { size: number; mtimeMs: number } | undefined;
      try {
        const s = await stat(out.path);
        previous = { size: s.size, mtimeMs: s.mtimeMs };
        if (!overwrite)
          throw Error(
            "Файл уже существует. Выберите другое имя или подтвердите замену.",
          );
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      await mkdir(path.dirname(out.path), { recursive: true });
      const temp = path.join(
        path.dirname(out.path),
        `.printer-${randomUUID()}.tmp`,
      );
      staged.push({ temp, target: out.path, previous });
      const bytes = await out.prepare();
      if (!bytes.byteLength) throw Error("Получен пустой документ");
      await writeFile(temp, bytes, { flag: "wx" });
    }
    for (const item of staged) {
      if (item.previous) {
        const current = await stat(item.target);
        if (
          current.size !== item.previous.size ||
          current.mtimeMs !== item.previous.mtimeMs
        )
          throw Error(
            "Файл изменился во время сохранения. Повторите выбор имени.",
          );
        await rename(item.temp, item.target);
      } else {
        try {
          await link(item.temp, item.target);
          await unlink(item.temp);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "EEXIST")
            throw Error("Файл уже существует. Повторите выбор имени.");
          if (
            !["ENOTSUP", "EPERM", "EXDEV", "EINVAL"].includes(
              (e as NodeJS.ErrnoException).code ?? "",
            )
          )
            throw e;
          await copyFile(item.temp, item.target, constants.COPYFILE_EXCL);
          await unlink(item.temp);
        }
      }
      committed.push(item.target);
    }
    return committed;
  } catch (e) {
    if (committed.length)
      throw new PartialExportError((e as Error).message, committed);
    throw e;
  } finally {
    await Promise.all(staged.map((s) => unlink(s.temp).catch(() => {})));
  }
}
