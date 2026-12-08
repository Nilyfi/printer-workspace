import { existsSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  copyFile,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
const root = process.cwd(),
  out = path.join(root, "licenses/vendor");
await mkdir(out, { recursive: true });
const seen = new Set(),
  records = [];
async function collect(name, from = root) {
  const rootPackage = path.join(root, "node_modules", name);
  const nestedPackage = path.join(from, "node_modules", name);
  const dir = from !== root && existsSync(path.join(nestedPackage, "package.json"))
    ? nestedPackage
    : rootPackage;
  if (seen.has(dir)) return;
  seen.add(dir);
  let pkg;
  try {
    pkg = JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"));
  } catch {
    return;
  }
  const folder = name.replaceAll("/", "__");
  const dest = path.join(out, dir === rootPackage ? folder : `${folder}__${pkg.version}`);
  await mkdir(dest, { recursive: true });
  for (const file of await readdir(dir)) {
    if (/^(licen[sc]e|copying|notice|copyright)([.-]|$)/i.test(file)) {
      try {
        await copyFile(path.join(dir, file), path.join(dest, file));
      } catch {}
    }
  }
  records.push({
    name,
    version: pkg.version,
    license: pkg.license,
    repository: pkg.repository,
  });
  for (const dep of Object.keys({
    ...pkg.dependencies,
    ...pkg.optionalDependencies,
  }))
    await collect(dep, dir);
}
for (const name of [
  "electron",
  "electron-updater",
  "react",
  "react-dom",
  "@base-ui/react",
  "lucide-react",
  "pdf-lib",
  "pdfjs-dist",
  "sharp",
  "zod",
  "@fontsource-variable/inter",
])
  await collect(name);
for (const file of ["LICENSE", "LICENSES.chromium.html"]) {
  try {
    await copyFile(
      path.join(root, "node_modules/electron/dist", file),
      path.join(out, "electron", file),
    );
  } catch {}
}
const nuget =
  process.env.NUGET_PACKAGES ?? path.join(os.homedir(), ".nuget/packages");
const workerDeps = JSON.parse(
  await readFile(path.join(root, "native/Printer.Worker/publish/Printer.Worker.deps.json"), "utf8"),
);
for (const [identity, library] of Object.entries(workerDeps.libraries)) {
  const [name, version] = identity.toLowerCase().replace(/^runtimepack\./, "").split("/");
  if (library.type !== "package" && !identity.startsWith("runtimepack.")) continue;
  const dir = path.join(nuget, name, version),
    dest = path.join(out, name);
  await mkdir(dest, { recursive: true });
  for (const file of await readdir(dir)) {
    if (/licen[sc]e|notice|copying|\.nuspec$/i.test(file))
      await copyFile(path.join(dir, file), path.join(dest, file));
  }
}
await copyFile(
  path.join(nuget, "naps2.sdk/1.6.0/LICENSE"),
  path.join(root, "licenses/NAPS2-LGPL-2.1.txt"),
);
await writeFile(
  path.join(out, "components.json"),
  JSON.stringify(records, null, 2),
);
console.log(
  `Collected notices for ${records.length} npm components and NAPS2 packages.`,
);
