// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PerspectiveQuad } from "@printer/contracts";
import { CropEditor } from "../src/renderer/CropEditor";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("moves only the chosen corner and offers four free corners without pixel inputs", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const quad: PerspectiveQuad = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 200 },
    { x: 0, y: 200 },
  ];
  const change = vi.fn();
  render(
    <CropEditor
      url="test.png"
      width={100}
      height={200}
      rect={{ x: 0, y: 0, width: 100, height: 200 }}
      onChange={() => {
        throw Error("Rectangular edit used");
      }}
      quad={quad}
      onQuadChange={change}
    />,
  );
  fireEvent.keyDown(
    screen.getByRole("button", { name: "Верхний левый угол" }),
    { key: "ArrowRight", shiftKey: true },
  );
  expect(change).toHaveBeenLastCalledWith([{ x: 10, y: 0 }, ...quad.slice(1)]);
  expect(screen.getAllByRole("button")).toHaveLength(4);
  expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
});
