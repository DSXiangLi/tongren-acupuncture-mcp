/**
 * guideline-parse.ts — 临床指南「取穴」列的解析与归一
 *
 * 为什么单独成文件：xlsx 的取穴列是半结构化文本（「主穴：」「配穴：」「灸X」「阿是」「耳穴」
 * 以及证型名、定位描述），解析规则要能被单测和审计脚本直接调用，不能埋在迁移脚本里。
 *
 * 归一顺序（每步可复核）：
 *   1. 按句读/冒号切段，段内记住角色（主穴/配穴）
 *   2. 段内含「耳」→ 后续词记为耳穴（库里没有耳穴，不猜）
 *   3. 剥序号/「主穴：」/「患侧」/操作词前缀，拆「A透B」「A与B」「A加B」「A配B」
 *   4. 已知错字替换（醪→髎、腧→俞、谿→溪）
 *   5. resolvePoint（正名 → 别名 → 唯一后缀）；仍不行则编辑距离 1 且唯一候选
 *   6. 都不行：按 ashi / ear / organ / meridian / symptom / pattern / text / unknown 归类
 */
import type { PointIndex } from "./point-match.ts";
import { resolvePoint } from "./point-match.ts";
import { pointNameKey } from "./chinese.ts";

const ASHI = new Set(["阿是", "阿是穴", "压痛点", "痛点"]);
/** 耳穴常见名（我们库里没有耳穴，宁可标出来也不猜成经穴） */
const EAR = new Set(["交感", "内分泌", "皮质下", "神门", "耳尖", "耳中", "缘中", "肾上腺", "耳穴", "耳背", "对耳轮", "耳迷根"]);
/** 证型/描述噪声：含这些字或长度异常就当描述，不当穴名 */
const PATTERN_HINT = /(型|证|虚|实|寒|热|瘀|滞|郁|湿|痰|气虚|血虚|阴虚|阳虚|不足|上逆|不$)/;
const TEXT_HINT = /(患者|取位|体位|之间|位置|为主|酌情|参照|配合|交替|加减|每次|左右|双侧|单侧|阿是)/;

export type Kind = "ashi" | "ear" | "organ" | "meridian" | "symptom" | "pattern" | "text" | "unknown";
/** 症状/病名混进取穴栏（"耳鸣""慢性胃炎"），不是穴 */
const SYMPTOM = /(耳鸣|耳聋|失眠|头痛|头晕|眩晕|呕吐|恶心|便秘|腹泻|食欲|疼痛|肿胀|麻木|发热|咳嗽|气喘|心悸|焦虑|抑郁|胃炎|鼻炎|咽炎|关节炎|乏力|多汗|口干|目赤|流泪|糖尿病|鼻塞|纳呆|腹胀|多涕|眼痒|喘憋|喷嚏|流涕|鼻塞重|视物模糊)/;
/** 治疗作用/操作目的（"利咽""吞咽""供血"），是干预描述不是穴 */
const PURPOSE = /^(利咽|利胆|利尿|治呛|治反流|吞咽|发音|供血|消炎|止痛|止呕|通便)$/;
/** 经名（"手太阴肺经"）不是穴 */
const MERIDIAN = /^(手|足)?(太阴|阳明|少阴|太阳|厥阴|少阳)?(肺|大肠|胃|脾|心|小肠|膀胱|肾|心包|三焦|胆|肝)?(经|脉)$|^(任脉|督脉|冲脉|带脉)$|^(手|足)(太阴|阳明|少阴|太阳|厥阴|少阳)$/;
/** 叙述性前缀（"当曲池穴""位于躯干部"） */
const NARRATIVE = /^(当|于|在|其|此|上述|相应|位于|局部|两侧|交替|亦可|还可|取穴|施术)/;
/** 脏腑名常被写成耳穴（"肾""肝"），也可能只是辨证用词 —— 都不是经穴代码，单列 */
const ORGAN = new Set(["心", "肝", "脾", "肺", "肾", "胃", "胆", "大肠", "小肠", "膀胱", "三焦", "心包", "胞宫", "脑", "膈"]);
export type Unmapped = { text: string; kind: Kind };
export type PointHit = { code: string; name: string; how: string; role: string; src: string };

/** 取穴列 → 可映射的 code + 未映射词（带归类） */
export function parsePoints(raw: string, names: Map<string, string>, idx: PointIndex) {
  const points: PointHit[] = [];
  const unmapped: Unmapped[] = [];
  const add = (code: string, how: string, role: string, src: string) => {
    if (!points.some((p) => p.code === code && p.role === role)) {
      points.push({ code, name: names.get(code) ?? code, how, role, src });
    }
  };
  const pushUn = (text: string, kind: Kind) => {
    if (text && !unmapped.some((u) => u.text === text && u.kind === kind)) unmapped.push({ text, kind });
  };

  /** 剥掉与穴名无关的前后缀；token 与拆分后的 piece 都要过一遍 */
  const strip = (s: string) => s
    .trim()
    .replace(/^[\d①-⑳.\-、\s]+/, "")
    .replace(/^(主穴|配穴|随证|随症|加减|处方|配合|合用|共用|相应|对应)[:：]?/, "")
    .replace(/^(患侧|健侧|双侧|单侧|对侧|左右)/, "")
    // 「合大椎」的「合」是动词，但「合谷/合阳」是穴名 → 排除
    .replace(/^(合)(?![谷阳])/, "")
    // 「颈夹脊/腰夹脊」= 夹脊的限定写法
    .replace(/^(颈|腰|胸|骶)(?=夹脊)/, "")
    .replace(/^的/, "")
    .replace(/^(围刺|平刺|斜刺|直刺|点刺|刺络|火针|皮肤针|三棱针|腕踝针|头针|电针|温针灸|温针|毫针|针灸|艾灸|温和灸|雀啄灸|灸|针|取|选|加|配)/, "")
    .replace(/(为主|等|穴)$/, "");

  // 按句读切段；段内保留角色（主穴/配穴）与「耳穴」上下文
  const segments = raw.split(/[。；;\n]/).map((s) => s.trim()).filter(Boolean);
  for (const seg of segments) {
    let role = "main";
    const subSegs = seg.split(/(?=配穴[:：]|随证[:：]|随症[:：]|加减[:：])/);
    for (const sub of subSegs) {
      if (/^(配穴|随证|随症|加减)/.test(sub)) role = "adjunct";
      const earContext = /耳穴|耳压|耳针|耳郭|耳廓/.test(sub);
      const body = sub.replace(/（[^）]*）/g, "").replace(/\([^)]*\)/g, "")
        .replace(/^(主穴|配穴|随证|随症|加减)[:：]/, "");
      for (const tok0 of body.split(/[、，,。→\/：:]/)) {
        const tok = strip(tok0);
        if (!tok) continue;
        for (const piece of tok.split(/透|与|或|加|和|及|配(?!穴)/)) {
          const t = strip(piece);
          if (!t) continue;
          // 1) 语义类别优先：这些词即使能解析成穴名，也不该当穴位使用
          if (ASHI.has(t)) { pushUn(t, "ashi"); continue; }
          if (earContext || EAR.has(t)) { pushUn(t, "ear"); continue; }
          if (ORGAN.has(t)) { pushUn(t, "organ"); continue; }

          // 2) 解析：错字修正 → 定位式（曲池穴上7寸）→ 正名/别名/后缀 → 等长差一字
          const cand = fixTypos(t);
          const loc = /^(.{2,4}?)(?:穴)?(?:上|下|外|内)?\s*\d+\s*寸/.exec(cand);
          const tries = loc ? [loc[1], cand] : [cand];
          let done = false;
          for (const c of tries) {
            const r = resolvePoint(c, idx);
            if (r.code) {
              add(r.code, c !== t ? (c === cand ? "typo" : "loc") : r.how, role, t);
              done = true;
              break;
            }
          }
          if (done) continue;
          // 关键：症状/目的词必须在「等长差一字」之前拦下。
          // 否则「头痛」会被模糊匹配成「头维」(ST8)、把症状写成穴位（2026-11-26 核验发现）。
          if (SYMPTOM.test(t)) { pushUn(t, "symptom"); continue; }
          if (PURPOSE.test(t)) { pushUn(t, "text"); continue; }
          const near = oneCharOff(cand, idx);
          if (near) { add(near, "variant", role, t); continue; }

          // 3) 解析失败才归噪声（顺序很关键：先解析，避免「不容」被当成"含不"的证型）
          if (MERIDIAN.test(t)) { pushUn(t, "meridian"); continue; }
          if (/^(对症|随症|随证|辨证|局部)/.test(t)) { pushUn(t, "text"); continue; }
          if (SYMPTOM.test(t)) { pushUn(t, "symptom"); continue; }
          if (PATTERN_HINT.test(t)) { pushUn(t, "pattern"); continue; }
          if (NARRATIVE.test(t)) { pushUn(t, "text"); continue; }
          if (t.length === 1) { pushUn(t, "text"); continue; }
          if (t.length > 5 || TEXT_HINT.test(t) || /(时|处|者|局部|肿胀|皱|甚或|壁|突|结|缘|旁|方法|选穴|出血|不能|不全|不适|胸闷|心慌|妄想|沟|闭合|可$|差$|体针|中线|顶旁|颞|枕|穴位|辨病|病灶|四周)/.test(t)) { pushUn(t, "text"); continue; }
          pushUn(t, "unknown");
        }
      }
    }
  }
  return { points, unmapped };
}

/**
 * 与库内穴名等长、只差一个字（"瞳子醪" vs "瞳子髎"），且候选唯一 → 认作异体/错字。
 *
 * 收紧条件（2026-11-26 核验："小节穴"曾被匹配成"小海"、"金津"成"金门"）：
 *   1. 至少 3 字：2 字穴名一个字的差异就是另一个穴，不允许模糊；
 *   2. 首字与末字必须相同：异体/错字通常落在中间，首尾都变的多半是另一个词。
 */
function oneCharOff(t: string, idx: PointIndex): string | null {
  const k = pointNameKey(t);
  if (k.length < 3 || k.length > 4) return null;
  const hits = new Set<string>();
  for (const n of idx.names) {
    if (n.key.length !== k.length) continue;
    if (n.key[0] !== k[0] || n.key[n.key.length - 1] !== k[k.length - 1]) continue;
    let diff = 0;
    for (let i = 1; i < k.length - 1; i++) if (k[i] !== n.key[i]) diff++;
    if (diff === 1) hits.add(n.code);
  }
  return hits.size === 1 ? [...hits][0] : null;
}

/** 已知错字/异写（表格里逐字录入产生的）：只做单字替换，不猜整词 */
const TYPO: Array<[RegExp, string]> = [
  [/醪/g, "髎"],   // 瞳子醪 / 巨醪 / 颧醪 → 髎
  [/腧/g, "俞"],   // 肾腧 → 肾俞
  [/谿/g, "溪"],   // 阳谿 → 阳溪
  [/谿/g, "溪"],
];
function fixTypos(t: string): string {
  let s = t;
  for (const [re, to] of TYPO) s = s.replace(re, to);
  return s;
}

export function gradeOf(text: string): string {
  const m = /GRADE\s*([12])\s*([ABCD])/i.exec(text ?? "");
  if (m) return `${m[1]}${m[2].toUpperCase()}`;
  if (/强推荐/.test(text)) return "强推荐";
  if (/弱推荐|条件推荐/.test(text)) return "弱推荐";
  return "";
}
