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

/** 古籍病名索引（来自 DB combinations，nameSimp 已转简体供 UI 展示与搜索） */
export interface DiseaseRef {
  id: string;
  name: string;
  nameSimp: string;
  pattern?: string;
  sourceName?: string;
  points: ComboPoint[];
}

export interface RelationsData {
  symptoms: Record<string, { name: string; points: string[] }>;
  principles: Record<string, { name: string; points: string[]; category?: string }>;
  pointRelations: Record<string, PointRelations>;
  /** 143 个古籍病名（不含手写的 7 个常见症状） */
  diseases?: DiseaseRef[];
}
