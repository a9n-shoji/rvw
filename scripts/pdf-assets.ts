import { appendFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brotliCompressSync, constants } from "node:zlib";

// Related CMaps share enough data to compress much better together than as individual files.
export function bundlePdfAssets(repositoryRoot: string, webRoot: string): void {
  const root = path.join(repositoryRoot, "node_modules/pdfjs-dist");
  const files = [
    ...readdirSync(path.join(root, "cmaps"))
      .filter((name) => name.endsWith(".bcmap"))
      .sort()
      .map((name) => `cmaps/${name}`),
    // PDF.js uses system fonts, except for these symbols and the Helvetica fallback.
    "standard_fonts/FoxitSymbol.pfb",
    "standard_fonts/FoxitDingbats.pfb",
    "standard_fonts/LiberationSans-Regular.ttf",
    "standard_fonts/LiberationSans-Bold.ttf",
    "standard_fonts/LiberationSans-Italic.ttf",
    "standard_fonts/LiberationSans-BoldItalic.ttf",
    "wasm/jbig2_nowasm_fallback.js",
    "wasm/openjpeg_nowasm_fallback.js",
  ];
  const bytes = files.map((name) => readFileSync(path.join(root, name)));
  const index = files.map((name, i) => [name, bytes[i]!.length]);
  const data = Buffer.concat([Buffer.from(JSON.stringify(index) + "\n"), ...bytes]);
  writeFileSync(
    path.join(webRoot, "pdfjs-data.br"),
    brotliCompressSync(data, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }),
  );

  for (const name of [
    "cmaps/LICENSE",
    "standard_fonts/LICENSE_FOXIT",
    "standard_fonts/LICENSE_LIBERATION",
    "wasm/LICENSE_JBIG2",
    "wasm/LICENSE_PDFJS_JBIG2",
    "wasm/LICENSE_OPENJPEG",
    "wasm/LICENSE_PDFJS_OPENJPEG",
  ]) {
    const text = readFileSync(path.join(root, name), "utf8");
    appendFileSync(
      path.join(webRoot, "THIRD_PARTY_NOTICES.txt"),
      `\n\npdfjs-dist/${name}\n\n${text}\n`,
    );
  }
}
