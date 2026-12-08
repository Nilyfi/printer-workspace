import type { Language } from "../shared/language";
import { workerStatus } from "./worker-messages";
import { z } from "zod";
import type { CartridgeColor, PrinterSupplies } from "@printer/contracts";
import type { WorkerClient } from "./worker-client";

const colors: CartridgeColor[] = ["black", "cyan", "magenta", "yellow"];
const responseSchema = z.object({
  printerId: z.string(),
  status: z.enum(["ok", "unavailable", "unsupported"]),
  cartridges: z
    .array(
      z.object({
        color: z.enum(["black", "cyan", "magenta", "yellow"]),
        levelPercent: z.number().min(0).max(100).nullable(),
        name: z
          .string()
          .max(200)
          .nullish()
          .transform((value) => value ?? undefined),
      }),
    )
    .max(4)
    .refine(
      (values) => new Set(values.map((c) => c.color)).size === values.length,
    ),
  checkedAt: z.iso.datetime({ offset: true }),
  message: z
    .string()
    .max(1000)
    .nullish()
    .transform((value) => value ?? undefined),
});

/** Telemetry is independent of document busy state and never persisted as current. */
export class SuppliesReader {
  private cache = new Map<
    string,
    { value: PrinterSupplies; expires: number }
  >();
  private pending = new Map<string, Promise<PrinterSupplies>>();
  constructor(
    private worker: Pick<WorkerClient, "call">,
    private getLanguage: () => Language = () => "ru",
  ) {}

  private localize(value: PrinterSupplies): PrinterSupplies {
    const result = structuredClone(value);
    if (result.message)
      result.message = workerStatus(this.getLanguage(), result.message);
    return result;
  }

  async read(printerId: string, refresh = false): Promise<PrinterSupplies> {
    const pending = this.pending.get(printerId);
    if (pending) return this.localize(await pending);
    const cached = this.cache.get(printerId);
    if (!refresh && cached && cached.expires > Date.now())
      return this.localize(cached.value);
    const request = this.query(printerId);
    this.pending.set(printerId, request);
    try {
      const value = await request;
      this.cache.set(printerId, { value, expires: Date.now() + 30000 });
      return this.localize(value);
    } finally {
      this.pending.delete(printerId);
    }
  }

  private async query(printerId: string): Promise<PrinterSupplies> {
    try {
      const result = responseSchema.parse(
        await this.worker.call("printer/supplies", { printerId }, 15000),
      );
      if (result.printerId !== printerId) throw Error("Mismatched printer");
      return {
        ...result,
        cartridges: colors.map((color) => {
          const cartridge = result.cartridges.find((c) => c.color === color);
          return {
            ...cartridge,
            color,
            levelPercent:
              result.status === "ok" ? (cartridge?.levelPercent ?? null) : null,
          };
        }),
      };
    } catch {
      return {
        printerId,
        status: "unavailable",
        cartridges: colors.map((color) => ({ color, levelPercent: null })),
        checkedAt: new Date().toISOString(),
        message:
          "Не удалось получить уровни картриджей. Проверьте подключение принтера и повторите запрос.",
      };
    }
  }
}
