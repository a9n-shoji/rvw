import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { GitHubArtifactPreview } from "../../src/web/components/GitHubArtifactPreview.js";
import { githubArtifactHtml } from "../../src/web/github-artifact-html.js";

const upload = "https://github.com/user-attachments/assets/12345678-1234-1234-1234-123456789abc";
const file = "https://github.com/user-attachments/files/12/report.pdf";

function preview(type: string, body: string) {
  const artifact = {
    id: "pr-3",
    number: 3,
    name: "demo",
    type,
    body,
    hash: "v1",
    commitOid: null,
    creator: null,
    updatedAt: null,
  };
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <GitHubArtifactPreview artifact={artifact} pullRequestId="example" />
    </QueryClientProvider>,
  );
}

describe("GitHub artifact preview", () => {
  test("preserves report styling, SVG diagrams and safe image data inside a scriptless sandbox", () => {
    const html = githubArtifactHtml(
      "<!doctype html><html><head><style>.chart{color:navy}</style></head>" +
        '<body><svg class="chart" viewBox="0 0 1 1"><circle cx="0" cy="1" r="1"/></svg>' +
        '<img src="data:image/png;base64,ABCD" alt="after"></body></html>',
    );
    expect(html.indexOf('http-equiv="Content-Security-Policy"')).toBeGreaterThan(0);
    expect(html.indexOf('http-equiv="Content-Security-Policy"')).toBeLessThan(
      html.indexOf("<style>"),
    );
    expect(html).toContain("default-src &#x27;none&#x27;");
    expect(html).toContain(".chart{color:navy}");
    expect(html).toContain('<svg class="chart" viewBox="0 0 1 1">');
    expect(html).toContain("<circle");
    expect(html).toContain('src="data:image/png;base64,ABCD"');
    const frame = preview("embedded_html", "<h1>Test</h1><script>alert(1)</script>");
    expect(frame).toContain('sandbox=""');
    expect(frame).toContain('referrerPolicy="no-referrer"');
    expect(frame).not.toContain("<script>");
  });

  test("drops active content, navigation, external images, and encoded SVG style breakouts", () => {
    const html = githubArtifactHtml(
      '<base href="https://external.invalid"><meta http-equiv="refresh" content="0;url=/api">' +
        '<body onload="run()"><script>run()</script><iframe srcdoc="oops"></iframe>' +
        '<a href="/api">link text</a><form action="/api"><input></form>' +
        '<img src="https://external.invalid/image" srcset="/api" onerror="run()">' +
        '<svg><use href="https://external.invalid"/><style>&lt;/style&gt;&lt;a href="/api"&gt;</style></svg>',
    );
    expect(html).toContain("link text");
    expect(html).not.toMatch(
      /<base|run\(\)|href=|onload=|refresh|src=|srcset=|external.invalid|iframe|<form|\/api/iu,
    );
  });

  test("routes image, file and player URL through bounded local attachment loading", () => {
    const html = preview(
      "generic",
      `![before](${upload})\n\n[report](${file})\n\n${upload}\n\n![after](${upload})`,
    );
    expect(html).toContain("beforeを読み込んでいます");
    expect(html).toContain("reportを読み込んでいます");
    expect(html).toContain("添付ファイルを読み込んでいます");
    expect(html).toContain("afterを表示");
    expect(html).not.toContain("https://github.com");
  });

  test("renders GFM and strips untrusted requests, including picture srcset", () => {
    const html = preview(
      "generic",
      "# Report\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n" +
        '<script>run()</script><picture><source srcset="https://evil.invalid">' +
        '<img src="https://evil.invalid" alt="external"></picture>\n\n' +
        '<video src="https://evil.invalid"></video>\n\n[bad](javascript:alert)\n\n' +
        "[docs](https://example.com/docs)",
    );
    expect(html).toContain("<h1>Report</h1>");
    expect(html).toContain("<th>a</th>");
    expect(html).toContain("external");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toMatch(/evil.invalid|javascript:|run\(\)|<script|<source/iu);
  });

  test("only accepts validated file URLs and escapes unknown artifact formats", () => {
    expect(preview("attachment", file)).toContain("demoを読み込んでいます");
    expect(preview("attachment", "https://outside.invalid")).toContain("URLが不正");
    expect(preview("future", "<b>data</b>")).toContain("&lt;b&gt;data&lt;/b&gt;");
  });
});
