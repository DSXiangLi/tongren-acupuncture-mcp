/**
 * paths.ts — cwd 无关的项目路径解析
 *
 * 服务器通过 stdio 被宿主启动时，process.cwd() 可能不是项目根目录，
 * 因此所有数据/知识库路径都从本文件所在位置（server/）向上推导项目根。
 */
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// server/paths.ts -> server/ -> 项目根
export const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const DATA_DIR = join(PROJECT_ROOT, "data");
export const MODELS_DIR = join(DATA_DIR, "models");
export const WIKI_DIR = join(PROJECT_ROOT, "wiki");
export const DB_PATH = join(DATA_DIR, "tcm.db");
/** 穴位身体区域归一化结果（由 scripts/normalize-region.ts 生成） */
export const REGIONS_PATH = join(DATA_DIR, "regions.json");
