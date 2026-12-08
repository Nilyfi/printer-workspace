// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UpdatesPanel } from "../src/renderer/UpdatesPanel";

afterEach(cleanup);

it("offers an update and downloads only after the user clicks", () => {
  const request = vi.fn();
  render(
    <UpdatesPanel
      language="en"
      updates={{
        state: { phase: "available", currentVersion: "0.1.11", availableVersion: "0.1.12" },
        request,
      }}
    />,
  );
  expect(screen.getByText("Version 0.1.12 is available.")).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Download update" }));
  expect(request).toHaveBeenCalledWith("download");
});

it("requires a separate restart after download and explains when work blocks it", () => {
  const request = vi.fn();
  render(
    <UpdatesPanel
      language="ru"
      updates={{
        state: { phase: "ready", currentVersion: "0.1.11", availableVersion: "0.1.12" },
        request,
        actionError: "blocked",
      }}
    />,
  );
  expect(screen.getByRole("alert").textContent).toContain("Завершите");
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Перезапустить и обновить" }));
  expect(request).toHaveBeenCalledWith("install");
});

it("offers the release page and a recheck when automatic updates are unavailable", () => {
  const request = vi.fn();
  render(
    <UpdatesPanel
      language="en"
      updates={{
        state: { phase: "manual-update", currentVersion: "0.1.11", availableVersion: "0.1.12" },
        request,
      }}
    />,
  );
  expect(screen.getByRole("status").textContent).toContain("Version 0.1.12 was published without automatic updates");
  expect(screen.queryByRole("button", { name: "Download update" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open GitHub releases" }));
  expect(request).toHaveBeenLastCalledWith("openRelease");
  fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
  expect(request).toHaveBeenLastCalledWith("check");
});
