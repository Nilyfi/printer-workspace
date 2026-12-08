import { expect, it, vi } from "vitest";
import type { AppEvent } from "@printer/contracts";
import { ApplicationHost } from "../src/main/application";

it("keeps a discovery failure readable at startup and uses the reported feeder settings on retry", async () => {
  const worker = {
    call: vi
      .fn()
      .mockRejectedValueOnce(Error("Истекло время ожидания устройства"))
      .mockResolvedValueOnce({
        printers: [],
        warnings: [],
        scanners: [
          {
            id: "scanner",
            name: "HP",
            driver: "wia",
            sources: ["adf"],
            dpi: [],
            feederDpi: [150, 600],
            feederScanAreas: [
              { id: "Letter", name: "Letter", widthMm: 216, heightMm: 279 },
            ],
          },
        ],
      }),
    onEvent: () => () => {},
  };
  const host = new ApplicationHost("unused-test-root", worker, {} as never);
  const first = host.listDevices();
  const sameSearch = host.listDevices();
  expect(host.getState().discoveringDevices).toBe(true);
  await Promise.all([
    expect(first).rejects.toThrow(),
    expect(sameSearch).rejects.toThrow(),
  ]);
  expect(worker.call).toHaveBeenCalledTimes(1);
  expect(host.getState().deviceDiscoveryError).toBe(
    "Истекло время ожидания устройства",
  );
  await host.listDevices();
  expect(host.getState().deviceDiscoveryError).toBeUndefined();
  expect(host.getState().scanSettings).toMatchObject({
    source: "adf",
    dpi: 150,
    pageSize: "Letter",
  });
});

it.each(["jobFailed", "workerClosed"])(
  "reports terminal %s after removing the status footer",
  async (event) => {
    let emit!: (value: Record<string, unknown>) => void;
    const worker = {
      call: async (method: string) =>
        method === "devices/list"
          ? {
              printers: [],
              warnings: [],
              scanners: [
                {
                  id: "scanner",
                  name: "HP USB",
                  driver: "wia",
                  sources: ["glass"],
                  dpi: [300],
                  regionMode: "software",
                },
              ],
            }
          : { accepted: true },
      onEvent: (fn: typeof emit) => {
        emit = fn;
        return () => {};
      },
    };
    const host = new ApplicationHost(
      "unused-test-root",
      worker as never,
      {} as never,
    );
    const events: AppEvent[] = [];
    host.subscribe((value) => events.push(value));
    await host.listDevices();
    const jobId = await host.startScan(
      {
        scannerId: "scanner",
        driver: "wia",
        source: "glass",
        dpi: 300,
        color: "gray",
        pageSize: "A4",
      },
      { kind: "append" },
    );
    emit({ event, jobId, error: { message: "Сканер отключён" } });
    await vi.waitFor(() => expect(host.getState().busy).toBe(false));
    expect(events).toContainEqual({
      type: "error",
      jobId,
      message:
        event === "jobFailed"
          ? "Сканер отключён"
          : expect.stringContaining("Связь с устройством прервана"),
    });
    expect(host.getState().activeJobId).toBeUndefined();
  },
);
