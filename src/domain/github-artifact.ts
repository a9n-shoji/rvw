import { fromHtml } from "hast-util-from-html";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { GitHubArtifact, GitHubArtifactDetail, GitHubArtifactSummary } from "./models.js";
import { hashDocument } from "./pr-markdown.js";
import { canonicalArtifactAttachmentUrl, detectImageContentType } from "../shared/image-assets.js";
import { MAX_GITHUB_ATTACHMENT_BYTES } from "../shared/constants.js";
import { RvwError } from "../shared/errors.js";

export function githubArtifactDetail(artifact: GitHubArtifact): GitHubArtifactDetail {
  return {
    ...artifact,
    id: `pr-${artifact.number}`,
    hash: hashDocument(JSON.stringify([artifact.type, artifact.commitOid, artifact.body])),
  };
}

export function artifactSummary(item: GitHubArtifactDetail): GitHubArtifactSummary {
  const { id, number, name, type, hash, commitOid, creator, updatedAt } = item;
  return { id, number, name, type, hash, commitOid, creator, updatedAt };
}

// PR body uploads are virtual documents derived from the last synchronized Markdown.
// Skip examples inside code spans/blocks, and deduplicate links to the same upload.
export function pullRequestAttachments(body: string): GitHubArtifactDetail[] {
  if (!body.includes("https://github.com/user-attachments/")) return [];
  const attachments = new Map<string, GitHubArtifactDetail>();
  const add = (value: string, label?: string | null) => {
    const url = canonicalArtifactAttachmentUrl(value);
    if (!url || attachments.has(url)) return;
    const hash = hashDocument(url);
    const name = url.includes("/files/")
      ? decodeURIComponent(url.slice(url.lastIndexOf("/") + 1))
      : label?.trim() || `添付ファイル ${attachments.size + 1}`;
    attachments.set(url, {
      id: `file-${hash}`,
      name: name.slice(0, 255),
      type: "attachment",
      body: url,
      hash,
      number: null,
      commitOid: null,
      creator: null,
      updatedAt: null,
    });
  };
  const nodes: Array<ReturnType<typeof fromMarkdown>["children"][number]> = [
    ...fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }).children,
  ].reverse();
  while (nodes.length) {
    const node = nodes.pop()!;
    if (node.type === "image") add(node.url, node.alt);
    else if (node.type === "link" || node.type === "definition") {
      const first = node.type === "link" ? node.children[0] : null;
      add(node.url, first?.type === "text" && first.value !== node.url ? first.value : null);
    } else if (
      node.type === "html" &&
      node.value.includes("https://github.com/user-attachments/")
    ) {
      const elements = fromHtml(node.value, { fragment: true }).children;
      for (const element of elements) {
        if (element.type !== "element") continue;
        if (["a", "img", "video", "audio"].includes(element.tagName)) {
          const { href, src, alt } = element.properties;
          const url = element.tagName === "a" ? href : src;
          if (typeof url === "string") add(url, typeof alt === "string" ? alt : undefined);
        }
        for (const child of element.children) elements.push(child);
      }
    }
    if ("children" in node) {
      for (let index = node.children.length - 1; index >= 0; index -= 1)
        nodes.push(node.children[index]!);
    }
  }
  return [...attachments.values()];
}

export function artifactAttachmentType(content: Buffer, url: string): string {
  const signature = content.subarray(0, 16).toString("latin1");
  if (signature.slice(4, 8) === "ftyp") {
    if (signature.startsWith("qt  ", 8)) return "video/quicktime";
    if (/^(?:mp4[12]|iso[m2-9]|avc1|M4V |dash)/u.test(signature.slice(8))) return "video/mp4";
  }
  if (signature.startsWith("\x1a\x45\xdf\xa3") && content.subarray(0, 256).includes("webm"))
    return "video/webm";
  if (content.byteLength > MAX_GITHUB_ATTACHMENT_BYTES) {
    throw new RvwError("FILE_TOO_LARGE", "動画以外の添付ファイルは10 MiBまで表示できます。", {
      status: 413,
    });
  }
  if (signature.startsWith("%PDF-")) return "application/pdf";
  if (signature.startsWith("ftypM4A ", 4)) return "audio/mp4";
  if (signature.startsWith("OggS")) return "audio/ogg";
  if (signature.startsWith("ID3") || (content[0] === 255 && ((content[1] ?? 0) & 0xfe) === 0xfa))
    return "audio/mpeg";
  if (signature.startsWith("RIFF") && signature.startsWith("WAVE", 8)) return "audio/wav";
  const image = detectImageContentType(content);
  if (image) return image;
  if (!content.includes(0)) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(content);
      if (/\.html?$/iu.test(url) || /^\s*<(?:!doctype html|html)\b/iu.test(text))
        return "text/html";
      return /\.(md|markdown)$/iu.test(url) ? "text/markdown" : "text/plain";
    } catch {
      // Invalid UTF-8 is not a text preview.
    }
  }
  throw new RvwError("BINARY_DOCUMENT", "この添付ファイルの形式はプレビューに対応していません。", {
    status: 415,
  });
}
