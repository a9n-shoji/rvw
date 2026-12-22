import { fromHtml } from "hast-util-from-html";
import { defaultSchema, sanitize, type Schema } from "hast-util-sanitize";
import { toHtml } from "hast-util-to-html";

// Only static document markup is useful in the scriptless sandbox. Preserve the report's own
// CSS, including selectors and inline SVG diagrams, but never offer navigation or forms.
const staticReport: Schema = {
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    ..."html head body style main article aside nav header footer figure figcaption".split(" "),
    ..."mark time col colgroup svg g text tspan path rect circle ellipse line polyline".split(" "),
    ..."polygon defs clipPath mask marker linearGradient radialGradient stop symbol use".split(" "),
  ],
  attributes: {
    "*": [
      ..."id className style lang dir title role ariaLabel hidden open width height".split(" "),
      ..."colSpan rowSpan start align viewBox preserveAspectRatio transform d".split(" "),
      ..."x y x1 y1 x2 y2 dx dy r rx ry cx cy points fill fillRule fillOpacity".split(" "),
      ..."stroke strokeWidth strokeOpacity strokeLinecap strokeLinejoin strokeDasharray".split(" "),
      ..."opacity clipPath mask markerStart markerEnd markerMid markerWidth markerHeight".split(
        " ",
      ),
      ..."refX refY orient offset stopColor stopOpacity fontFamily fontSize fontWeight".split(" "),
      "textAnchor",
      "dominantBaseline",
    ],
    img: ["alt", ["src", /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z\d+/=\s]+$/iu]],
    use: [["href", /^#[a-z_][\w:.-]*$/iu]],
    input: ["checked"],
  },
  clobber: [],
  protocols: { src: ["data"] },
  strip: ["script", "iframe", "object", "template", "noscript", "title", "foreignObject"],
};

const policy =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

export function githubArtifactHtml(source: string): string {
  // Parse without DOMParser: untrusted image and iframe URLs must never trigger browser requests.
  const root = sanitize(fromHtml(source), staticReport);
  if (root.type !== "root") throw new Error("HTML文書を読み取れませんでした。");
  const html = root.children.find((node) => node.type === "element" && node.tagName === "html");
  const head =
    html?.type === "element" &&
    html.children.find((node) => node.type === "element" && node.tagName === "head");
  if (!head || head.type !== "element") throw new Error("HTMLのheadを読み取れませんでした。");
  head.children.unshift({
    type: "element",
    tagName: "meta",
    properties: { httpEquiv: ["Content-Security-Policy"], content: policy },
    children: [],
  });
  head.children.push({
    type: "element",
    tagName: "style",
    properties: {},
    children: [
      {
        type: "text",
        value: `
      ::highlight(rvw-artifact-left), ::highlight(rvw-artifact-right) { background-color: rgb(245 172 45 / 40%); }
      ::highlight(rvw-pane-find-left-match), ::highlight(rvw-pane-find-right-match) { background-color: rgb(234 179 8 / 42%); }
      ::highlight(rvw-pane-find-left-current), ::highlight(rvw-pane-find-right-current) { background-color: rgb(245 139 10 / 82%); color: #17120a; }
    `,
      },
    ],
  });
  // The serializer writes style text verbatim. In SVG this may contain decoded closing tags.
  const pending = [...root.children];
  for (const node of pending) {
    if (node.type !== "element") continue;
    if (node.tagName === "style") {
      const css = node.children.map((child) => (child.type === "text" ? child.value : "")).join("");
      node.children = /<\/style/iu.test(css) ? [] : [{ type: "text", value: css }];
    } else {
      for (const child of node.children) pending.push(child);
    }
  }
  return "<!doctype html>" + toHtml(root);
}
