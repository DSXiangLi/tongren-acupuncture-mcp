/**
 * quiz-bar.tsx — 自测答题条（定位 / 归经 / 穴类三种题型）
 *
 * 记忆是学习闭环里唯一缺的一环：看完穴位、看完古籍，没有「回想」就等于没记住。
 *
 * 2026-12-01：题型不再由 AI 独占。原来只有 AI 调 start_quiz 才会出归经/穴类选择题，
 * 学生自己点底栏「自测」永远是定位题，而且答完点「下一题」会退回定位题
 * （nextQuizTarget 不认 kind、不生成 options）。现在三条题型在条上可直接切换，
 * 切换即重新出题，题型跟着「下一题」一起保留。
 *
 * 2026-11-27：按钮改用 Press 基元 —— 选项是答题的主命中区，
 * 原来 4px 上下内边距 ≈ 21px 高、无按下态，误触和「点了没反应」都从这里来。
 *
 * 这里只做展示；出题/判分在 mcp-app（要点 3D 的点击结果）。
 */
import { Press } from "./press.tsx";

export interface QuizOption { code: string; name: string }

export type QuizKind = "location" | "meridian" | "category";

export interface QuizState {
  /** 目标穴位 */
  targetCode: string;
  targetName: string;
  /** 已答 / 答对 */
  asked: number;
  correct: number;
  /** 最近一次作答结果 */
  last: { code: string; name: string; ok: boolean; dist: number } | null;
  /** 题型：默认 location（在 3D 上点位置） */
  kind?: QuizKind;
  /** 题干（选择题用；缺省用「在 3D 模型上点出这个穴位的位置」） */
  question?: string;
  /** 选择题选项 */
  options?: QuizOption[];
  /** 选择题的正确选项 code（归经题型是经络 id，穴类题型是类名）；location 题缺省即 targetCode */
  answerCode?: string;
  /** 已选选项 */
  picked?: string | null;
  /** 揭晓态：点了「看这个穴」之后，3D 点击不再作答 */
  reveal?: boolean;
}

export interface QuizBarProps {
  quiz: QuizState;
  onNext: () => void;
  onExit: () => void;
  /** 选择题作答 */
  onAnswerOption?: (code: string) => void;
  /** 答错后看正确位置（进入揭晓态） */
  onReveal?: () => void;
  /** 切换题型（立即重新出题） */
  onKindChange?: (kind: QuizKind) => void;
}

/** 题型标签：文案与 title 都要能独立看懂，别只写「归经」两个字 */
const KINDS: Array<{ kind: QuizKind; label: string; title: string }> = [
  { kind: "location", label: "定位", title: "给穴名，在 3D 模型上点出位置" },
  { kind: "meridian", label: "归经", title: "四个经络里选出该穴所属经络" },
  { kind: "category", label: "穴类", title: "从穴类里选出该穴所属类别（五输/原/络/郄…）" },
];

export function QuizBar({ quiz, onNext, onExit, onAnswerOption, onReveal, onKindChange }: QuizBarProps) {
  const ok = quiz.last?.ok;
  const isChoice = !!quiz.options?.length;
  const wrong = quiz.last !== null && !ok;
  const kind: QuizKind = quiz.kind ?? "location";

  const title = quiz.reveal
    ? `正确位置：${quiz.targetName}（${quiz.targetCode}）`
    : isChoice
      ? quiz.question ?? quiz.targetName
      : quiz.targetName;
  const hint = quiz.reveal
    ? ""
    : quiz.last === null
      ? (isChoice ? "选一个答案" : "在 3D 模型上点出这个穴位的位置")
      : ok
        ? "答对了"
        : quiz.last.code
          ? (isChoice ? `选了 ${quiz.last.name}，不对` : `点到了 ${quiz.last.name}（${quiz.last.code}），再找找`)
          : "没点中穴位（点在了空白处），再找找";

  return (
    <div
      data-quiz-target={quiz.targetCode}
      data-quiz-kind={kind}
      data-quiz-reveal={quiz.reveal ? "1" : "0"}
      style={{
        position: "absolute", top: 12, left: "50%", transform: "translateX(-50%)",
        minWidth: 380, maxWidth: "70vw", zIndex: 20,
        background: "rgba(20,20,36,0.94)", border: "1px solid rgba(233,174,88,0.32)",
        borderRadius: 14, padding: "2px 8px", backdropFilter: "blur(12px)",
        boxShadow: "0 6px 28px rgba(0,0,0,0.45)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        <span style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, letterSpacing: 0.6 }}>自测</span>
        {/* 题型切换：选中态用底色 + 底部短线（Press 的 data-on），不只换颜色 */}
        {KINDS.map((k) => (
          <Press
            key={k.kind}
            dataQuizKind={k.kind}
            on={kind === k.kind}
            title={k.title}
            ariaLabel={`题型：${k.label}`}
            onClick={() => onKindChange?.(k.kind)}
            style={{ minHeight: 34, minWidth: 44, padding: "0 9px", fontSize: 12 }}
          >
            {k.label}
          </Press>
        ))}
        <span style={{ flex: 1 }} />
        <span style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, fontVariantNumeric: "tabular-nums" }}>
          {quiz.correct}/{quiz.asked} 正确
        </span>
        <Press onClick={onExit} ariaLabel="结束自测" style={{ minHeight: 36, padding: "0 10px", fontSize: 12 }}>结束</Press>
      </div>

      <div style={{
        display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap",
        borderTop: "1px solid rgba(255,255,255,0.07)", padding: "6px 0 4px",
      }}>
        <span style={{ color: "#E9AE58", fontSize: 15, fontWeight: 500 }}>{title}</span>
        {!isChoice && !quiz.reveal && (
          <span style={{ color: "rgba(233,174,88,0.65)", fontSize: 11, fontFamily: "ui-monospace, monospace" }}>{quiz.targetCode}</span>
        )}
        {hint && <span style={{ color: "rgba(255,255,255,0.62)", fontSize: 12 }}>{hint}</span>}
        <span style={{ flex: 1 }} />
        {/* 答错 → 看正确位置：这一步是「纠正」，比「下一题」更重要 */}
        {wrong && !quiz.reveal && (
          <Press
            onClick={onReveal}
            dataReveal
            style={{ minHeight: 36, padding: "0 12px", fontSize: 12, color: "#F0C98A" }}
          >
            看这个穴
          </Press>
        )}
        {(quiz.last !== null || quiz.reveal) && (
          <Press
            onClick={onNext}
            style={{ minHeight: 36, padding: "0 12px", fontSize: 12, color: "#F0E6D2" }}
          >
            {quiz.reveal ? "继续" : "下一题"}
          </Press>
        )}
        {quiz.last !== null && ok && (
          <span style={{ color: "#7EE0B8", fontSize: 12, paddingRight: 4 }}>✓</span>
        )}
      </div>

      {/* 选择题选项：归经 / 穴类 */}
      {isChoice && quiz.last === null && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: "2px 0 8px" }} data-quiz-options="">
          {quiz.options!.map((o) => (
            <Press
              key={o.code}
              dataQuizOption={o.code}
              onClick={() => onAnswerOption?.(o.code)}
              on={quiz.picked === o.code}
              style={{ minHeight: 44, padding: "0 14px", fontSize: 13 }}
            >
              {o.name}
            </Press>
          ))}
        </div>
      )}
    </div>
  );
}
