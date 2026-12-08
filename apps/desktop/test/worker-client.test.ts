import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { WorkerClient } from "../src/main/worker-client";
const fixture = fileURLToPath(
  new URL("./fixtures/worker.cjs", import.meta.url),
);
describe("WorkerClient real subprocess boundary", () => {
  it("reports a worker crash to acquisition owners and can reconnect without replaying the failed request", async () => {
    const worker = new WorkerClient(process.execPath, [fixture]);
    const events: string[] = [];
    worker.onEvent((event) => events.push(String(event.event)));
    try {
      await expect(worker.call("crash", {})).rejects.toThrow(/завершился/);
      expect(events).toContain("workerClosed");
      expect(await worker.call("echo", { newRequest: true })).toEqual({
        newRequest: true,
      });
    } finally {
      worker.dispose();
    }
  });
  it("correlates responses and keeps diagnostics outside protocol", async () => {
    const worker = new WorkerClient(process.execPath, [fixture]);
    try {
      expect(await worker.call("echo", { value: "данные" })).toEqual({
        value: "данные",
      });
    } finally {
      worker.dispose();
    }
  });
  it("rejects pending requests when worker crashes", async () => {
    const worker = new WorkerClient(process.execPath, [fixture]);
    try {
      await expect(worker.call("crash", {})).rejects.toThrow(/завершился/);
    } finally {
      worker.dispose();
    }
  });
  it("rejects a request that exceeds its timeout", async () => {
    const worker = new WorkerClient(process.execPath, [fixture]);
    try {
      await expect(worker.call("hang", {}, 40)).rejects.toThrow(
        /время ожидания/,
      );
    } finally {
      worker.dispose();
    }
  });
});
