// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RecoveryNotice } from "../src/renderer/RecoveryNotice";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
it("expires once without restarting on state updates or section navigation", () => {
  const view = render(<RecoveryNotice />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Восстановлен предыдущий документ",
  );
  act(() => vi.advanceTimersByTime(3000));
  view.rerender(<RecoveryNotice hidden />);
  act(() => vi.advanceTimersByTime(2000));
  view.rerender(<RecoveryNotice />);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});
it("can be dismissed immediately and stays dismissed when the same session updates", () => {
  const view = render(<RecoveryNotice />);
  fireEvent.click(
    screen.getByRole("button", {
      name: "Закрыть уведомление о восстановлении",
    }),
  );
  view.rerender(<RecoveryNotice />);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});
