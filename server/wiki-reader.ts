/**
 * wiki-reader.ts — Wiki 文件读取 + grep 搜索
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { globSync } from "glob";

export class WikiReader {
  constructor(private wikiRoot: string) {}

  /** Read a wiki page by relative path */
  readPage(relativePath: string): string | null {
    const filePath = join(this.wikiRoot, relativePath);
    if (!existsSync(filePath)) return null;
    return readFileSync(filePath, "utf-8");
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
      const content = readFileSync(join(sourceDir, file), "utf-8");
      const regex = new RegExp(`<!-- anchor: ${anchor}.*?-->([\\s\\S]*?)(?=<!-- anchor:|$)`);
      const match = content.match(regex);
      if (match) return match[1].trim();
    }
    return null;
  }

  /** Search sources for a point code anchor */
  searchSourcesForCode(code: string): { source: string; excerpt: string; summary: string }[] {
    const results: { source: string; excerpt: string; summary: string }[] = [];
    const sourcesDir = join(this.wikiRoot, "sources");
    if (!existsSync(sourcesDir)) return results;

    const files = globSync("**/*.md", { cwd: sourcesDir });
    for (const file of files) {
      const content = readFileSync(join(sourcesDir, file), "utf-8");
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

  /** Get all point files */
  listPointFiles(): string[] {
    return globSync("points/*.md", { cwd: this.wikiRoot });
  }

  /** Get wiki root path */
  get root(): string {
    return this.wikiRoot;
  }
}
