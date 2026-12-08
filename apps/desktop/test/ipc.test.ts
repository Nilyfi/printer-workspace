import { it, expect } from "vitest";
import { validateCall } from "../src/main/ipc-validation";
it("rejects arbitrary method names and path-shaped input at the renderer boundary", () => {
  expect(() => validateCall("exec", ["powershell"])).toThrow();
  expect(() => validateCall("getState", ["C:/secret"])).toThrow();
  expect(() =>
    validateCall("startScan", [
      {
        scannerId: "x",
        driver: "wia",
        source: "glass",
        dpi: 0,
        color: "gray",
        pageSize: "A4",
      },
      { kind: "append" },
    ]),
  ).toThrow();
});
it("accepts a well-formed source-coordinate crop without allowing zero-size rectangles", () => {
  expect(
    validateCall("applyCommand", [
      {
        type: "crop",
        pageId: "p",
        rect: { x: 10, y: 20, width: 30, height: 40 },
      },
    ]),
  ).toHaveLength(1);
  expect(() =>
    validateCall("applyCommand", [
      {
        type: "crop",
        pageId: "p",
        rect: { x: 10, y: 20, width: 0, height: 40 },
      },
    ]),
  ).toThrow();
});
