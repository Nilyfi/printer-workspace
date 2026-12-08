import type { Compression, ExportOptions } from "@printer/contracts";

export type CompressionPolicy =
  { lossless: true } | { lossless: false; jpegQuality: number };

export function compressionPolicy(
  level: Compression,
  format: ExportOptions["format"],
): CompressionPolicy {
  if (format !== "pdf" && format !== "jpg")
    throw new Error("Unsupported export format");
  const qualities: Record<Compression, number> = {
    none: 100,
    low: 92,
    medium: 82,
    high: 65,
  };
  if (!Object.hasOwn(qualities, level))
    throw new Error("Unsupported compression level");
  return level === "none" && format === "pdf"
    ? { lossless: true }
    : { lossless: false, jpegQuality: qualities[level] };
}
