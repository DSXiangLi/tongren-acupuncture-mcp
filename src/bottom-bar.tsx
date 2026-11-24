/**
 * bottom-bar.tsx — 底部工具栏（B1：9 键 → 6 键）
 *
 * 六个一级入口：穴位 / 经络 / 浏览 / 自测 / 典籍 / 提问
 * 两个上下文按钮（有选中对象才出现）：详情 / 循行；经络聚焦时多一个「独显」。
 *
 * 为什么收：「区域」「症状」「查找」原本是三个入口、三套清除逻辑；
 * 现在统一成「浏览」抽屉里的四个视角（症状/部位/经络/穴位），范围只有一条范围条。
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
  /** 浏览抽屉（症状/部位/经络/穴位四视角） */
  onBrowse: () => void;
  browseOpen: boolean;
  showPoints: boolean;
  showMeridians: boolean;
  onTogglePoints: () => void;
  onToggleMeridians: () => void;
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
      <button onClick={props.onTogglePoints} style={props.showPoints ? activeBtn : btn} title="显示/隐藏穴位标记">穴位</button>
      <button onClick={props.onToggleMeridians} style={props.showMeridians ? activeBtn : btn} title="显示/隐藏经络线">经络</button>
      {props.meridianFocused && (
        <button
          onClick={props.onToggleSolo}
          title={props.soloMeridian ? "当前只显示这条经络，点击恢复全部" : "只显示当前经络"}
          style={props.soloMeridian ? activeBtn : btn}
        >独显</button>
      )}
      <div style={{ width: 1, background: "rgba(255,255,255,0.1)", margin: "4px 2px" }} />
      <button onClick={props.onBrowse} style={props.browseOpen ? activeBtn : btn} title="按症状 / 部位 / 经络 / 穴位浏览">浏览</button>
      {props.selectedType === "point" && <button onClick={props.onDetail} style={btn}>详情</button>}
      {props.selectedType === "meridian" && <button onClick={props.onTrace} style={btn}>循行</button>}
      <button onClick={props.onQuiz} style={props.quizActive ? activeBtn : btn} title="给穴名，在 3D 上点出位置">自测</button>
      <button onClick={props.onLibrary} style={btn}>典籍</button>
      <button onClick={props.onAsk} style={{ ...btn, background: "rgba(101,217,235,0.15)", color: "#65d9eb" }}>提问</button>
    </div>
  );
}
