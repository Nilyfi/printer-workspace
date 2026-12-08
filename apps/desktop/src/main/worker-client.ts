import { localized, type Language } from "../shared/language";
import { workerErrorMessage } from "./worker-messages";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
export class WorkerClient {
  private child?: ChildProcessWithoutNullStreams;
  private pending = new Map<
    string,
    {
      resolve: (v: unknown) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private handlers = new Set<(event: Record<string, unknown>) => void>();
  private buffer = "";
  private diagnostic = "";
  constructor(
    private exe: string,
    private args: string[] = [],
    private getLanguage: () => Language = () => "ru",
  ) {}
  private t(russian: string, english: string): string {
    return localized(this.getLanguage(), russian, english);
  }
  private start(): ChildProcessWithoutNullStreams {
    if (this.child) return this.child;
    const child = spawn(this.exe, this.args, {
      stdio: "pipe",
      windowsHide: true,
    });
    this.child = child;
    this.buffer = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (s: string) => {
      this.diagnostic = (this.diagnostic + s).slice(-4096);
    });
    child.stdout.on("data", (s: string) => {
      this.buffer += s;
      if (this.buffer.length > 1024 * 1024) {
        this.failAll(
          new Error(
            this.t(
              "Некорректный ответ службы устройства",
              "Invalid response from the device service",
            ),
          ),
        );
        child.kill();
        return;
      }
      let end: number;
      while ((end = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, end).trim();
        this.buffer = this.buffer.slice(end + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as Record<string, unknown>;
          if (msg.version !== 1) continue;
          if (typeof msg.event === "string") {
            for (const handler of this.handlers) handler(msg);
            continue;
          }
          if (typeof msg.requestId !== "string") continue;
          const item = this.pending.get(msg.requestId);
          if (!item) continue;
          this.pending.delete(msg.requestId);
          clearTimeout(item.timer);
          if (msg.error) {
            const err = msg.error as { code?: string; message?: string };
            const language = this.getLanguage();
            item.reject(
              new Error(
                workerErrorMessage(
                  language,
                  err,
                  localized(
                    language,
                    "Ошибка службы устройства",
                    "Device service error",
                  ),
                ),
              ),
            );
          } else item.resolve(msg.result);
        } catch {
          this.failAll(
            new Error(
              this.t(
                "Не удалось прочитать ответ службы устройства",
                "Could not read the device service response",
              ),
            ),
          );
          child.kill();
        }
      }
    });
    child.on("error", (e) => {
      if (this.child !== child) return;
      this.child = undefined;
      this.failAll(
        new Error(
          this.t(
            `Не удалось запустить службу устройства: ${e.message}`,
            `Could not start the device service: ${e.message}`,
          ),
        ),
      );
      for (const handler of this.handlers)
        handler({ version: 1, event: "workerClosed" });
    });
    child.on("close", () => {
      if (this.child !== child) return;
      this.child = undefined;
      this.failAll(
        new Error(
          this.t(
            "Процесс устройства завершился. Можно повторить подключение.",
            "The device service was closed. You can try reconnecting.",
          ),
        ),
      );
      for (const handler of this.handlers)
        handler({ version: 1, event: "workerClosed" });
    });
    return child;
  }
  call<T = unknown>(
    method: string,
    params: unknown,
    timeout = 120000,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const requestId = randomUUID();
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(
          new Error(
            this.t(
              "Истекло время ожидания устройства",
              "The device did not respond in time",
            ),
          ),
        );
      }, timeout);
      this.pending.set(requestId, {
        resolve: (v) => resolve(v as T),
        reject,
        timer,
      });
      try {
        const text = JSON.stringify({ version: 1, requestId, method, params });
        if (text.length > 1024 * 1024)
          throw new Error(
            this.t("Слишком большой запрос", "The request is too large"),
          );
        this.start().stdin.write(text + "\n", (e) => {
          if (e) {
            const p = this.pending.get(requestId);
            if (p) {
              clearTimeout(p.timer);
              this.pending.delete(requestId);
              p.reject(e);
            }
          }
        });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(e);
      }
    });
  }
  private failAll(error: Error): void {
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    this.pending.clear();
  }
  onEvent(handler: (event: Record<string, unknown>) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }
  dispose(): void {
    this.reset();
    this.handlers.clear();
  }
  reset(): void {
    const child = this.child;
    this.child = undefined;
    child?.kill();
    this.failAll(
      new Error(
        this.t(
          "Служба устройства остановлена",
          "The device service was stopped",
        ),
      ),
    );
    for (const handler of this.handlers)
      handler({ version: 1, event: "workerClosed" });
  }
}
