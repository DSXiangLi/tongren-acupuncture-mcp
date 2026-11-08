/**
 * anatomy.ts — 解剖系统定义 + Atlas 类型
 * Ported from tcm-3d/app/anatomy.ts (MIT License)
 */

export type SystemId =
  | "skeletal" | "muscular" | "arterial" | "venous" | "nervous"
  | "digestive" | "respiratory" | "urinary" | "lymphatic" | "endocrine"
  | "reproductive" | "integumentary" | "connective" | "sensory" | "cardiac";

export interface SystemDef {
  id: SystemId;
  name: string;
  nameZh: string;
  color: string;
  description: string;
}

export const SYSTEMS: SystemDef[] = [
  { id: "skeletal", name: "Skeleton", nameZh: "骨骼", color: "#e2d9ba", description: "Bones form the supporting framework of the body." },
  { id: "muscular", name: "Muscles", nameZh: "肌肉", color: "#a85b50", description: "Skeletal muscles generate movement." },
  { id: "cardiac", name: "Heart", nameZh: "心脏", color: "#b96760", description: "The heart is a muscular pump." },
  { id: "sensory", name: "Sensory organs", nameZh: "感觉器官", color: "#b0c8ce", description: "Structures for sight, hearing, and balance." },
  { id: "arterial", name: "Arteries", nameZh: "动脉", color: "#c05245", description: "Arteries carry blood away from the heart." },
  { id: "venous", name: "Veins", nameZh: "静脉", color: "#527c9f", description: "Veins return blood toward the heart." },
  { id: "nervous", name: "Nervous system", nameZh: "神经系统", color: "#d8b565", description: "Brain, spinal cord, and peripheral nerves." },
  { id: "respiratory", name: "Respiratory", nameZh: "呼吸系统", color: "#b98991", description: "Airways and lungs." },
  { id: "digestive", name: "Digestive", nameZh: "消化系统", color: "#b8916b", description: "Digestive tract and accessory organs." },
  { id: "urinary", name: "Urinary", nameZh: "泌尿系统", color: "#b47961", description: "Kidneys, ureters, bladder." },
  { id: "lymphatic", name: "Lymphatic", nameZh: "淋巴系统", color: "#879f7c", description: "Lymphatic vessels and nodes." },
  { id: "endocrine", name: "Endocrine", nameZh: "内分泌", color: "#c5a09a", description: "Hormone-producing organs." },
  { id: "reproductive", name: "Reproductive", nameZh: "生殖系统", color: "#bda098", description: "Reproductive structures." },
  { id: "integumentary", name: "Body surface", nameZh: "体表", color: "#cda78e", description: "Protective barrier and sensation." },
  { id: "connective", name: "Connective tissue", nameZh: "结缔组织", color: "#aec3bb", description: "Cartilage, ligaments." },
];

export const DEFAULT_VISIBLE: SystemId[] = ["skeletal", "muscular", "integumentary"];

export interface AnatomyPart {
  id: string;
  name: string;
  conceptId: string;
  system: SystemId;
  chunk: number;
  positions: number;
  normals: number;
  indices: number;
  vertexCount: number;
  indexCount: number;
  bounds: [number[], number[]];
}

export interface Atlas {
  version: string;
  parts: AnatomyPart[];
  chunks: { url: string; bytes: number; gzip?: string }[];
  triangles: number;
}
