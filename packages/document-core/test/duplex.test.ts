import { describe, expect, it } from "vitest";
import { defaultPrintSettings } from "@printer/contracts";
import type {
  DocumentSnapshot,
  PrintSettings,
  ReloadProfile,
} from "@printer/contracts";
import { advanceDuplex, composePrintLayout, planDuplex } from "../src/index";

const document = (count: number): DocumentSnapshot => ({
  id: "d",
  revision: 1,
  pages: Array.from({ length: count }, (_, i) => ({
    id: String(i + 1),
    assetId: `a${i}`,
    kind: "image",
    widthPx: 100,
    heightPx: 100,
    dpiX: 300,
    dpiY: 300,
    rotation: 0,
  })),
});
const settings = (extra: Partial<PrintSettings> = {}): PrintSettings => ({
  ...defaultPrintSettings(),
  sides: "manual-duplex",
  ...extra,
});
const profile: ReloadProfile = {
  id: "calibrated",
  verified: true,
  reverseBacks: true,
  backRotation: 0,
  instruction: "Use the measured reload instruction.",
};

describe("manual duplex physical sheets", () => {
  it.each([
    [1, [["1", null]]],
    [2, [["1", "2"]]],
    [
      3,
      [
        ["1", "2"],
        ["3", null],
      ],
    ],
    [
      5,
      [
        ["1", "2"],
        ["3", "4"],
        ["5", null],
      ],
    ],
  ] as const)(
    "pairs %i source pages with an explicit blank final back",
    (count, want) => {
      const s = settings();
      const result = planDuplex(
        composePrintLayout(document(count), s),
        s,
        profile,
      );
      expect(
        result.sheets.map((sheet) => [
          sheet.front.cells[0].pageId,
          sheet.back!.cells[0].pageId,
        ]),
      ).toEqual(want);
      expect(result.frontPass.map((side) => side.cells[0].pageId)).toEqual(
        want.map((pair) => pair[0]),
      );
      expect(result.backPass.map((side) => side.cells[0].pageId)).toEqual(
        [...want].reverse().map((pair) => pair[1]),
      );
      expect(result.instruction).toBe(profile.instruction);
    },
  );

  it("pairs the resolved selection before applying device ordering", () => {
    const s = settings({ pageSelection: { kind: "ranges", value: "2-4" } });
    const result = planDuplex(composePrintLayout(document(5), s), s, {
      ...profile,
      reverseBacks: false,
    });
    expect(
      result.sheets.map((sheet) => [
        sheet.front.cells[0].pageId,
        sheet.back!.cells[0].pageId,
      ]),
    ).toEqual([
      ["2", "3"],
      ["4", null],
    ]);
    expect(result.backPass.map((side) => side.cells[0].pageId)).toEqual([
      "3",
      null,
    ]);
  });

  it("keeps N-up front/back pairs intact for uncollated copies", () => {
    const s = settings({ pagesPerSide: 2, copies: 2, collate: false });
    const result = planDuplex(composePrintLayout(document(5), s), s, profile);
    expect(
      result.sheets.map((sheet) => [
        sheet.front.cells.map((c) => c.pageId),
        sheet.back!.cells.map((c) => c.pageId),
      ]),
    ).toEqual([
      [
        ["1", "2"],
        ["3", "4"],
      ],
      [
        ["1", "2"],
        ["3", "4"],
      ],
      [
        ["5", null],
        [null, null],
      ],
      [
        ["5", null],
        [null, null],
      ],
    ]);
    expect(
      result.frontPass.map((side) => side.cells.map((c) => c.pageId)),
    ).toEqual([
      ["1", "2"],
      ["1", "2"],
      ["5", null],
      ["5", null],
    ]);
    expect(
      result.backPass.map((side) => side.cells.map((c) => c.pageId)),
    ).toEqual([
      [null, null],
      [null, null],
      ["3", "4"],
      ["3", "4"],
    ]);
  });

  it("repeats complete sheet sets when collated", () => {
    const s = settings({ copies: 2 });
    const result = planDuplex(composePrintLayout(document(3), s), s, profile);
    expect(
      result.sheets.map((sheet) => [
        sheet.front.cells[0].pageId,
        sheet.back!.cells[0].pageId,
      ]),
    ).toEqual([
      ["1", "2"],
      ["3", null],
      ["1", "2"],
      ["3", null],
    ]);
  });

  it.each([
    ["portrait", "long", 0],
    ["portrait", "short", 180],
    ["landscape", "long", 180],
    ["landscape", "short", 0],
  ] as const)(
    "adapts measured feed rotation for %s %s binding",
    (orientation, binding, rotation) => {
      const s = settings({ orientation, binding });
      const result = planDuplex(composePrintLayout(document(2), s), s, profile);
      expect(result.backPass[0].rotation).toBe(rotation);
      expect(result.frontPass[0].rotation).toBe(0);
    },
  );

  it("adds measured profile rotation and never changes source page rotation", () => {
    const s = settings({ binding: "short" });
    const layout = composePrintLayout(document(2), s);
    const result = planDuplex(layout, s, { ...profile, backRotation: 90 });
    expect(result.backPass[0].rotation).toBe(270);
    expect(result.backPass[0].cells[0].rotation).toBe(0);
    expect(layout.sides[1].rotation).toBe(0);
  });

  it("blocks missing hardware verification rather than inventing reload instructions", () => {
    const s = settings();
    const layout = composePrintLayout(document(3), s);
    expect(() =>
      planDuplex(layout, s, { ...profile, verified: false }),
    ).toThrow(/verif|calibrat/i);
    expect(() =>
      planDuplex(layout, s, { ...profile, instruction: "" }),
    ).toThrow(/instruction/i);
  });
});

describe("manual duplex lifecycle", () => {
  it("requires completed first pass and explicit continue before a single back submission", () => {
    expect(advanceDuplex("prepared", "submitFront")).toBe("frontSubmitted");
    expect(advanceDuplex("frontSubmitted", "frontComplete")).toBe(
      "awaitingReload",
    );
    expect(advanceDuplex("awaitingReload", "continue")).toBe("backSubmitted");
    expect(() => advanceDuplex("prepared", "continue")).toThrow();
    expect(() => advanceDuplex("frontSubmitted", "continue")).toThrow();
    expect(() => advanceDuplex("backSubmitted", "continue")).toThrow();
    expect(() => advanceDuplex("frontSubmitted", "submitFront")).toThrow();
  });

  it("does not resubmit after interruption, disconnect or application restart", () => {
    expect(advanceDuplex("frontSubmitted", "interrupt")).toBe("interrupted");
    expect(advanceDuplex("awaitingReload", "restart")).toBe("interrupted");
    expect(advanceDuplex("interrupted", "restart")).toBe("interrupted");
    expect(() => advanceDuplex("interrupted", "submitFront")).toThrow();
    expect(() => advanceDuplex("interrupted", "continue")).toThrow();
  });
});
