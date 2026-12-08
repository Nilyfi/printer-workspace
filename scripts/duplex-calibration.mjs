import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import readline from "node:readline";
const root = process.cwd(),
  back = process.argv.includes("--back"),
  dir = path.join(root, "artifacts/hardware/duplex-calibration");
await mkdir(dir, { recursive: true });
const pdf = await PDFDocument.create(),
  font = await pdf.embedFont(StandardFonts.HelveticaBold);
for (const number of back ? [2, 4] : [1, 3]) {
  const page = pdf.addPage([(210 * 72) / 25.4, (297 * 72) / 25.4]);
  page.drawRectangle({
    x: 40,
    y: 750,
    width: 510,
    height: 30,
    color: back ? rgb(0.2, 0.5, 0.8) : rgb(0.2, 0.65, 0.45),
  });
  page.drawText("TOP - SAME EDGE ON FRONT AND BACK", {
    x: 48,
    y: 758,
    font,
    size: 16,
    color: rgb(1, 1, 1),
  });
  page.drawText(back ? "BACK" : "FRONT", { x: 70, y: 650, font, size: 38 });
  page.drawText(String(number), { x: 170, y: 380, font, size: 220 });
  page.drawText("Printer Workspace - duplex calibration", {
    x: 48,
    y: 80,
    font,
    size: 14,
  });
}
const file = path.join(dir, back ? "backs-2-4.pdf" : "fronts-1-3.pdf");
await writeFile(file, await pdf.save());
const worker = spawn(
    path.join(root, "native/Printer.Worker/publish/Printer.Worker.exe"),
    [],
    { stdio: "pipe", windowsHide: true },
  ),
  pending = new Map();
let serial = 0;
readline.createInterface({ input: worker.stdout }).on("line", (line) => {
  try {
    const m = JSON.parse(line),
      p = pending.get(m.requestId);
    if (p) {
      pending.delete(m.requestId);
      m.error ? p.reject(Error(m.error.message)) : p.resolve(m.result);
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
  for (const p of pending.values()) p.reject(Error("Calibration timed out"));
  worker.kill();
}, 120000);
let report;
try {
  const devices = await call("devices/list", {}),
    p = devices.printers.find((p) => /HP/i.test(p.name)),
    size = p?.capabilities.paperSizes.find((p) => /\bA4\b/i.test(p.name)),
    type =
      p?.capabilities.paperTypes.find((p) => /обычн|plain/i.test(p.name)) ??
      p?.capabilities.paperTypes[0];
  if (!p || !size || !type) throw Error("HP/A4/plain unavailable");
  await call("print/submit", {
    pdfPath: file,
    printerId: p.id,
    color: "color",
    orientation: "portrait",
    paperSizeId: size.id,
    paperTypeId: type.id,
    jobName: back
      ? "Duplex calibration BACK 2 4"
      : "Duplex calibration FRONT 1 3",
  });
  report = {
    status: "submitted",
    phase: back ? "back" : "front",
    pages: back ? [2, 4] : [1, 3],
  };
} catch (e) {
  report = { status: "failed", error: e.message };
} finally {
  clearTimeout(timeout);
  worker.kill();
}
await writeFile(
  path.join(dir, back ? "back-result.json" : "front-result.json"),
  JSON.stringify(report, null, 2),
);
console.log(JSON.stringify(report));
