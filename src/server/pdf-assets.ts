import { readFileSync } from "node:fs";
import path from "node:path";
import { brotliDecompressSync } from "node:zlib";
import type { Handler } from "hono";
import { z } from "zod";

export function readPdfAssets(webRoot: string): Map<string, Uint8Array<ArrayBuffer>> {
  const data = brotliDecompressSync(readFileSync(path.join(webRoot, "pdfjs-data.br")), {
    maxOutputLength: 4 * 1024 * 1024,
  });
  const end = data.indexOf(10);
  const index = z
    .array(z.tuple([z.string(), z.int().positive()]))
    .parse(JSON.parse(data.toString("utf8", 0, end)));
  const assets = new Map<string, Uint8Array<ArrayBuffer>>();
  let offset = end + 1;
  for (const [name, length] of index) {
    assets.set(name, new Uint8Array(data.subarray(offset, offset + length)));
    offset += length;
  }
  if (offset !== data.length) throw new Error("Invalid PDF.js asset index");
  return assets;
}

// No request path is passed to the filesystem. Load the local bundle only on first use.
export function servePdfAssets(webRoot: string): Handler {
  let assets: ReturnType<typeof readPdfAssets> | undefined;
  return (context) => {
    assets ??= readPdfAssets(webRoot);
    const name = context.req.path.slice("/pdfjs/".length);
    const asset = assets.get(name);
    if (!asset) return context.notFound();
    const type = name.endsWith(".js")
      ? "text/javascript"
      : name.endsWith(".ttf")
        ? "font/ttf"
        : "application/octet-stream";
    context.header("Content-Type", type);
    context.header("Cross-Origin-Resource-Policy", "same-origin");
    return context.body(asset);
  };
}
