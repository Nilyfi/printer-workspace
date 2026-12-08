import { expect, it } from "vitest";
import { compressionPolicy } from "../src/index";

it("preserves lossless PDF embedding only for none and gives explicit JPEG quality for lossy paths", () => {
  expect(compressionPolicy("none", "pdf")).toEqual({ lossless: true });
  expect(compressionPolicy("none", "jpg")).toEqual({
    lossless: false,
    jpegQuality: 100,
  });
  expect(compressionPolicy("low", "jpg")).toEqual({
    lossless: false,
    jpegQuality: 92,
  });
  expect(compressionPolicy("medium", "pdf")).toEqual({
    lossless: false,
    jpegQuality: 82,
  });
  expect(compressionPolicy("high", "pdf")).toEqual({
    lossless: false,
    jpegQuality: 65,
  });
});
