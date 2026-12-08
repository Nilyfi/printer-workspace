import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AssetStore } from "../src/main/assets";
describe("AssetStore", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "printer-assets-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  it("copies immutable source bytes and recovers its ID after reopening", async () => {
    const source = path.join(dir, "source.jpg");
    await writeFile(source, "original");
    const store = new AssetStore(path.join(dir, "store"));
    await store.init();
    const id = await store.ingest(source);
    await writeFile(source, "changed");
    expect(await readFile(store.get(id), "utf8")).toBe("original");
    const reopened = new AssetStore(path.join(dir, "store"));
    await reopened.init();
    expect(await readFile(reopened.get(id), "utf8")).toBe("original");
  });
  it("refuses arbitrary renderer paths and unknown identifiers", async () => {
    const store = new AssetStore(path.join(dir, "store"));
    await store.init();
    expect(() => store.get("../source.jpg")).toThrow();
    expect(() => store.get("unknown")).toThrow();
  });
});
