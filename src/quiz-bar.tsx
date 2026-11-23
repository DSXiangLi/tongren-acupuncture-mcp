/**
 * quiz-bar.tsx — 定位自测（顶部答题条）
 *
 * 记忆是学习闭环里唯一缺的一环：看完穴位、看完古籍，没有「回想」就等于没记住。
 * 玩法：给穴名 + 编码，让用户在 3D 人体上点出位置；点错告诉点到了哪个穴、偏了多少。
 *
 * 这里只做展示，出题/判分在 mcp-app（因为要点 3D 的点击结果）。
 */

export interface QuizState {
  /** 目标穴位 */
  targetCode: string;
  targetName: string;
  /** 已答 / 答对 */
  asked: number;
  correct: number;
  /** 最近一次作答结果 */
  last: { code: string; name: string; ok: boolean; dist: number } | null;
}

export interface QuizBarProps {
  quiz: QuizState;
  onNext: () => void;
  onExit: () => void;
}

export function QuizBar({ quiz, onNext, onExit }: QuizBarProps) {
  const ok = quiz.last?.ok;
  return (
    <div
      data-quiz-target={quiz.targetCode}
      style={{
        position: "absolute", top: 12, left: "50%", transform: "translateX(-50%)",
        minWidth: 360, maxWidth: "70vw", zIndex: 20,
        background: "rgba(20,20,36,0.94)", border: "1px solid rgba(233,174,88,0.45)",
        borderRadius: 12, padding: "10px 14px", backdropFilter: "blur(12px)",
        boxShadow: "0 6px 28px rgba(0,0,0,0.45)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ color: "#8a93a8", fontSize: 11.5, letterSpacing: 0.5 }}>定位自测</span>
        <span style={{ color: "#e9ae58", fontSize: 15, fontWeight: 600 }}>
          {quiz.targetName}
        </span>
        <span style={{ color: "#b8860b", fontSize: 11.5 }}>{quiz.targetCode}</span>
        <span style={{ flex: 1 }} />
        <span style={{ color: "#8a93a8", fontSize: 11.5 }}>
          {quiz.correct}/{quiz.asked} 正确
        </span>
        <button onClick={onExit} style={btn}>结束</button>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 6 }}>
        <span style={{ color: "#9aa4b6", fontSize: 12 }}>
          {quiz.last === null
            ? "在 3D 模型上点出这个穴位的位置"
            : ok
              ? "答对了"
              : quiz.last.code
                ? `点到了 ${quiz.last.name}（${quiz.last.code}），再找找`
                : "没点中穴位，再找找"}
        </span>
        <span style={{ flex: 1 }} />
        {quiz.last !== null && (
          <button
            onClick={onNext}
            style={{ ...btn, borderColor: "rgba(101,217,235,0.5)", color: "#65d9eb" }}
          >
            下一题
          </button>
        )}
        {quiz.last !== null && ok && (
          <span style={{ color: "#7ee0b8", fontSize: 12 }}>✓</span>
        )}
      </div>
    </div>
  );
}

const btn: React.CSSProperties = {
  padding: "3px 10px", borderRadius: 6, cursor: "pointer", fontSize: 12,
  border: "1px solid rgba(255,255,255,0.18)", background: "rgba(255,255,255,0.05)",
  color: "#c9d2df", fontFamily: "system-ui",
};
