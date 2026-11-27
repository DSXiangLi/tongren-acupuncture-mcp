/**
 * demo-script.ts — 演示宿主的会话脚本
 *
 * 定位：这是**演示用**宿主，本机没有模型。脚本只规定「这一问问什么、AI 回哪几句、
 * 调哪个工具、传什么参数」；工具调用本身走真实 MCP（真协议、真参数），返回的穴位名 /
 * 古籍 / 配穴全部来自 data/tcm.db。
 *
 * 所以画面里的 3D 与数据是真的，AI 气泡的文字是回放——README 必须标注这一点。
 *
 * 一个问句 = 一轮（不是整段剧本连续播放）：下一句由录制器真的打字发出去，
 * 用户消息不能凭空出现，否则「对话」这件事就假了。
 */

export type Step =
  | { kind: "ai"; text: string }
  | { kind: "tool"; name: string; args: Record<string, unknown>; note?: string };

export type Turn = { steps: Step[] };

const TURNS: Array<[RegExp, Turn]> = [
  // 1. 打开模型并定点
  [
    /打开|模型|合谷在哪/,
    {
      steps: [
        { kind: "ai", text: "打开 3D 人体，转到右侧机位看手背，把合谷（LI4）标出来。" },
        {
          kind: "tool",
          name: "open_acupuncture_app",
          args: { initial_view: "side", initial_points: ["LI4"] },
          note: "打开 App，指定初始机位与初始穴位",
        },
      ],
    },
  ],
  // 2. 单穴为何有效（原穴 / 四总穴）
  [
    /合谷.*头痛|头痛.*合谷/,
    {
      steps: [
        {
          kind: "ai",
          text: "合谷是手阳明大肠经原穴，四总穴歌「面口合谷收」——头面部的病取合谷。原穴能通调本经经气，清气上行头面，所以头面痛、牙痛、目赤都取它。",
        },
        {
          kind: "tool",
          name: "answer_question",
          args: {
            question: "合谷为什么能治头痛？",
            answer:
              "合谷是手阳明大肠经原穴，四总穴歌「面口合谷收」——头面部的病取合谷。原穴能通调本经经气，清气上行头面，所以头面痛、牙痛、目赤都取它。",
            points: ["LI4"],
            meridians: ["LI"],
          },
          note: "回答写进浮层，同时点亮涉及的穴位与经络",
        },
      ],
    },
  ],
  // 3. 合穴 / 下合穴（放在「胃病取穴」之前，避免被更宽的 /胃/ 抢走）
  [
    /足三里.*胃|胃.*足三里/,
    {
      steps: [
        {
          kind: "ai",
          text: "足三里是足阳明胃经的合穴，又是胃之下合穴——「合治内腑」，腑病取之下合穴。配上中脘（胃之募穴）是经典的俞募相配，一升一降。",
        },
        {
          kind: "tool",
          name: "answer_question",
          args: {
            question: "足三里为什么能治胃病？",
            answer:
              "足三里是足阳明胃经的合穴，也是胃之下合穴。「合治内腑」，腑病取之下合穴。配中脘是经典组合：中脘为胃之募穴，俞募相配，一升一降。",
            points: ["ST36", "CV12"],
            meridians: ["ST"],
          },
          note: "足三里与中脘同时亮起，分析写在卡片上",
        },
      ],
    },
  ],
  // 4. 从病找穴：一句问话换一组穴
  [
    /胃病|胃脘|胃炎|取什么穴/,
    {
      steps: [
        {
          kind: "ai",
          text: "主穴取中脘（胃募）、足三里（胃之下合）、内关（和胃降逆）。脾胃虚寒加公孙，胃痛急性发作加梁丘。这是《循证针灸临床实践指南·功能性消化不良 / 慢性胃炎》的毫针方案。",
        },
        {
          kind: "tool",
          name: "highlight_points",
          args: { codes: ["CV12", "ST36", "PC6", "SP4", "ST34"] },
          note: "一次点亮一组穴，随证加减的也一并标出",
        },
      ],
    },
  ],
  // 5. 经络：整条亮 + 循行
  [
    /胃经|经络|循行/,
    {
      steps: [
        { kind: "ai", text: "整条足阳明胃经（45 穴）点亮，从承泣开始按穴序循行一遍。" },
        { kind: "tool", name: "trace_meridian", args: { meridian_id: "ST" }, note: "点亮整条经并起循行" },
      ],
    },
  ],
];

/** 按用户问句挑一轮脚本；问句是驱动键，不做语义理解（演示宿主没有模型） */
export function pickTurn(question: string): Turn {
  for (const [re, t] of TURNS) if (re.test(question)) return t;
  return TURNS[0][1];
}
