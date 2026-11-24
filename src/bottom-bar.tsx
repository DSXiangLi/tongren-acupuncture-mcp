/**
 * bottom-bar.tsx — 底部工具栏（6 键）
 *
 * 六个**入口**：穴位 / 经络 / 浏览 / 自测 / 典籍 / 提问
 * 上下文按钮：详情（选中穴）/ 循行（聚焦经）/ 独显（聚焦经时）
 *
 * 2026-11-24 修正：原来「穴位」「经络」两个键是「显示/隐藏标记与经络线」的图层开关，
 * 但用户按字面理解成「查看穴位 / 查看经络」，点了只看到图层切换，以为坏了。
 * 图层属于「视图」，已移到右上角视图组；底栏这两键改为打开浏览抽屉的对应视角。
 */
export type ToolId = "none";

export interface BottomBarProps {
  tool: ToolId;
  onToolChange: (tool: ToolId) => void;
  selectedType: "point" | "meridian" | "none";
  /** 当前是否聚焦某条经络（决定「独显」是否可见，与卡片是否打开无关） */
  meridianFocused: boolean;
  onDetail: () => void;
  onTrace: () => void;
  onQuiz: () => void;
  /** 自测进行中（按钮高亮） */
  quizActive?: boolean;
  onLibrary: () => void;
  onAsk: () => void;
  /** 打开浏览抽屉并切到指定视角 */
  onBrowseLens: (lens: "symptom" | "region" | "meridian" | "point") => void;
  browseOpen: boolean;
  browseLens: "symptom" | "region" | "meridian" | "point";
  /** 聚焦经络时只显示这一条经 */
  soloMeridian: boolean;
  onToggleSolo: () => void;
}

const btn: React.CSSProperties = {
  padding: "6px 14px", border: "1px solid rgba(101,217,235,0.2)",
  borderRadius: 6, background: "rgba(30,30,46,0.9)", color: "#aaa",
  cursor: "pointer", fontSize: 13, fontFamily: "system-ui",
  backdropFilter: "blur(8px)",
};
const activeBtn: React.CSSProperties = {
  ...btn, background: "rgba(101,217,235,0.2)", color: "#65d9eb", borderColor: "rgba(101,217,235,0.5)",
};

export function BottomBar(props: BottomBarProps) {
  return (
    <div style={{
      position: "absolute", bottom: 12, left: "50%", transform: "translateX(-50%)",
      display: "flex", gap: 6, padding: "6px 10px",
      background: "rgba(20,20,36,0.8)", borderRadius: 10,
      backdropFilter: "blur(12px)", boxShadow: "0 2px 16px rgba(0,0,0,0.3)",
    }} data-bottom-bar="">
      <button
        onClick={() => props.onBrowseLens("point")}
        style={props.browseOpen && props.browseLens === "point" ? activeBtn : btn}
        title="按归经浏览全部穴位（含经外奇穴）"
        data-bar="point"
      >穴位</button>
      <button
        onClick={() => props.onBrowseLens("meridian")}
        style={props.browseOpen && props.browseLens === "meridian" ? activeBtn : btn}
        title="按经络浏览（选中后显示经络卡）"
        data-bar="meridian"
      >经络</button>
      {props.meridianFocused && (
        <button
          onClick={props.onToggleSolo}
          title={props.soloMeridian ? "当前只显示这条经络，点击恢复全部" : "只显示当前经络"}
          style={props.soloMeridian ? activeBtn : btn}
        >独显</button>
      )}
      <div style={{ width: 1, background: "rgba(255,255,255,0.1)", margin: "4px 2px" }} />
      <button
        onClick={() => props.onBrowseLens("symptom")}
        style={props.browseOpen && props.browseLens === "symptom" ? activeBtn : btn}
        title="按症状 / 古籍病名浏览"
        data-bar="browse"
      >浏览</button>
      {props.selectedType === "point" && <button onClick={props.onDetail} style={btn}>详情</button>}
      {props.selectedType === "meridian" && <button onClick={props.onTrace} style={btn}>循行</button>}
      <button onClick={props.onQuiz} style={props.quizActive ? activeBtn : btn} title="给穴名，在 3D 上点出位置">自测</button>
      <button onClick={props.onLibrary} style={btn}>典籍</button>
      <button onClick={props.onAsk} style={{ ...btn, background: "rgba(101,217,235,0.15)", color: "#65d9eb" }}>提问</button>
    </div>
  );
}
