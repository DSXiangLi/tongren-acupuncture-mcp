/**
 * quiz-bar.tsx — 自测答题条（定位 / 归经 / 穴类三种题型）
 *
 * 记忆是学习闭环里唯一缺的一环：看完穴位、看完古籍，没有「回想」就等于没记住。
 *
 * 2026-11-27：按钮改用 Press 基元 —— 选项是答题的主命中区，
 * 原来 4px 上下内边距 ≈ 21px 高、无按下态，误触和「点了没反应」都从这里来。
 *
 * 2026-11-25 改版：
 * - 题型不再只有「名→位」：AI 的 start_quiz 会出 meridian / category 两种选择题，这里要能承载；
 * - 答错不再只能「下一题」：给「看这个穴」（揭晓态，3D 上给出正确位置并开卡），
 *   否则错了就跳过，等于没学会。
 *
 * 这里只做展示；出题/判分在 mcp-app（要点 3D 的点击结果）。
 */
import { Press } from "./press.tsx";

export interface QuizOption { code: string; name: string }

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
  kind?: "location" | "meridian" | "category";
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
}

export function QuizBar({ quiz, onNext, onExit, onAnswerOption, onReveal }: QuizBarProps) {
  const ok = quiz.last?.ok;
  const isChoice = !!quiz.options?.length;
  const wrong = quiz.last !== null && !ok;

  return (
    <div
      data-quiz-target={quiz.targetCode}
      data-quiz-kind={quiz.kind ?? "location"}
      data-quiz-reveal={quiz.reveal ? "1" : "0"}
      style={{
        position: "absolute", top: 12, left: "50%", transform: "translateX(-50%)",
        minWidth: 380, maxWidth: "70vw", zIndex: 20,
        background: "rgba(20,20,36,0.94)", border: "1px solid rgba(233,174,88,0.32)",
        borderRadius: 14, padding: "2px 8px", backdropFilter: "blur(12px)",
        boxShadow: "0 6px 28px rgba(0,0,0,0.45)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, letterSpacing: 0.6 }}>自测</span>
        <span style={{ color: "#E9AE58", fontSize: 15, fontWeight: 500 }}>
          {isChoice ? quiz.question ?? quiz.targetName : quiz.targetName}
        </span>
        {!isChoice && <span style={{ color: "rgba(233,174,88,0.65)", fontSize: 11, fontFamily: "ui-monospace, monospace" }}>{quiz.targetCode}</span>}
        <span style={{ flex: 1 }} />
        <span style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, fontVariantNumeric: "tabular-nums" }}>
          {quiz.correct}/{quiz.asked} 正确
        </span>
        <Press onClick={onExit} ariaLabel="结束自测" style={{ minHeight: 36, padding: "0 10px", fontSize: 12 }}>结束</Press>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 6, borderTop: "1px solid rgba(255,255,255,0.07)" }}>
        <span style={{ color: "rgba(255,255,255,0.62)", fontSize: 12, padding: "10px 0" }}>
          {quiz.reveal
            ? `正确位置：${quiz.targetName}（${quiz.targetCode}）`
            : quiz.last === null
              ? (isChoice ? "选一个答案" : "在 3D 模型上点出这个穴位的位置")
              : ok
                ? "答对了"
                : quiz.last.code
                  ? (isChoice ? `选了 ${quiz.last.name}，不对` : `点到了 ${quiz.last.name}（${quiz.last.code}），再找找`)
                  : "没点中穴位（点在了空白处），再找找"}
        </span>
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
