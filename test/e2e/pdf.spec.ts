import { deflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

const pr = "11111111-1111-4111-8111-111111111111";
const base = `/api/pull-requests/${pr}/artifacts`;

// Small, deterministic pages that exercise PDF.js' CMap and image decoder paths.
// Latin-1 gives a one-to-one mapping of offsets to bytes in binary streams.
function stream(dict: string, data: string): string {
  return `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;
}

function singlePage(resources: string, draw: string, ...extras: string[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    `<< /Type /Page /MediaBox [0 0 200 100] /Parent 2 0 R /Resources << ${resources} >> /Contents 4 0 R >>`,
    stream("", draw),
    ...extras,
  ];
  let pdf = "%PDF-1.7\n";
  const table = ["0000000000 65535 f "];
  for (const [i, object] of objects.entries()) {
    table.push(`${String(pdf.length).padStart(10, "0")} 00000 n `);
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  const offset = pdf.length;
  pdf += `xref\n0 ${table.length}\n${table.join("\n")}\ntrailer\n<< /Size ${table.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

function scan(width: number, height: number, encoding: string, data: Buffer) {
  return singlePage(
    "/XObject << /Scan 5 0 R >>",
    "q 200 0 0 100 0 0 cm /Scan Do Q",
    stream(
      `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 1 ${encoding}`,
      data.toString("latin1"),
    ),
  );
}

async function openPdf(page: Page, pdf: Buffer, narrowPane = false) {
  const file = {
    id: `file-${"a".repeat(64)}`,
    name: "sample.pdf",
    type: "attachment",
    number: null,
    hash: "a".repeat(64),
    commitOid: null,
    creator: null,
    updatedAt: null,
  };
  const body = "https://github.com/user-attachments/files/1/sample.pdf";
  await page.route(`**${base}`, (route) =>
    route.fulfill({ json: { ok: true, artifacts: [file] } }),
  );
  await page.route(`**${base}/${file.id}`, (route) =>
    route.fulfill({ json: { ok: true, artifact: { ...file, body } } }),
  );
  await page.route(`**${base}/${file.id}/attachment`, (route) =>
    route.fulfill({ headers: { "x-rvw-preview-type": "application/pdf" }, body: pdf }),
  );
  await page.goto(`/?pullRequestId=${pr}`);
  if (narrowPane) {
    await page.addStyleTag({
      content: ".github-artifact-pdf-sheet { width: 320px; max-height: 520px; }",
    });
  }
  await page.getByRole("button", { name: "Artifacts 1", exact: true }).click();
  await page.getByRole("button", { name: file.name, exact: true }).click();
  return page.getByRole("img", { name: "PDF 1ページ目" });
}

test("restores the reading position in a tall single-page PDF in a narrow pane", async ({
  page,
}) => {
  await page.setContent("<p>Receipt</p>");
  const pdf = await page.pdf({ width: "200px", height: "600px" });
  const canvas = await openPdf(page, pdf, true);
  await expect(canvas).toBeVisible();
  const sheet = page.getByRole("region", { name: "PDFのページ" });
  const offset = () => sheet.evaluate((node) => node.scrollTop);
  await sheet.evaluate((node) => node.scrollTo(0, 320));
  await expect.poll(offset).toBe(320);
  await page.getByRole("tab", { name: "Pull Request.md" }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole("tab", { name: "sample.pdf" }).click();
  await expect(canvas).toBeVisible();
  await expect.poll(offset).toBe(320);
});

test("increases PDF raster resolution when zooming in from a narrow pane", async ({ page }) => {
  const canvas = await openPdf(page, japanesePdf(), true);
  const pixels = () => canvas.evaluate((node: HTMLCanvasElement) => node.width);
  await expect(canvas).toBeVisible();
  const original = await pixels();
  const enlarge = page.getByRole("button", { name: "拡大", exact: true });
  await enlarge.click();
  await enlarge.click();
  await expect.poll(pixels).toBeGreaterThan(original);
});

function japanesePdf({ invisible = false } = {}) {
  return singlePage(
    "/Font << /F 5 0 R >>",
    // 日本語 in UCS-2BE. Rendering mode 3 adds invisible OCR over a black rectangle.
    (invisible ? "0 0 200 100 re f " : "") +
      `BT ${invisible ? 3 : 0} Tr /F 40 Tf 40 35 Td <65E5672C8A9E> Tj ET`,
    "<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiMin-W3 /Encoding /UniJIS-UCS2-H /DescendantFonts [6 0 R] >>",
    "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiMin-W3 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 5 >> /DW 1000 >>",
  );
}

test("paints Japanese glyphs from the bundled UniJIS CMap", async ({ page }) => {
  const requests: string[] = [];
  page.on("response", (r) => {
    if (r.ok()) requests.push(new URL(r.url()).pathname);
  });
  const canvas = await openPdf(page, japanesePdf());
  await expect(canvas).toBeVisible();
  expect(requests).toContain("/pdfjs/cmaps/UniJIS-UCS2-H.bcmap");
  // Count ink in each glyph's own region so a blank page cannot pass.
  const ink = await canvas.evaluate((node: HTMLCanvasElement) => {
    const ctx = node.getContext("2d")!;
    const width = Math.floor(node.width / 5);
    return [1, 2, 3].map((i) => {
      const pixels = ctx.getImageData(i * width, 0, width, node.height).data;
      let dark = 0;
      for (let n = 0; n < pixels.length; n += 4)
        if (pixels[n]! < 128 && pixels[n + 3]! > 128) dark++;
      return dark;
    });
  });
  for (const count of ink) expect(count).toBeGreaterThan(100);
  expect(new Set(ink).size).toBeGreaterThan(1);
});

async function simulateMissingGlyphs(page: Page) {
  await page.addInitScript(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- call binds the original canvas context below.
    const measure = CanvasRenderingContext2D.prototype.measureText;
    CanvasRenderingContext2D.prototype.measureText = function (text) {
      return measure.call(this, /^[日本語]$/u.test(text) ? " " : text);
    };
  });
}

test("reports a missing system font when mapped Japanese characters have no ink", async ({
  page,
}) => {
  await simulateMissingGlyphs(page);
  const canvas = await openPdf(page, japanesePdf());
  await expect(page.getByRole("alert").filter({ hasText: "フォント" })).toBeVisible();
  await expect(canvas).toHaveCount(0);
});

test("keeps visible content when only the invisible OCR layer lacks fonts", async ({ page }) => {
  await simulateMissingGlyphs(page);
  const canvas = await openPdf(page, japanesePdf({ invisible: true }));
  await expect(canvas).toBeVisible();
  const pixel = await canvas.evaluate((node: HTMLCanvasElement) =>
    Array.from(node.getContext("2d")!.getImageData(5, 5, 1, 1).data),
  );
  expect(pixel).toEqual([0, 0, 0, 255]);
});

function ccittScan() {
  // Group 3, each row consists of 8 white (10011) and 8 black (000101) pixels.
  return scan(
    16,
    16,
    "/Filter /CCITTFaxDecode /DecodeParms << /Columns 16 /Rows 16 /K 0 /EndOfBlock false /EncodedByteAlign true >>",
    Buffer.alloc(32, Buffer.from([0x98, 0xa0])),
  );
}

test("renders actual CCITT scan pixels with the local image decoder", async ({ page }) => {
  const canvas = await openPdf(page, ccittScan());
  await expect(canvas).toBeVisible();
  const samples = await canvas.evaluate((node: HTMLCanvasElement) => {
    const ctx = node.getContext("2d")!;
    return [0.25, 0.75].map((x) =>
      Array.from(ctx.getImageData(node.width * x, node.height / 2, 1, 1).data),
    );
  });
  expect(samples).toEqual([
    [255, 255, 255, 255],
    [0, 0, 0, 255],
  ]);
});

test("shows a page error if the CCITT decoder is unavailable", async ({ page }) => {
  await page.route("**/pdfjs/wasm/jbig2_nowasm_fallback.js", (route) => route.abort());
  const canvas = await openPdf(page, ccittScan());
  await expect(page.getByRole("alert").filter({ hasText: "描画できませんでした" })).toBeVisible();
  await expect(canvas).toHaveCount(0);
});

test("flags an oversized 600dpi scan instead of showing an empty page", async ({ page }) => {
  const pdf = scan(
    4960,
    7016,
    "/Filter /FlateDecode",
    deflateSync(Buffer.alloc((4960 * 7016) / 8)),
  );
  expect(pdf.byteLength).toBeLessThan(10000);
  const canvas = await openPdf(page, pdf);
  await expect(page.getByRole("alert").filter({ hasText: "1,600万画素" })).toBeVisible();
  await expect(canvas).toHaveCount(0);
});
