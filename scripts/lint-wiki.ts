/**
 * lint-wiki.ts — 检查 wiki 死链、页面完整性、INDEX 同步
 * Usage: npx tsx scripts/lint-wiki.ts
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, basename } from "node:path";

const WIKI = join(process.cwd(), "wiki");

interface LintResult {
  name: string;
  passed: boolean;
  details: string[];
}

function checkDeadLinks(): LintResult {
  const details: string[] = [];
  const allFiles: string[] = [];

  function walk(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        walk(join(dir, entry.name));
      } else if (entry.name.endsWith(".md")) {
        allFiles.push(join(dir, entry.name));
      }
    }
  }
  walk(WIKI);

  // Collect all existing file paths relative to wiki/
  const existingPaths = new Set<string>();
  for (const f of allFiles) {
    const rel = f.substring(WIKI.length + 1).replace(/\.md$/, "");
    existingPaths.add(rel);
  }

  // Check wikilinks: [[path/to/file|display]] or [[path/to/file]]
  const linkRegex = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
  let deadLinks = 0;

  for (const file of allFiles) {
    if (file.endsWith("INDEX.md") || file.endsWith("AGENTS.md")) continue;
    const content = readFileSync(file, "utf-8");
    let match;
    while ((match = linkRegex.exec(content)) !== null) {
      const linkPath = match[1].trim();
      if (linkPath.startsWith("sources/")) {
        // Check if source file exists (may have #anchor)
        const sourceFile = join(WIKI, linkPath.split("#")[0] + ".md");
        if (!existsSync(sourceFile)) {
          details.push(`Dead link in ${file}: [[${match[0].slice(2, -2)}]]`);
          deadLinks++;
        }
      } else if (linkPath.startsWith("points/") || linkPath.startsWith("meridians/") || linkPath.startsWith("categories/") || linkPath.startsWith("principles/") || linkPath.startsWith("symptoms/") || linkPath.startsWith("classics/")) {
        const targetFile = join(WIKI, linkPath + ".md");
        if (!existsSync(targetFile)) {
          details.push(`Dead link in ${file}: [[${match[0].slice(2, -2)}]]`);
          deadLinks++;
        }
      }
    }
  }

  return {
    name: "dead-links",
    passed: deadLinks === 0,
    details: details.slice(0, 20),
  };
}

function checkPointCompleteness(): LintResult {
  const details: string[] = [];
  const pointsDir = join(WIKI, "points");
  if (!existsSync(pointsDir)) return { name: "point-completeness", passed: false, details: ["points/ directory not found"] };

  const files = readdirSync(pointsDir).filter((f) => f.endsWith(".md"));
  let incomplete = 0;

  for (const file of files) {
    const content = readFileSync(join(pointsDir, file), "utf-8");
    const hasBasic = content.includes("## 基本信息");
    const hasLocation = content.includes("## 3D 位置") || content.includes("## 定位");
    const hasTreatment = content.includes("## 主治");

    if (!hasBasic || !hasLocation || !hasTreatment) {
      incomplete++;
      if (incomplete <= 5) details.push(`${file}: missing sections`);
    }
  }

  return {
    name: "point-completeness",
    passed: incomplete === 0,
    details: [`${files.length - incomplete}/${files.length} complete`, ...details],
  };
}

function checkIndexSync(): LintResult {
  const details: string[] = [];
  const indexPath = join(WIKI, "INDEX.md");
  if (!existsSync(indexPath)) return { name: "index-sync", passed: false, details: ["INDEX.md not found"] };

  const indexContent = readFileSync(indexPath, "utf-8");
  const pointsDir = join(WIKI, "points");
  const pointFiles = readdirSync(pointsDir).filter((f) => f.endsWith(".md"));
  const indexPointLinks = (indexContent.match(/\[\[points\//g) || []).length;

  if (indexPointLinks !== pointFiles.length) {
    details.push(`INDEX.md references ${indexPointLinks} points, but ${pointFiles.length} files exist`);
  }

  return {
    name: "index-sync",
    passed: details.length === 0,
    details,
  };
}

function checkSourceAnchors(): LintResult {
  const details: string[] = [];
  const sourcesDir = join(WIKI, "sources");
  if (!existsSync(sourcesDir)) return { name: "source-anchors", passed: false, details: ["sources/ directory not found"] };

  function walk(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        walk(join(dir, entry.name));
      } else if (entry.name.endsWith(".md")) {
        const content = readFileSync(join(dir, entry.name), "utf-8");
        if (!content.includes("<!-- anchor:")) {
          details.push(`${entry.name}: no anchor markers`);
        }
        if (!content.includes("<!-- 不可变")) {
          details.push(`${entry.name}: missing immutability marker`);
        }
      }
    }
  }
  walk(sourcesDir);

  return {
    name: "source-anchors",
    passed: details.length === 0,
    details,
  };
}

// Run all checks
const checks = [checkDeadLinks(), checkPointCompleteness(), checkIndexSync(), checkSourceAnchors()];

console.log("=== Wiki Lint Report ===\n");
let allPassed = true;
for (const check of checks) {
  const status = check.passed ? "✅ PASS" : "❌ FAIL";
  console.log(`${status} — ${check.name}`);
  for (const detail of check.details) {
    console.log(`  ${detail}`);
  }
  if (!check.passed) allPassed = false;
}

console.log(`\n${allPassed ? "✅ All checks passed" : "❌ Some checks failed"}`);
if (!allPassed) process.exit(1);
