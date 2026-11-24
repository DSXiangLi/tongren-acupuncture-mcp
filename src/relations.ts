/**
 * relations.ts — 知识关系图类型定义
 * 由 scripts/compile-relations.ts 编译，经 data://relations resource 加载。
 */

export interface ComboPoint {
  code: string;
  /** main=主穴 / repeat=复刺 / core=核心 / addition=配穴 / classical=古籍 */
  role: string;
}

export interface ComboRef {
  id: string;
  name: string;
  disease?: string;
  pattern?: string;
  sourceName?: string;
  points: ComboPoint[];
}

export interface PointRelations {
  meridian: string;
  pairedMeridian?: string;
  principles: string[];
  combinations: ComboRef[];
  indications: string[];
}

export interface RelationsData {
  symptoms: Record<string, { name: string; points: string[] }>;
  principles: Record<string, { name: string; points: string[]; category?: string }>;
  pointRelations: Record<string, PointRelations>;
}
