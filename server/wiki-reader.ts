/**
 * wiki-reader.ts — Wiki 文件读取 + grep 搜索
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { globSync } from "glob";

/**
 * 注意：这里**不再有**古书目`CLASSIC_CATALOG`。
 *
 * 原文只有一个来源：`data/books/`（6 部 52 卷，逐字切分），由 `data://books` /
 * `data://book/{bookId}/{vol}` 下发。原来的 `wiki/sources/*` 是为穴位卡做的**摘录页**
 * （含第三方白话与校勘），已移到 `ref/legacy-excerpts/`，产品与 AI 都不再读取。
 *
 * 规范见 `docs/design/22-数据分层与清理规范.md` §2（L1 原文层）。
 */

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




  /** Get all point files */
  listPointFiles(): string[] {
    return globSync("points/*.md", { cwd: this.wikiRoot });
  }

  /** Get wiki root path */
  get root(): string {
    return this.wikiRoot;
  }
}
