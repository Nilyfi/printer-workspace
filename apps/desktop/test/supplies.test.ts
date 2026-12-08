import { describe, expect, it, vi } from "vitest";
import { SuppliesReader } from "../src/main/supplies";
import { validateCall } from "../src/main/ipc-validation";
import { ApplicationHost } from "../src/main/application";

const response = () => ({
  printerId: "HP USB",
  status: "ok",
  checkedAt: new Date().toISOString(),
  cartridges: [
    { color: "black", levelPercent: 0 },
    { color: "cyan", levelPercent: 42 },
    { color: "magenta", levelPercent: null },
  ],
});

describe("supplies reader", () => {
  it("keeps zero distinct from unknown, fills missing colors and caches until forced", async () => {
    const call = vi.fn(async () => response());
    const reader = new SuppliesReader({ call } as never);
    const result = await reader.read("HP USB");
    expect(result.cartridges).toEqual([
      { color: "black", levelPercent: 0 },
      { color: "cyan", levelPercent: 42 },
      { color: "magenta", levelPercent: null },
      { color: "yellow", levelPercent: null },
    ]);
    await reader.read("HP USB");
    expect(call).toHaveBeenCalledTimes(1);
    await reader.read("HP USB", true);
    expect(call).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenLastCalledWith(
      "printer/supplies",
      { printerId: "HP USB" },
      15000,
    );
  });

  it("deduplicates concurrent refreshes and retries after failure", async () => {
    let reject!: (e: Error) => void;
    const call = vi.fn(
      () =>
        new Promise((_, no) => {
          reject = no;
        }),
    );
    const reader = new SuppliesReader({ call } as never);
    const a = reader.read("HP USB");
    const b = reader.read("HP USB", true);
    expect(call).toHaveBeenCalledTimes(1);
    reject(Error("offline"));
    expect((await a).status).toBe("unavailable");
    expect(await b).toEqual(await a);
    call.mockResolvedValueOnce(response() as never);
    expect((await reader.read("HP USB", true)).status).toBe("ok");
  });

  it.each([
    { ...response(), printerId: "Another printer" },
    { ...response(), cartridges: [{ color: "black", levelPercent: 101 }] },
    { ...response(), cartridges: [{ color: "black", levelPercent: -1 }] },
    {
      ...response(),
      cartridges: [
        { color: "black", levelPercent: 20 },
        { color: "black", levelPercent: 30 },
      ],
    },
  ])("rejects malformed or mismatched telemetry", async (value) => {
    const reader = new SuppliesReader({ call: async () => value } as never);
    const result = await reader.read("HP USB");
    expect(result.status).toBe("unavailable");
    expect(result.cartridges.every((c) => c.levelPercent === null)).toBe(true);
  });

  it("never retains percentages in an unavailable response", async () => {
    const reader = new SuppliesReader({
      call: async () => ({ ...response(), status: "unavailable" }),
    } as never);
    expect(
      (await reader.read("HP USB")).cartridges.every(
        (c) => c.levelPercent === null,
      ),
    ).toBe(true);
  });

  it("accepts nullable optional fields from the native JSON serializer", async () => {
    const reader = new SuppliesReader({
      call: async () => ({
        ...response(),
        message: null,
        cartridges: [{ color: "black", levelPercent: 90, name: null }],
      }),
    } as never);
    expect((await reader.read("HP USB")).cartridges[0]).toEqual({
      color: "black",
      levelPercent: 90,
      name: undefined,
    });
  });

  it("validates IPC arguments without exposing paths or arbitrary queries", () => {
    expect(validateCall("getPrinterSupplies", ["HP USB", true])).toEqual([
      "HP USB",
      true,
    ]);
    expect(() => validateCall("getPrinterSupplies", ["", true])).toThrow();
    expect(() =>
      validateCall("getPrinterSupplies", ["HP USB", "force"]),
    ).toThrow();
    expect(() =>
      validateCall("getPrinterSupplies", ["HP USB", true, "query"]),
    ).toThrow();
  });

  it("expires telemetry after 30 seconds", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(100000);
    try {
      const call = vi.fn(async () => response());
      const reader = new SuppliesReader({ call } as never);
      await reader.read("HP USB");
      clock.mockReturnValue(130001);
      await reader.read("HP USB");
      expect(call).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it("accepts only discovered printers and never changes document busy state", async () => {
    const call = vi.fn(async (method: string) =>
      method === "devices/list"
        ? {
            printers: [
              {
                id: "HP USB",
                name: "HP USB",
                isDefault: true,
                capabilities: {
                  color: true,
                  maxCopies: 1,
                  paperSizes: [],
                  paperTypes: [],
                },
              },
            ],
            scanners: [],
            warnings: [],
          }
        : response(),
    );
    const host = new ApplicationHost(
      "unused-test-root",
      { call, onEvent: () => () => {} } as never,
      {} as never,
    );
    await host.listDevices();
    const before = host.getState();
    await expect(host.getPrinterSupplies("arbitrary queue")).rejects.toThrow(
      /Принтер не найден/,
    );
    expect(call).toHaveBeenCalledTimes(1);
    expect((await host.getPrinterSupplies("HP USB")).status).toBe("ok");
    expect(host.getState()).toEqual(before);
  });
});
