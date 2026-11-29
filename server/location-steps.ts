/**
 * location-steps.ts — 把结构化定位事实拼成「取穴步骤」
 *
 * 数据源全部来自 data/tcm.db：
 *   - location_facts.posture_note   （GB/T 12346-2021 体位/操作注记，50 穴）
 *   - location_relations            （按 ordinal 排列的骨度/解剖参照，362 穴）
 *
 * 这里只做确定性拼接，不新增事实：每一步都能回指一行源数据。
 */

export type LocationFactRow = {
  posture_note?: string | null;
  /** 审计/服务端映射可能用 camelCase，两种都认 */
  postureNote?: string | null;
  clause?: string | null;
  pdf_page?: number | null;
} | null;

export type LocationRelationRow = {
  kind: string;
  reference?: string | null;
  direction?: string | null;
  cun?: number | null;
  approximate?: number | null;
  line_names?: string | null;
  line_points?: string | null;
  space?: number | null;
  detail?: string | null;
};

export type LocationStep = {
  /** 从 1 开始的步号；体位注记在前 */
  n: number;
  kind: "posture" | "locate";
  text: string;
};

function jsonList(text?: string | null): string[] {
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/** 单条定位关系 → 一步可读文本；无信息时返回空串 */
export function relationStepText(r: LocationRelationRow): string {
  switch (r.kind) {
    case "distance": {
      const cun = r.cun != null ? `${r.cun}寸` : "";
      const base = `从${r.reference ?? ""}${r.direction ?? ""}${cun}${r.approximate ? "（约）" : ""}`;
      return r.detail ? `${base}${r.detail}` : base;
    }
    case "level":
      return r.reference ? `与${r.reference}同高` : "";
    case "anatomical":
      return (r.detail ?? "").trim();
    case "intercostal":
      return r.space ? `第${r.space}肋间隙` : "";
    case "axis":
      return r.reference ? `位于${r.reference}` : "";
    case "line": {
      const names = jsonList(r.line_names);
      const codes = jsonList(r.line_points);
      if (!names.length) return "";
      const labels = names.map((name, i) => (codes[i] ? `${name}（${codes[i]}）` : name));
      return `沿${labels.join("—")}连线`;
    }
    default:
      return [r.reference, r.detail].filter(Boolean).join(" ");
  }
}

/**
 * 体位注记 → 定位关系（ordinal 顺序）。
 * 不重排、不合并、不改写：步骤顺序就是国标条文与源数据的顺序。
 */
export function buildLocationSteps(
  fact: LocationFactRow,
  relations: LocationRelationRow[],
): LocationStep[] {
  const texts: Array<{ kind: LocationStep["kind"]; text: string }> = [];
  const posture = (fact?.posture_note ?? fact?.postureNote ?? "").trim();
  if (posture) texts.push({ kind: "posture", text: posture });
  for (const r of relations) {
    const text = relationStepText(r).trim();
    if (text) texts.push({ kind: "locate", text });
  }
  return texts.map((s, i) => ({ ...s, n: i + 1 }));
}
