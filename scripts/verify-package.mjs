import { stat, readFile } from "node:fs/promises";
import path from "node:path";
import { Data, NtExecutable, NtExecutableResource, Resource } from "resedit";
const dir = path.resolve("release/win-unpacked");
const required = [
  "Printer Workspace.exe",
  "resources/app.asar",
  "resources/worker/Printer.Worker.exe",
  "resources/worker/NAPS2.Sdk.dll",
  "resources/worker/NAPS2.Worker.exe",
  "resources/worker/_win64/pdfium.dll",
];
for (const file of required) {
  const s = await stat(path.join(dir, file));
  if (!s.size) throw Error(`Empty package resource: ${file}`);
}
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const installer = `Printer Workspace Setup ${version}.exe`;
if (!(await stat(path.join("release", installer))).size)
  throw Error("Current installer is empty");
const notices = await readFile("licenses/THIRD-PARTY-NOTICES.txt", "utf8");
if (!notices.includes("LGPL")) throw Error("NAPS2 license notice missing");
const expectedIcons = Data.IconFile.from(
  await readFile("assets/app.ico"),
).icons.map((icon) => Buffer.from(icon.data.bin));
async function verifyIcon(file) {
  const executable = NtExecutable.from(await readFile(file), {
    ignoreCert: true,
  });
  const resources = NtExecutableResource.from(executable);
  const matches = Resource.IconGroupEntry.fromEntries(resources.entries).some(
    (group) => {
      const frames = group.getIconItemsFromEntries(resources.entries);
      return expectedIcons.every((expected) =>
        frames.some(
          (frame) => frame.isRaw() && expected.equals(Buffer.from(frame.bin)),
        ),
      );
    },
  );
  if (!matches) throw Error(`Custom printer icon is missing from ${file}`);
}
await verifyIcon(path.join(dir, "Printer Workspace.exe"));
await verifyIcon(path.join("release", installer));
console.log(
  JSON.stringify(
    {
      status: "PASS",
      resources: required.length,
      installer,
      runtime: "self-contained win-x64",
      customIcon: `${expectedIcons.length} resolutions verified in EXE and installer`,
    },
    null,
    2,
  ),
);
