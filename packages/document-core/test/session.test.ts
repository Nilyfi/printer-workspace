import { describe, expect, it } from "vitest";
import type { Page } from "@printer/contracts";
import { applyCommand, createSession, snapshot } from "../src/index";

const page = (id: string): Page => ({
  id,
  assetId: `asset-${id}`,
  kind: "image",
  widthPx: 1200,
  heightPx: 1800,
  dpiX: 300,
  dpiY: 300,
  rotation: 0,
});
const session = () =>
  ["a", "b", "c"].reduce(
    (s, id) => applyCommand(s, { type: "append", page: page(id) }),
    createSession("test"),
  );

describe("document session commands", () => {
  it("stores normalized source-pixel crops on append rather than only validating a temporary rectangle", () => {
    const p = {
      ...page("a"),
      widthPx: 100,
      heightPx: 100,
      crop: { x: 1000, y: 0.5, width: 20, height: 11.25 },
    };
    const result = applyCommand(createSession("bounded"), {
      type: "append",
      page: p,
    });
    expect(result.pages[0].crop).toEqual({ x: 99, y: 0, width: 1, height: 12 });
    expect(p.crop).toEqual({ x: 1000, y: 0.5, width: 20, height: 11.25 });
  });
  it("appends after export without changing previous edits or exported revision", () => {
    let s = applyCommand(session(), {
      type: "crop",
      pageId: "a",
      rect: { x: 10, y: 20, width: 300, height: 400 },
    });
    s = applyCommand(s, { type: "rotate", pageId: "a", degrees: 90 });
    s = { ...s, exportedRevision: s.revision };
    const result = applyCommand(s, { type: "append", page: page("d") });
    expect(result.pages.map((p) => p.id)).toEqual(["a", "b", "c", "d"]);
    expect(result.pages[0]).toMatchObject({
      rotation: 90,
      crop: { x: 10, y: 20, width: 300, height: 400 },
    });
    expect(result.exportedRevision).toBe(5);
    expect(result.revision).toBe(6);
    expect(s.pages).toHaveLength(3);
  });

  it("rotates only the target page and wraps after four turns", () => {
    let s = session();
    for (let i = 0; i < 3; i++)
      s = applyCommand(s, { type: "rotate", pageId: "b", degrees: 90 });
    expect(s.pages.map((p) => p.rotation)).toEqual([0, 270, 0]);
    s = applyCommand(s, { type: "rotate", pageId: "b", degrees: 90 });
    expect(s.pages.map((p) => p.rotation)).toEqual([0, 0, 0]);
  });

  it("replaces at the same stable page identity and starts with full unrotated source", () => {
    const before = applyCommand(session(), {
      type: "rotate",
      pageId: "b",
      degrees: 90,
    });
    const replacement = {
      ...page("new"),
      assetId: "fresh",
      rotation: 270 as const,
      crop: { x: 10, y: 10, width: 30, height: 30 },
    };
    const result = applyCommand(before, {
      type: "replace",
      pageId: "b",
      page: replacement,
    });
    expect(result.pages.map((p) => [p.id, p.assetId])).toEqual([
      ["a", "asset-a"],
      ["b", "fresh"],
      ["c", "asset-c"],
    ]);
    expect(result.pages[1].rotation).toBe(0);
    expect(result.pages[1].crop).toBeUndefined();
    expect(applyCommand(result, { type: "undo" }).pages).toEqual(before.pages);
  });

  it("deletes one page and undo restores it with other edits intact", () => {
    const before = applyCommand(session(), {
      type: "rotate",
      pageId: "c",
      degrees: 90,
    });
    const deleted = applyCommand(before, { type: "delete", pageId: "b" });
    expect(deleted.pages.map((p) => p.id)).toEqual(["a", "c"]);
    const undone = applyCommand(deleted, { type: "undo" });
    expect(undone.pages.map((p) => [p.id, p.rotation])).toEqual([
      ["a", 0],
      ["b", 0],
      ["c", 90],
    ]);
    expect(undone.revision).toBe(deleted.revision + 1);
  });

  it("leaves an empty usable session after deleting the last page", () => {
    const s = applyCommand(
      applyCommand(createSession("one"), { type: "append", page: page("a") }),
      { type: "delete", pageId: "a" },
    );
    expect(s.pages).toEqual([]);
    expect(s.selectedPageId).toBeUndefined();
    expect(
      applyCommand(s, { type: "append", page: page("b") }).pages.map(
        (p) => p.id,
      ),
    ).toEqual(["b"]);
  });

  it("moves page identity together with edits and selection does not create a document revision", () => {
    const edited = applyCommand(session(), {
      type: "rotate",
      pageId: "b",
      degrees: 90,
    });
    const moved = applyCommand(edited, {
      type: "move",
      pageId: "b",
      toIndex: 0,
    });
    expect(moved.pages.map((p) => [p.id, p.rotation])).toEqual([
      ["b", 90],
      ["a", 0],
      ["c", 0],
    ]);
    const selected = applyCommand(moved, { type: "select", pageId: "a" });
    expect(selected.selectedPageId).toBe("a");
    expect(selected.revision).toBe(moved.revision);
    expect(selected.history).toHaveLength(moved.history.length);
  });

  it("keeps frozen snapshots independent of subsequent commands and input object mutation", () => {
    const rect = { x: 10, y: 20, width: 100, height: 200 };
    const s = applyCommand(session(), { type: "crop", pageId: "a", rect });
    const captured = snapshot(s);
    rect.x = 99;
    s.pages[0].crop!.x = 77;
    const changed = applyCommand(s, { type: "delete", pageId: "a" });
    expect(captured.pages[0].crop).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 200,
    });
    expect(captured.pages.map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(changed.pages.map((p) => p.id)).toEqual(["b", "c"]);
    expect(Object.isFrozen(captured)).toBe(true);
    expect(Object.isFrozen(captured.pages[0].crop)).toBe(true);
  });

  it("reset crop and undo retain the same source asset", () => {
    const s = applyCommand(session(), {
      type: "crop",
      pageId: "a",
      rect: { x: 100, y: 200, width: 600, height: 900 },
    });
    const reset = applyCommand(s, { type: "crop", pageId: "a" });
    expect(reset.pages[0].crop).toBeUndefined();
    expect(applyCommand(reset, { type: "undo" }).pages[0]).toMatchObject({
      assetId: "asset-a",
      crop: { x: 100, y: 200, width: 600, height: 900 },
    });
  });

  it("rejects a missing replacement target without changing another page", () => {
    const s = session();
    expect(() =>
      applyCommand(s, {
        type: "replace",
        pageId: "deleted",
        page: page("new"),
      }),
    ).toThrow(/page/i);
    expect(s.pages.map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(() => applyCommand(s, { type: "append", page: page("b") })).toThrow(
      /duplicate/i,
    );
    expect(() =>
      applyCommand(s, { type: "move", pageId: "a", toIndex: 3 }),
    ).toThrow(/index/i);
  });
});
