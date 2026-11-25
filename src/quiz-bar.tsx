/**
 * quiz-bar.tsx — 自测答题条（定位 / 归经 / 穴类三种题型）
 *
 * 记忆是学习闭环里唯一缺的一环：看完穴位、看完古籍，没有「回想」就等于没记住。
 *
 * 2026-11-25 改版：
 * - 题型不再只有「名→位」：AI 的 start_quiz 会出 meridian / category 两种选择题，这里要能承载；
 * - 答错不再只能「下一题」：给「看这个穴」（揭晓态，3D 上给出正确位置并开卡），
 *   否则错了就跳过，等于没学会。
 *
 * 这里只做展示；出题/判分在 mcp-app（要点 3D 的点击结果）。
 */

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
        minWidth: 360, maxWidth: "70vw", zIndex: 20,
        background: "rgba(20,20,36,0.94)", border: "1px solid rgba(233,174,88,0.45)",
        borderRadius: 12, padding: "10px 14px", backdropFilter: "blur(12px)",
        boxShadow: "0 6px 28px rgba(0,0,0,0.45)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ color: "#8a93a8", fontSize: 11.5, letterSpacing: 0.5 }}>自测</span>
        <span style={{ color: "#e9ae58", fontSize: 15, fontWeight: 600 }}>
          {isChoice ? quiz.question ?? quiz.targetName : quiz.targetName}
        </span>
        {!isChoice && <span style={{ color: "#b8860b", fontSize: 11.5 }}>{quiz.targetCode}</span>}
        <span style={{ flex: 1 }} />
        <span style={{ color: "#8a93a8", fontSize: 11.5 }}>
          {quiz.correct}/{quiz.asked} 正确
        </span>
        <button onClick={onExit} style={btn}>结束</button>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 6 }}>
        <span style={{ color: "#9aa4b6", fontSize: 12 }}>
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
          <button
            onClick={onReveal}
            data-reveal=""
            style={{ ...btn, borderColor: "rgba(233,174,88,0.6)", color: "#f0c98a" }}
          >
            看这个穴
          </button>
        )}
        {(quiz.last !== null || quiz.reveal) && (
          <button
            onClick={onNext}
            style={{ ...btn, borderColor: "rgba(101,217,235,0.5)", color: "#65d9eb" }}
          >
            {quiz.reveal ? "继续" : "下一题"}
          </button>
        )}
        {quiz.last !== null && ok && (
          <span style={{ color: "#7ee0b8", fontSize: 12 }}>✓</span>
        )}
      </div>

      {/* 选择题选项：归经 / 穴类 */}
      {isChoice && quiz.last === null && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }} data-quiz-options="">
          {quiz.options!.map((o) => (
            <button
              key={o.code}
              data-quiz-option={o.code}
              onClick={() => onAnswerOption?.(o.code)}
              style={{
                ...btn, padding: "4px 12px", fontSize: 12.5,
                borderColor: quiz.picked === o.code ? "rgba(233,174,88,0.7)" : "rgba(255,255,255,0.18)",
                color: quiz.picked === o.code ? "#f0c98a" : "#c9d2df",
              }}
            >
              {o.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const btn: React.CSSProperties = {
  padding: "3px 10px", borderRadius: 6, cursor: "pointer", fontSize: 12,
  border: "1px solid rgba(255,255,255,0.18)", background: "rgba(255,255,255,0.05)",
  color: "#c9d2df", fontFamily: "system-ui",
};
