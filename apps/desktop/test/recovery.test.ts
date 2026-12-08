import { it, expect } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { RecoveryStore } from "../src/main/recovery";
it("retains durable pages, selected page and crop after reopening", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "printer-recovery-"));
  try {
    const session = {
      id: "s",
      revision: 2,
      pages: [
        {
          id: "p",
          assetId: "a",
          kind: "image" as const,
          widthPx: 1200,
          heightPx: 1800,
          dpiX: 300,
          dpiY: 300,
          rotation: 90 as const,
          crop: { x: 100, y: 100, width: 600, height: 900 },
        },
      ],
      selectedPageId: "p",
      history: [],
    };
    const store = new RecoveryStore(dir);
    await store.save(session);
    expect(await new RecoveryStore(dir).load()).toEqual(session);
    expect(
      JSON.parse(await readFile(path.join(dir, "session.json"), "utf8"))
        .revision,
    ).toBe(2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
