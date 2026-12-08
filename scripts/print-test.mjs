import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import readline from "node:readline";
const root = process.cwd(),
  dir = path.join(root, "artifacts/hardware/print-baseline");
await mkdir(dir, { recursive: true });
const pdf = await PDFDocument.create(),
  page = pdf.addPage([(210 * 72) / 25.4, (297 * 72) / 25.4]);
const font = await pdf.embedFont(StandardFonts.Helvetica);
page.drawText("Printer Workspace / HP M183fw", {
  x: 48,
  y: 780,
  font,
  size: 18,
});
page.drawText("ONE test page - color, orientation and actual size", {
  x: 48,
  y: 752,
  font,
  size: 11,
});
page.drawText("TOP / FRONT / Page 1", { x: 48, y: 715, font, size: 16 });
[
  rgb(0.1, 0.6, 0.9),
  rgb(0.9, 0.2, 0.35),
  rgb(0.9, 0.75, 0.1),
  rgb(0.15, 0.15, 0.15),
].forEach((color, i) =>
  page.drawRectangle({ x: 48 + i * 66, y: 630, width: 48, height: 48, color }),
);
page.drawText("This line should measure 100 mm:", {
  x: 48,
  y: 580,
  font,
  size: 12,
});
const x = 48,
  y = 550,
  length = (100 * 72) / 25.4;
page.drawLine({ start: { x, y }, end: { x: x + length, y }, thickness: 1 });
for (const at of [x, x + length])
  page.drawLine({
    start: { x: at, y: y - 6 },
    end: { x: at, y: y + 6 },
    thickness: 1,
  });
page.drawText("No personal documents. Native Windows/PDFium pipeline.", {
  x: 48,
  y: 490,
  font,
  size: 10,
});
const file = path.join(dir, "one-page-test.pdf");
await writeFile(file, await pdf.save());
const worker = spawn(
  path.join(root, "native/Printer.Worker/publish/Printer.Worker.exe"),
  [],
  { stdio: "pipe", windowsHide: true },
);
const pending = new Map();
let serial = 0;
readline.createInterface({ input: worker.stdout }).on("line", (line) => {
  try {
    const msg = JSON.parse(line);
    const p = pending.get(msg.requestId);
    if (p) {
      pending.delete(msg.requestId);
      msg.error ? p.reject(Error(msg.error.message)) : p.resolve(msg.result);
    }
  } catch {}
});
const call = (method, params) =>
  new Promise((resolve, reject) => {
    const requestId = String(++serial);
    pending.set(requestId, { resolve, reject });
    worker.stdin.write(
      JSON.stringify({ version: 1, requestId, method, params }) + "\n",
    );
  });
const timeout = setTimeout(() => {
  for (const p of pending.values())
    p.reject(Error("Bounded print probe timed out"));
  worker.kill();
}, 120000);
let report;
try {
  const catalog = await call("devices/list", {});
  const printer = catalog.printers.find((p) => /HP/i.test(p.name));
  if (!printer) throw Error("HP queue not found");
  const paper = printer.capabilities.paperSizes.find((p) =>
    /\bA4\b/i.test(p.name),
  );
  const media =
    printer.capabilities.paperTypes.find((p) => /обычн|plain/i.test(p.name)) ??
    printer.capabilities.paperTypes[0];
  if (!paper || !media) throw Error("A4/plain capability not found");
  const result = await call("print/submit", {
    pdfPath: file,
    printerId: printer.id,
    color: "color",
    orientation: "portrait",
    paperSizeId: paper.id,
    paperTypeId: media.id,
    jobName: "Printer Workspace - ONE test page",
  });
  report = {
    status: "submitted",
    printer: printer.name,
    result,
    physicalOutput: "awaiting_user_observation",
    createdAt: new Date().toISOString(),
  };
} catch (error) {
  report = { status: "failed", error: error.message };
} finally {
  clearTimeout(timeout);
  worker.kill();
}
await writeFile(path.join(dir, "result.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
