/**
 * markdown-renderer.ts — Markdown → HTML + 穴位名链接化 + 高亮 + 锚点
 */
import { marked } from "marked";

// Point name → code map (loaded dynamically)
let pointNameMap = new Map<string, string>();
let meridianNameMap = new Map<string, string>();

export function setPointNames(entries: [string, string][]) {
  pointNameMap = new Map(entries);
}

export function setMeridianNames(entries: [string, string][]) {
  meridianNameMap = new Map(entries);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Convert anchor comments to HTML divs with ids */
function renderAnchors(html: string): string {
  return html.replace(/<!--\s*anchor:\s*([^>]+?)\s*(?:\|\s*[^>]*?)?\s*-->/g,
    '<div id="anchor-$1"></div>');
}

/** Linkify point names in HTML */
function linkifyPointNames(html: string): string {
  const sorted = [...pointNameMap.entries()].sort((a, b) => b[1].length - a[1].length);
  let result = html;
  for (const [code, name] of sorted) {
    if (name.length < 2) continue;
    const regex = new RegExp(`(?<!<[^>]*)(${escapeRegex(name)})(?![^<]*>)`, "g");
    result = result.replace(regex, `<a class="point-link" data-code="${code}">${name}</a>`);
  }
  return result;
}

/** Linkify meridian names */
function linkifyMeridianNames(html: string): string {
  const sorted = [...meridianNameMap.entries()].sort((a, b) => b[1].length - a[1].length);
  let result = html;
  for (const [id, name] of sorted) {
    if (name.length < 3) continue;
    const regex = new RegExp(`(?<!<[^>]*)(${escapeRegex(name)})(?![^<]*>)`, "g");
    result = result.replace(regex, `<a class="meridian-link" data-id="${id}">${name}</a>`);
  }
  return result;
}

/** Highlight search terms */
function highlightTerms(html: string, terms: string[]): string {
  let result = html;
  for (const term of terms) {
    if (!term || term.length < 2) continue;
    const regex = new RegExp(`(?<!<[^>]*)(${escapeRegex(term)})(?![^<]*>)`, "g");
    result = result.replace(regex, '<mark class="highlight">$1</mark>');
  }
  return result;
}

/** Full render pipeline */
export function renderMarkdown(
  markdown: string,
  highlight: string[] = []
): string {
  let html = marked.parse(markdown, { async: false }) as string;
  html = renderAnchors(html);
  html = linkifyPointNames(html);
  html = linkifyMeridianNames(html);
  html = highlightTerms(html, highlight);
  return html;
}

/** Scroll to anchor in container */
export function scrollToAnchor(container: HTMLElement, anchor: string): void {
  const el = container.querySelector(`#anchor-${anchor.replace(/[^a-zA-Z0-9-]/g, "")}`);
  if (el) {
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}
