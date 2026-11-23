/**
 * bottom-bar.tsx — 底部工具栏（简化版，移除六工具）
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
  onSymptoms: () => void;
  symptomsOpen: boolean;
  showPoints: boolean;
  showMeridians: boolean;
  onTogglePoints: () => void;
  onToggleMeridians: () => void;
  /** 聚焦经络时只显示这一条经 */
  soloMeridian: boolean;
  onToggleSolo: () => void;
  /** 只显示朝向镜头一侧的穴位 */
  facingOnly: boolean;
  onToggleFacing: () => void;
  /** 区域过滤入口 */
  regionActive: boolean;
  onToggleRegion: () => void;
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
    }}>
      <button onClick={props.onTogglePoints} style={props.showPoints ? activeBtn : btn}>穴位</button>
      <button onClick={props.onToggleMeridians} style={props.showMeridians ? activeBtn : btn}>经络</button>
      {props.meridianFocused && (
        <button
          onClick={props.onToggleSolo}
          title={props.soloMeridian ? "当前只显示这条经络，点击恢复全部" : "只显示当前经络"}
          style={props.soloMeridian ? activeBtn : btn}
        >独显</button>
      )}
      <button
        onClick={props.onToggleFacing}
        title="只显示朝向镜头一侧的穴位，隐藏背面穴位"
        style={props.facingOnly ? activeBtn : btn}
      >朝前</button>
      <button
        onClick={props.onToggleRegion}
        title="只看某个身体部位"
        style={props.regionActive ? activeBtn : btn}
      >区域</button>
      <div style={{ width: 1, background: "rgba(255,255,255,0.1)", margin: "4px 2px" }} />
      <button onClick={props.onSymptoms} style={props.symptomsOpen ? activeBtn : btn}>症状</button>
      {props.selectedType === "point" && <button onClick={props.onDetail} style={btn}>详情</button>}
      {props.selectedType === "meridian" && <button onClick={props.onTrace} style={btn}>循行</button>}
      <button onClick={props.onQuiz} style={props.quizActive ? activeBtn : btn} title="给穴名，在 3D 上点出位置">自测</button>
      <button onClick={props.onLibrary} style={btn}>典籍</button>
      <button onClick={props.onAsk} style={{ ...btn, background: "rgba(101,217,235,0.15)", color: "#65d9eb" }}>提问</button>
    </div>
  );
}
