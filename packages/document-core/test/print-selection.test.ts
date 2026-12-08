import { describe, expect, it } from "vitest";
import type { DocumentSnapshot } from "@printer/contracts";
import { resolvePrintSelection } from "../src/index";

const document: DocumentSnapshot = {
  id: "d",
  revision: 1,
  selectedPageId: "p2",
  pages: [1, 2, 3, 4, 5].map((n) => ({
    id: `p${n}`,
    assetId: `a${n}`,
    kind: "image",
    widthPx: 100,
    heightPx: 100,
    dpiX: 300,
    dpiY: 300,
    rotation: 0,
  })),
};

describe("print page selection", () => {
  it("resolves ranges without duplicates in document order", () => {
    expect(
      resolvePrintSelection(document, { kind: "ranges", value: "1,3-5" }),
    ).toEqual(["p1", "p3", "p4", "p5"]);
    expect(
      resolvePrintSelection(document, { kind: "ranges", value: " 3, 1 ,3 " }),
    ).toEqual(["p1", "p3"]);
  });
  it.each(["1, 3–5", "1, 3 — 5"])(
    "accepts a pasted typographic range %s",
    (value) => {
      expect(
        resolvePrintSelection(document, { kind: "ranges", value }),
      ).toEqual(["p1", "p3", "p4", "p5"]);
    },
  );
  it("keeps all independent from thumbnail selection and current tied to its page identity", () => {
    expect(resolvePrintSelection(document, { kind: "all" })).toEqual([
      "p1",
      "p2",
      "p3",
      "p4",
      "p5",
    ]);
    expect(
      resolvePrintSelection(document, { kind: "current", pageId: "p4" }),
    ).toEqual(["p4"]);
    expect(() =>
      resolvePrintSelection(document, { kind: "current", pageId: "deleted" }),
    ).toThrow(/page/i);
  });
  it.each([
    "",
    " ",
    "0",
    "-1",
    "5-3",
    "6",
    "1.5",
    "1,",
    "1,,3",
    "1-2-3",
    "NaN",
    "9007199254740993",
  ])("rejects invalid custom range %j", (value) => {
    expect(() =>
      resolvePrintSelection(document, { kind: "ranges", value }),
    ).toThrow();
  });
});
