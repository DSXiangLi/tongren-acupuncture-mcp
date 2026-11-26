/**
 * point-match.ts — 古籍文本里的穴名 → 国标穴位编码（B2 共用）
 *
 * 古籍写法与国标穴名有三类差异，必须按固定、可复核的规则处理，不能"猜"：
 *   1. 繁简/异体：百會 → 百会（走 scripts/lib/chinese.ts）
 *   2. 别名/古名：三陽五會 → 百会（走 points.aliases，来自甲乙经「一名X」）
 *   3. 省称：三裡 → 足三里（只在「唯一后缀匹配」时成立，否则报歧义）
 *
 * 返回 how 便于验收统计：exact / alias / suffix / ambiguous / none
 */
import type { Database as SqlJsDatabase } from "sql.js";
import { pointNameKey } from "./chinese.ts";

export interface PointIndex {
  byKey: Map<string, string>;        // 归一穴名 → code
  aliases: Map<string, string>;      // 归一别名 → code
  names: Array<{ code: string; key: string }>;
}

export function buildPointIndex(db: SqlJsDatabase): PointIndex {
  const rows = db.exec("SELECT code, name, aliases FROM points")[0]?.values ?? [];
  const byKey = new Map<string, string>();
  const aliases = new Map<string, string>();
  const names: Array<{ code: string; key: string }> = [];
  for (const [code, name, al] of rows as [string, string, string | null][]) {
    const key = pointNameKey(name);
    byKey.set(key, code);
    names.push({ code, key });
    if (al) {
      try {
        for (const a of JSON.parse(al) as string[]) {
          const ak = pointNameKey(a);
          if (ak && !aliases.has(ak)) aliases.set(ak, code);
        }
      } catch { /* 非法 JSON 跳过，验收脚本会单独报 */ }
    }
  }
  return { byKey, aliases, names };
}

export type Resolved =
  | { code: string; how: "exact" | "alias" | "suffix" | "prefix" }
  | { code: null; how: "ambiguous"; candidates: string[] }
  | { code: null; how: "none" };

export function resolvePoint(host: string, idx: PointIndex): Resolved {
  const key = pointNameKey(host);
  if (!key) return { code: null, how: "none" };
  const exact = idx.byKey.get(key);
  if (exact) return { code: exact, how: "exact" };
  const alias = idx.aliases.get(key);
  if (alias) return { code: alias, how: "alias" };
  // 省称：只在「唯一」时成立（三裡 → 足三里；臨泣 会同时命中头/足临泣 → 歧义）
  // 后缀（穴名结尾）与前缀（穴名开头，如「金津」→ 金津玉液）对称处理
  if (key.length >= 2) {
    const suffix = idx.names.filter((n) => n.key.length > key.length && n.key.endsWith(key));
    const uniqS = [...new Set(suffix.map((c) => c.code))];
    if (uniqS.length === 1) return { code: uniqS[0], how: "suffix" };
    const prefix = idx.names.filter((n) => n.key.length > key.length && n.key.startsWith(key));
    const uniqP = [...new Set(prefix.map((c) => c.code))];
    if (uniqP.length === 1) return { code: uniqP[0], how: "prefix" };
    const both = [...new Set([...uniqS, ...uniqP])];
    if (both.length > 1) return { code: null, how: "ambiguous", candidates: both };
  }
  return { code: null, how: "none" };
}

/** 古籍行首穴名清洗：去「一穴/二穴/穴」后缀与空白 */
export function cleanHost(raw: string): string {
  return raw.replace(/[\s\u3000]/g, "").replace(/[一二三四五六七八九十]?穴$/, "");
}
