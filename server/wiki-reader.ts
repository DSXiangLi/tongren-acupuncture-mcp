/**
 * wiki-reader.ts — Wiki 文件读取 + grep 搜索
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { globSync } from "glob";

/** 古籍目录：classic_id → 名称 + 相对 wiki/sources/ 的文件列表 */
export const CLASSIC_CATALOG: Record<string, { name: string; files: string[] }> = {
  zhenjiu_dajeng: { name: "针灸大成", files: ["zhenjiu_dajeng/vol6.md"] },
  lingshu: { name: "灵枢经", files: ["lingshu/jingmai.md", "lingshu/luo-vessels.md"] },
  qijing_bamai: { name: "奇经八脉考", files: ["qijing-bamai.md"] },
  classics_songs: { name: "经典歌诀", files: ["classics_songs.md"] },
};

/** 列出可用古籍 */
export function listClassics(): { id: string; name: string; files: string[] }[] {
  return Object.entries(CLASSIC_CATALOG).map(([id, c]) => ({ id, name: c.name, files: c.files }));
}

export class WikiReader {
  constructor(private wikiRoot: string) {}

  /** Read a wiki page by relative path */
  readPage(relativePath: string): string | null {
    const filePath = join(this.wikiRoot, relativePath);
    if (!existsSync(filePath)) return null;
    return readFileSync(filePath, "utf-8").replace(/\r\n/g, "\n");
  }

  /** Read a point page by code (e.g., "LI4") */
  readPointPage(code: string): string | null {
    const pattern = `${code}-*.md`;
    const files = globSync(`points/${pattern}`, { cwd: this.wikiRoot });
    if (files.length === 0) return null;
    return this.readPage(files[0]);
  }

  /** Read a meridian page by id (e.g., "LU") */
  readMeridianPage(id: string): string | null {
    const pattern = `meridians/${id}-*.md`;
    const files = globSync(pattern, { cwd: this.wikiRoot });
    if (files.length === 0) return null;
    return this.readPage(files[0]);
  }

  /** Grep search — returns matching file paths */
  grep(query: string, scope?: string): string[] {
    const searchDir = scope ? join(this.wikiRoot, scope) : this.wikiRoot;
    if (!existsSync(searchDir)) return [];

    const results: string[] = [];
    const files = globSync("**/*.md", { cwd: searchDir });
    for (const file of files) {
      const content = readFileSync(join(searchDir, file), "utf-8");
      if (content.includes(query)) {
        const rel = scope ? `${scope}/${file}` : file;
        results.push(rel);
      }
    }
    return results;
  }

  /** Read INDEX.md */
  readIndex(): string | null {
    return this.readPage("INDEX.md");
  }

  /** Extract wikilinks from markdown */
  extractWikilinks(markdown: string): string[] {
    const regex = /\[\[([^\]]+)\]\]/g;
    const links: string[] = [];
    let match;
    while ((match = regex.exec(markdown)) !== null) {
      links.push(match[1].split("|")[0].split("#")[0]);
    }
    return links;
  }

  /** Read source anchor section */
  readSourceAnchor(classicId: string, anchor: string): string | null {
    const sourceDir = join(this.wikiRoot, "sources", classicId);
    if (!existsSync(sourceDir)) return null;

    const files = globSync("**/*.md", { cwd: sourceDir });
    for (const file of files) {
      const content = readFileSync(join(sourceDir, file), "utf-8").replace(/\r\n/g, "\n");
      const regex = new RegExp(`<!-- anchor: ${anchor}.*?-->([\\s\\S]*?)(?=<!-- anchor:|$)`);
      const match = content.match(regex);
      if (match) return match[1].trim();
    }
    return null;
  }

  /** Search sources for a point code anchor, optionally scoped to one classic */
  searchSourcesForCode(code: string, classicId?: string): { source: string; excerpt: string; summary: string }[] {
    const results: { source: string; excerpt: string; summary: string }[] = [];
    const sourcesDir = join(this.wikiRoot, "sources");
    if (!existsSync(sourcesDir)) return results;

    const files = classicId
      ? (CLASSIC_CATALOG[classicId]?.files ?? [])
      : globSync("**/*.md", { cwd: sourcesDir });
    for (const file of files) {
      const content = readFileSync(join(sourcesDir, file), "utf-8").replace(/\r\n/g, "\n");
      const regex = new RegExp(
        `<!-- anchor: ${code}[^>]*-->\\n###\\s*\\S+（([^）]+)）\\n\\n>\\s*([^\\n]+)\\n\\n白话摘要：([^\\n]+)`
      );
      const match = content.match(regex);
      if (match) {
        results.push({
          source: file,
          excerpt: match[2],
          summary: match[3],
        });
      }
    }
    return results;
  }

  /** Read a whole classic (multi-file joined) */
  readClassic(classicId: string): { name: string; files: string[]; content: string } | null {
    const entry = CLASSIC_CATALOG[classicId];
    if (!entry) return null;
    const parts: string[] = [];
    for (const f of entry.files) {
      const p = this.readPage(join("sources", f));
      if (p) parts.push(p);
    }
    if (parts.length === 0) return null;
    return { name: entry.name, files: entry.files, content: parts.join("\n\n---\n\n") };
  }

  /** Get all point files */
  listPointFiles(): string[] {
    return globSync("points/*.md", { cwd: this.wikiRoot });
  }

  /** Get wiki root path */
  get root(): string {
    return this.wikiRoot;
  }
}
