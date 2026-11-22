/**
 * relations.ts — 知识关系图类型定义
 * 由 scripts/compile-relations.ts 编译，经 data://relations resource 加载。
 */

export interface PointRelations {
  meridian: string;
  pairedMeridian?: string;
  principles: string[];
  combinations: { name: string; points: string[] }[];
  indications: string[];
}

export interface RelationsData {
  symptoms: Record<string, { name: string; points: string[] }>;
  principles: Record<string, { name: string; points: string[]; category?: string }>;
  pointRelations: Record<string, PointRelations>;
}
