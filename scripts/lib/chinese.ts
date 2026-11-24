/**
 * chinese.ts — 项目唯一的繁简/文本归一入口
 *
 * 为什么集中：古籍语料是繁體（笈成 CC0），库内穴名是简体（GB/T 12346）。
 * 如果每个抽取脚本各写一套替换表，就会出现「同一部书在两处被转成两个名字」，
 * 最终表现为穴位对不上、同一穴出现两条记录 —— 这正是要避免的割裂数据源。
 *
 * 约定：
 *   1. 任何脚本需要繁体→简体，一律 `import { toSimp } from "./lib/chinese.ts"`；
 *   2. 穴名比对一律用 `pointNameKey()`（简繁 + 全半角 + 标点 + 「者/穴」后缀都归一）；
 *   3. 穴名「别名/古名」（如 呂細=太溪、腹屈=腹结）不是繁简问题，属数据，
 *      唯一存放处是 `data/tcm.db` 的 `points.aliases`（由抽取脚本写入），不要再建第二份 JSON。
 *
 * 选型：opencc-js 1.4.2（Apache-2.0，本地离线，无网络请求）。
 */
import * as OpenCC from "opencc-js";

/** 繁体 → 简体（台湾/香港异体一并归一，例如 裡→里、臺→台） */
const converter = OpenCC.Converter({ from: "tw", to: "cn" });

export function toSimp(text: string): string {
  if (!text) return "";
  return converter(text);
}

/**
 * 穴名归一键：用于古籍文本与库内穴名的比对。
 * - NFKC：全角→半角、兼容字符
 * - 去空白/标点/括号
 * - 去末尾「者」（古籍常见「然谷者」「復溜者」）
 * - 去末尾「穴」（「合谷穴」）
 * - 繁体→简体
 */
export function pointNameKey(name: string): string {
  if (!name) return "";
  return toSimp(name)
    .normalize("NFKC")
    .replace(/[\s\u3000·・,，。、；;：:（）()\[\]【】"'“”‘’]/g, "")
    .replace(/者$/, "")
    .replace(/穴$/, "");
}

/**
 * 注意：这里**不做**「文本里是否出现某穴名」的模糊匹配。
 * 古籍里的穴名有三种情况，靠字符串 includes 会大面积误判：
 *   1. 省称/简称（「三裡」= 足三里、「絕骨」= 悬钟）
 *   2. 别名/古名（「呂細」= 太溪、「腹屈」= 腹结）
 *   3. 同名不同穴（「三里」可指手三里/足三里）
 * 这三种都属于「数据」而非「文本归一」，统一由 `data/tcm.db` 的 `points.aliases` 承载，
 * 抽取脚本用它做候选集匹配，不要在这里写规则。
 */
