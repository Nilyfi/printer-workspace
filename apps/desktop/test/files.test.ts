import { it, expect } from "vitest";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { writeOutputSet } from "../src/main/files";
it("refuses to overwrite a colliding file and leaves original bytes intact", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "printer-export-"));
  try {
    const target = path.join(dir, "scan.jpg");
    await writeFile(target, "old");
    await expect(
      writeOutputSet(
        [{ path: target, prepare: async () => Buffer.from("new") }],
        false,
      ),
    ).rejects.toThrow(/существует/);
    expect(await readFile(target, "utf8")).toBe("old");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it("prepares every output before replacing an explicitly confirmed destination", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "printer-export-"));
  try {
    const target = path.join(dir, "scan.pdf");
    await writeFile(target, "old");
    await expect(
      writeOutputSet(
        [
          { path: target, prepare: async () => Buffer.from("new") },
          {
            path: path.join(dir, "second.pdf"),
            prepare: async () => {
              throw Error("disk full");
            },
          },
        ],
        true,
      ),
    ).rejects.toThrow("disk full");
    expect(await readFile(target, "utf8")).toBe("old");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
