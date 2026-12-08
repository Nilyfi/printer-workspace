import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat, readFile } from "node:fs/promises";
import { load } from "js-yaml";
import path from "node:path";
import { Data, NtExecutable, NtExecutableResource, Resource } from "resedit";
const dir = path.resolve("release/win-unpacked");
const required = [
  "Printer Workspace.exe",
  "resources/app.asar",
  "resources/app-update.yml",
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
const installer = `Printer-Workspace-Setup-${version}.exe`;
const installerPath = path.join("release", installer);
const installerSize = (await stat(installerPath)).size;
const blockMap = `${installer}.blockmap`;
if (!installerSize || !(await stat(path.join("release", blockMap))).size) {
  throw Error("Current installer or differential block map is empty");
}
const manifest = load(await readFile(path.join("release", "latest.yml"), "utf8"));
const file = manifest?.files?.length === 1 ? manifest.files[0] : undefined;
const sha512 = createHash("sha512");
for await (const chunk of createReadStream(installerPath)) sha512.update(chunk);
if (
  manifest?.version !== version ||
  file?.url !== installer ||
  file?.size !== installerSize ||
  file?.sha512 !== sha512.digest("base64")
) {
  throw Error("latest.yml does not match the current installer");
}
const feed = load(await readFile(path.join(dir, "resources/app-update.yml"), "utf8"));
if (
  feed?.provider !== "github" ||
  feed?.owner !== "Nilyfi" ||
  feed?.repo !== "printer-workspace" ||
  feed?.protocol !== "https" ||
  feed?.private !== false
) {
  throw Error("The packaged updater does not point to the public HTTPS release feed");
}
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
await verifyIcon(installerPath);
console.log(
  JSON.stringify(
    {
      status: "PASS",
      resources: required.length,
      installer,
      updateFiles: ["latest.yml", blockMap],
      runtime: "self-contained win-x64",
      customIcon: `${expectedIcons.length} resolutions verified in EXE and installer`,
    },
    null,
    2,
  ),
);
