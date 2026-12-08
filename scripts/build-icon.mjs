import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

// Windows selects the closest size for Explorer, the taskbar and DPI scaling.
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const svg = await readFile(new URL("../assets/app.svg", import.meta.url));
const frames = await Promise.all(
  sizes.map((size) =>
    sharp(svg, { density: 384 }).resize(size, size).png().toBuffer(),
  ),
);
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1, 2); // ICONDIR: ICO, not CUR.
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
frames.forEach((frame, index) => {
  const entry = 6 + index * 16;
  header[entry] = header[entry + 1] = sizes[index] === 256 ? 0 : sizes[index];
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(frame.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += frame.length;
});
await writeFile(
  new URL("../assets/app.ico", import.meta.url),
  Buffer.concat([header, ...frames]),
);
console.log(`Built app.ico: ${sizes.join(", ")} px`);
