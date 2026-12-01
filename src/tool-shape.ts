/**
 * tool-shape.ts — 工具调用的「形状 → 工具名」判据 +「返回值 → 可回放参数」表
 *
 * 单独成文件（不依赖 React / three）的原因有两个：
 *   1. 这两件事是**跨通道契约**，不止 App 用：`scripts/audit-tool-wiring.ts` 要直接
 *      import 它们跑断言（静态 grep 判不出「参数顺序把 A 认成 B」这类错）。
 *   2. 它们是历史上出事最多的地方：toolInfo 过期、参数形状撞车、只推 tool-result。
 *
 * 两条硬约束：
 *   · `shapeOfTool` 的判据顺序是有意义的，宽判据必须排在窄判据之后（见函数内注释）。
 *   · 每个 `_meta: UI_META` 的工具都必须在 RESULT_REPLAY 里（start_quiz 例外）。
 */

/**
 * 参数签名 → 工具名。
 *
 * 为什么不能只信 hostContext.toolInfo：规范里它描述的是「实例化这个 View 的工具」，
 * 宿主不会为后续工具调用更新它。App 由 open_acupuncture_app 打开后，再调
 * highlight_points，toolInfo 里仍然是 open_acupuncture_app —— switch 全部不命中，
 * 表现就是「AI 说点亮了，屏幕没反应」（2026-11-27 用户实测）。
 * 参数是每次调用真实带来的，所以以参数形状为准，toolInfo 只作兜底。
 */
export function shapeOfTool(args: Record<string, any>): string | undefined {
  const has = (k: string) => Object.prototype.hasOwnProperty.call(args, k);
  // topic 是 start_quiz 独有的参数，必须最先判：出题也可能带 meridian_id（限池）或
  // codes（限穴池），放在后面会被误判成 trace_meridian / highlight_points，
  // 表现为「AI 说做题，界面先凭空播一遍循行动画」。
  if (has("topic") || has("difficulty")) return "start_quiz";
  // answer_question 必须排在 open_book 之前：它可以同时带 classic_id（引用哪部古籍），
  // 而 open_book 的形状判据里有 classic_id —— 顺序反了就会把「AI 回答」当成「打开古籍」，
  // 表现是浮层不弹、反而拉开阅读器（2026-12-01 工具面全扫描发现）。
  if (has("answer")) return "answer_question";
  if (Array.isArray(args.codes)) return "highlight_points";
  if (Array.isArray(args.cards)) return "write_analysis_cards";
  if (Array.isArray(args.initial_points) || has("initial_view")) return "open_acupuncture_app";
  if (has("book_id") || has("classic_id") || has("anchor") || has("highlight_terms") || has("volume")) return "open_book";
  // 展示与查询是两把不同的钥匙：show_point 用 point_code，query_point 用 code。
  // 参数名不同是有意的 —— tool-input 通知不带工具名，只能靠参数形状分辨。
  if (typeof args.point_code === "string") return "show_point";
  // meridian_id 只剩展示用途：查询那条经（query_by_meridian）不带 ui meta，不会再进到 App
  if (has("meridian_id")) return "trace_meridian";
  if (typeof args.code === "string") return "query_point";
  return undefined;
}

/** 同族叫法：按经查询与按经循行落在同一个动作上，谁提示都行 */
export const MERIDIAN_TOOLS = ["trace_meridian", "query_by_meridian"];

export function resolveToolName(hint: string | undefined, args: Record<string, any>): string | undefined {
  const shape = shapeOfTool(args);
  if (!hint) return shape;
  if (!shape || shape === hint) return hint;
  if (MERIDIAN_TOOLS.includes(hint) && MERIDIAN_TOOLS.includes(shape)) return hint;
  return shape;
}

/**
 * 展示型工具 → 「从 structuredContent 反推出等价的 tool-input 参数」。
 *
 * 为什么必须有这张表：规范只保证「创建 View 的那次调用」把 tool-input 推给 App，
 * 后续调用有的宿主只推 tool-result。少一格就是「服务端回了、屏幕没动」，而且**没有任何报错**
 * —— 2026-12-01 一天内连踩三次（show_point / highlight_points / answer_question），
 * 每次都是用户先发现「AI 说做了但界面没反应」。
 *
 * 这张表同时是可审计的契约：`scripts/audit-tool-wiring.ts` 要求每个 `_meta: UI_META`
 * 的工具都在这里（`start_quiz` 例外 —— 它的返回值不是参数而是 QuizState，单独还原）。
 * 新增展示型工具时：先在这里加一格，再去 mcp-app.tsx 的 applyToolInput 加对应 case。
 */
export const RESULT_REPLAY: Record<string, (sh: any) => Record<string, any> | null> = {
  open_acupuncture_app: (sh) =>
    sh?.app_ready === true
      ? { initial_view: sh.initial_view, initial_points: sh.initial_points }
      : null,
  show_point: (sh) =>
    typeof sh?.code === "string" && sh.found !== false && typeof sh.mode === "string"
      ? { point_code: sh.code, mode: sh.mode }
      : null,
  highlight_points: (sh) =>
    Array.isArray(sh?.highlighted) ? { codes: sh.highlighted, colors: sh.colors ?? {} } : null,
  trace_meridian: (sh) =>
    typeof sh?.meridian_id === "string" && Array.isArray(sh.route)
      ? { meridian_id: sh.meridian_id }
      : null,
  open_book: (sh) =>
    typeof sh?.book_id === "string"
      ? { book_id: sh.book_id, volume: sh.volume, anchor: sh.anchor, highlight_terms: sh.highlight_terms ?? [] }
      : null,
  write_analysis_cards: (sh) =>
    Array.isArray(sh?.cards) ? { cards: sh.cards, analysis_type: sh.analysis_type } : null,
  answer_question: (sh) =>
    typeof sh?.answer === "string" && sh.answer
      ? {
          question: typeof sh.question === "string" ? sh.question : "",
          answer: sh.answer,
          points: Array.isArray(sh.points) ? sh.points : [],
          meridians: Array.isArray(sh.meridians) ? sh.meridians : [],
        }
      : null,
};
