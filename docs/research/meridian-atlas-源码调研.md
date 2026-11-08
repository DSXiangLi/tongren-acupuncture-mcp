# meridian-atlas 源码深度调研报告

> 仓库来源：https://github.com/galaxy-hzy/meridian-atlas （AGPL-3.0）
> 本地路径：`docs/source/meridian-atlas/`
> 调研日期：2026-11-05

## 一、项目定位

meridian-atlas 是一个三维经络与穴位学习图谱，核心价值不在 3D 模型精度（使用 MakeHuman CC0 简化模型，仅 664KB），而在于**中医知识的结构化深度**——它是目前开源项目中唯一做到"国标条款级溯源 + 古籍逐条原文 + 穴类/配穴/歌诀完整覆盖"的针灸知识库。

## 二、技术架构

### 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 框架 | Next.js + React + TypeScript | 页式路由 |
| 3D 引擎 | Three.js（通过自封装 `BodyViewer.tsx`） | 比 tcm-3d 更轻量的渲染 |
| 模型格式 | GLB（单一 `human-learning.glb`，643KB） | MakeHuman CC0 核心资产 |
| 移动端 | Capacitor（iOS 原生工程预览） | 有 iOS 签名脚本 |
| 构建 | Vite + oxlint | |
| 运行环境 | Node.js 24+ | |

### 目录结构

```
meridian-atlas/
├── app/
│   ├── AtlasApp.tsx          # 主应用组件
│   ├── BodyViewer.tsx        # 3D 人体查看器
│   ├── JingmaiPanel.tsx      # 经络面板
│   ├── Pronunciation.tsx     # 拼音注音组件
│   ├── Combinations.tsx      # 配穴组件
│   ├── page.tsx / layout.tsx # 页面
│   ├── clock/                # 子午流注时钟
│   ├── combinations/         # 配穴详情
│   └── sources/              # 来源索引页
├── lib/                      # ★ 知识层核心（46959行，50+文件）
│   ├── atlas.ts              # 数据中枢：Point/Channel 类型 + 14经种子
│   ├── classics.ts           # 古籍原文（歌诀/奇经八脉/参考文献）
│   ├── national-standard.json    # 国标编码索引（362穴，GB/T 12346-2021）
│   ├── standard-location-facts.json  # 结构化定位事实（6138行）
│   ├── standard-locations.ts     # 定位事实类型 + 描述函数
│   ├── primary-indication-scan.json  # 古籍主治逐条扫描（3070行）
│   ├── point-pronunciation.json  # 穴位拼音（5453行）
│   ├── point-reference.json      # 来源索引（3251行）
│   ├── extra-points.ts       # 经外奇穴（51穴，386行）
│   ├── extra-standard.json   # 奇穴国标（GB/T 40997-2021）
│   ├── extra-indications.ts  # 奇穴主治
│   ├── jingmai.ts            # 经脉循行研究（《灵枢》逐经分段）
│   ├── luo-data.ts           # 十五络脉（《灵枢》原文摘录）
│   ├── vessel-points.ts      # 奇经八脉交会穴 + 循行（《奇经八脉考》）
│   ├── combinations.ts       # 配穴方案（消渴/八脉交会穴对）
│   ├── indication-studies.ts # 循证研究
│   ├── location-facts.ts     # 定位事实描述
│   ├── location-illustrations.ts # 定位插图
│   ├── placement-rules.ts    # 穴位放置规则
│   ├── human-mesh.ts         # 人体网格绑定
│   ├── mesh-registration.json    # 3D 网格注册数据
│   ├── body-landmarks.ts     # 体表标志
│   ├── regional-anchor.ts    # 区域锚点
│   ├── course-catalog.ts     # 经络目录
│   ├── point-labels.ts       # 穴位标签
│   ├── point-search.ts       # 穴位搜索
│   ├── flow.ts               # 子午流注
│   ├── picking.ts            # 3D 拾取
│   ├── *-course.json/ts      # 14经 + 奇经八脉的走向数据（每经独立文件）
│   └── *-source.json         # 古籍原文来源
├── scripts/                  # 60+ 数据处理脚本
│   ├── register_*_course.py  # 逐经课程注册
│   ├── refine_*.py           # 局部精度细化
│   ├── import_*.py           # 数据导入
│   ├── review_*.py           # 审校
│   └── export_*.mjs          # 导出
├── public/models/
│   ├── human-learning.glb    # MakeHuman 人体模型（643KB）
│   └── model-provenance.json # 模型来源与哈希
├── docs/
│   ├── DATA.md               # 数据来源文档
│   ├── DEVELOPMENT.md        # 开发指南
│   └── DEPENDENCIES.md       # 依赖说明
└── mobile/                   # iOS 原生工程
```

## 三、核心知识层详解

### 3.1 数据分层架构

meridian-atlas 的知识组织采用**分层事实**模型，这是其最有价值的架构决策：

| 层次 | 文件 | 内容 | 来源 |
|---|---|---|---|
| 名称/编号/读音 | `national-standard.json` + `point-pronunciation.json` | 362穴的名称、条款号、PDF页码、拼音 | GB/T 12346-2021 |
| 定位事实 | `standard-location-facts.json`（6138行） | 结构化的区域+解剖关系+同身寸距离 | 国标 PDF |
| 古籍主治 | `primary-indication-scan.json`（3070行） | 逐穴逐条古籍原文+白话摘要+校注 | 《针灸大成》第三册 PDF |
| 穴序歌诀 | `classics.ts` | 十四经穴序歌 + 奇经八脉歌 | 《针灸大成》 |
| 经脉循行 | `jingmai.ts`（360行） | 逐经分段（体内段/体表段/分支）+原文出处 | 《灵枢·经脉》 |
| 络脉 | `luo-data.ts`（177行） | 十五络脉的出处穴+走向+原文摘录 | 《灵枢·经脉》 |
| 奇经八脉 | `vessel-points.ts` | 八脉交会穴 + 各脉循行经穴 | 《奇经八脉考》 |
| 配穴方案 | `combinations.ts` | 消渴辨证配穴 + 八脉交会穴对 | 临床方案 + 古籍 |
| 来源索引 | `point-reference.json`（3251行） | 逐穴的参考关键词和页码索引 | TARA 等 |
| 3D 示意几何 | `mesh-registration.json` + `*-course.json` | 穴位 3D 坐标 + 经络路径 | 项目整理 |
| 奇穴 | `extra-points.ts`（386行） | 51 个国标奇穴 | GB/T 40997-2021 |

### 3.2 穴位数据结构（atlas.ts 中的 Point）

```typescript
type Point = {
  id: string;              // "LU1"
  name: string;            // "中府"
  channel: string;         // "手太阴肺经"
  index: number;           // 穴序（1-11）
  position: Vec3;          // 3D 坐标（学习示意，非解剖校准）
  roles: string[];         // 穴类角色（如 "五输-井"、"原穴"、"络穴"）
  location?: string;       // 定位文字
  indications?: string;    // 主治
  indicationStudy?: IndicationStudy; // 循证研究
  source?: string;         // 来源 URL
  aliases?: string[];      // 别名
  standardCodes?: string[];// 国标编码
  bilateral?: boolean;     // 双侧
  locationReference?: { label: string; url: string }; // 定位来源
  modelPlacement?: string; // 模型放置说明
  templatePosition?: Vec3; // 模板坐标
};
```

相比 tcm-3d 的 `TeachingPoint`，meridian-atlas 多了 `roles`（穴类）、`indications`（主治）、`indicationStudy`（循证）、`aliases`（别名）、`locationReference`（来源），**知识维度丰富得多**。

### 3.3 定位事实的结构化（standard-location-facts.json）

这是 meridian-atlas 最有创新性的数据设计。它不存"中府在第1肋间隙，锁骨下窝外侧，前正中线旁开6寸"这样的完整文字，而是拆解为结构化事实：

```json
{
  "LU1": {
    "region": "前胸部",
    "relations": [
      { "kind": "level", "reference": "第1肋间隙" },
      { "kind": "anatomical", "detail": "锁骨下窝外侧" },
      { "kind": "distance", "reference": "前正中线", "direction": "旁开", "cun": 6.0, "approximate": false }
    ],
    "clause": "5.1.1",
    "pdfPage": 14
  }
}
```

**关系类型**（`StandardRelation`）：
- `distance`：距离关系（同身寸，如"旁开 1.5 寸"）
- `level`：同高关系（如"与第1肋间隙同高"）
- `axis`：轴线关系
- `line`：连线关系（如"犊鼻与解溪连线上"）
- `intercostal`：肋间隙
- `anatomical`：解剖描述

这种结构化方式可以被程序化解析，用于：
1. 自动生成定位文字（`describeStandardLocation` 函数）
2. 跨穴比较同区域穴位
3. 映射到 3D 模型的解剖区域

### 3.4 古籍主治的逐条溯源（primary-indication-scan.json）

每个穴位的主治不是简单列表，而是**逐条标注出处**：

```json
{
  "HT2": {
    "pdfPage": 112,
    "printedLeaf": "卷六·四十六",
    "excerpt": "主目黃頭痛振寒脇痛肩臂不舉不能帶衣",
    "summary": "目黄、头痛、振寒、胁痛、肩臂不能抬举及穿衣不便。",
    "note": "已目视核对第三册PDF第112页左半页青灵条...",
    "documentId": "volume3"
  }
}
```

每条包含：PDF 页码、印刷叶号、原文摘录（繁体）、白话摘要、校注说明。来源是《针灸大成》第三册的 PDF（Wikimedia Commons 公开扫描件），有 SHA256 哈希校验。

### 3.5 经脉循行的分段叙述（jingmai.ts）

不是简单连线，而是按《灵枢·经脉》的原文分段：

```typescript
LU: {
  origin: '中焦',        // 起始
  belonging: '肺',        // 属
  connection: '大肠',     // 络
  next: 'LI',             // 流注下一经
  junction: '食指端：肺经腕后支脉至食指，大肠经由食指端起。',
  sections: [
    { label: '体内起段', summary: '从中焦向下联系大肠...', pointIds: [] },
    { label: '上肢主段', summary: '沿上臂内侧前部...', pointIds: ['LU1','LU5','LU9','LU10','LU11'] },
    { label: '腕后分支', summary: '从腕后分出，直向食指内侧...', pointIds: [] },
  ]
}
```

**关键设计**：体内段 `pointIds` 为空（没有体表穴位标记），只描述循行路径。体表段才有穴位关联。这避免了把体内循行误标为体表连线。

### 3.6 十五络脉（luo-data.ts）

每条络脉记录：
- 出处穴（pointId）
- 走向（connection: "别走手阳明"）
- 白话摘要（summary）
- **原文摘录**（excerpt，繁体古文）
- 来源：《灵枢经》四库全书本卷三·经脉第十，附 Wikisource URL

### 3.7 奇经八脉（vessel-points.ts）

每条奇脉记录：
- 八脉交会穴（`confluentPointIds`）
- 循行经穴列表（`members`，含古名和现代穴名对照）
- 出处：《奇经八脉考》各章
- 校注：如"临泣依头部语境对应头临泣 GB15，不是足临泣 GB41"

八脉交会穴配对：
- 公孙·内关 → 冲脉/阴维脉
- 足临泣·外关 → 带脉/阳维脉
- 后溪·申脉 → 督脉/阳跷脉
- 列缺·照海 → 任脉/阴跷脉

### 3.8 配穴方案（combinations.ts）

消渴（糖尿病）辨证配穴：
- 基础穴：EX-B3, BL13, BL20, BL23, SP6, KI3
- 上消加：LU9, HT8
- 中消加：ST44, SP8
- 下消加：KI7, LR3

每个方案标注来源（山西省卫健委公开诊疗方案 PDF），明确说明"不能据口渴自行判断证型"。

## 四、数据资产清单

| 资产 | 文件 | 规模 | 可复用性 |
|---|---|---|---|
| 穴位国标编码 | `national-standard.json` | 1820行 | ⭐⭐⭐ 高，362穴条款级 |
| 穴位定位事实 | `standard-location-facts.json` | 6138行 | ⭐⭐⭐ 高，结构化定位 |
| 古籍主治 | `primary-indication-scan.json` | 3070行 | ⭐⭐⭐ 高，逐条溯源 |
| 穴位拼音 | `point-pronunciation.json` | 5453行 | ⭐⭐⭐ 高 |
| 来源索引 | `point-reference.json` | 3251行 | ⭐⭐ 中 |
| 古籍歌诀 | `classics.ts` | 104行 | ⭐⭐⭐ 高，十四经歌+奇经八脉歌 |
| 经脉循行 | `jingmai.ts` | 360行 | ⭐⭐⭐ 高，逐经分段 |
| 络脉数据 | `luo-data.ts` | 177行 | ⭐⭐⭐ 高，十五络脉原文 |
| 奇经八脉 | `vessel-points.ts` | 88行 | ⭐⭐⭐ 高，八脉交会+循行 |
| 配穴方案 | `combinations.ts` | 54行 | ⭐⭐ 中，只有消渴一例 |
| 奇穴数据 | `extra-points.ts` | 386行 | ⭐⭐⭐ 高，51穴国标 |
| 经络走向坐标 | `*-course.json`（20+文件） | ~12000行 | ⭐⭐ 中，学习示意坐标 |
| 3D 人体模型 | `human-learning.glb` | 643KB | ⭐ 低，MakeHuman 简化模型 |
| 数据处理脚本 | `scripts/`（60+文件） | — | ⭐⭐ 中，逐经注册/细化/审校 |

## 五、知识覆盖度评估

| 知识维度 | 覆盖 | 质量 | 来源 |
|---|---|---|---|
| 穴位编码（362经穴） | ✅ 全覆盖 | 条款级 | GB/T 12346-2021 |
| 穴位编码（51奇穴） | ✅ 全覆盖 | 条款级 | GB/T 40997-2021 |
| 穴位定位 | ✅ 全覆盖 | 结构化事实 | 国标 PDF |
| 穴位拼音 | ✅ 全覆盖 | — | — |
| 穴类（五输/原/络） | ✅ 全覆盖 | roles 字段 | — |
| 古籍主治 | ✅ 全覆盖 | 逐条溯源 | 《针灸大成》 |
| 经脉循行 | ✅ 全覆盖 | 分段叙述 | 《灵枢·经脉》 |
| 络脉 | ✅ 全覆盖 | 原文摘录 | 《灵枢·经脉》 |
| 奇经八脉 | ✅ 全覆盖 | 交会穴+循行 | 《奇经八脉考》 |
| 穴序歌诀 | ✅ 全覆盖 | 十四经歌 | 《针灸大成》 |
| 配穴方案 | ⚠️ 仅1例 | 消渴辨证 | 山西卫健委方案 |
| 循证医学 | ⚠️ 部分 | 奇穴有 | — |
| 神经节段 | ❌ 无 | — | — |
| 《针灸甲乙经》 | ❌ 无 | — | — |
| 《黄帝内经·灵枢》全文 | ⚠️ 仅有经脉篇 | 经脉循行引用 | — |
| 《难经》 | ❌ 无 | — | — |
| 《伤寒论》 | ❌ 无 | — | — |
| 《千金要方》 | ❌ 无 | — | — |
| 子午流注 | ⚠️ 时辰对应 | 有 clock 组件 | — |

## 六、优势与不足

### 优势

1. **知识结构化最深**：从国标条款到古籍原文，六层分离，每层可独立溯源
2. **定位事实结构化**：不是存文字，而是存结构化的 region + relations[]，可程序化解析
3. **古籍逐条溯源**：每条主治标注 PDF 页码、印刷叶号、原文摘录、校注，有 SHA256 哈希
4. **经脉循行分段**：体内段/体表段/分支分开，不混淆
5. **十五络脉完整**：含原文繁体摘录
6. **奇经八脉完整**：含交会穴 + 循行经穴 + 古名今名对照
7. **穴序歌诀**：十四经穴序歌 + 奇经八脉歌，带 URL 溯源
8. **419 穴覆盖**：362 经穴 + 51 奇穴 + 6 补充
9. **iOS 移动端**：有 Capacitor 原生工程

### 不足

1. **3D 模型粗糙**：MakeHuman CC0 模型仅 643KB，无内部解剖结构，远不如 BodyParts3D
2. **穴位坐标未审核**：全部标注为"学习示意"，逐穴解剖校准未完成
3. **许可证限制**：AGPL-3.0 有传染性，网络服务也触发开源义务
4. **配穴太少**：只有消渴一个完整辨证配穴方案
5. **古籍覆盖不足**：只结构化了《针灸大成》主治条和《灵枢·经脉》篇，缺少《针灸甲乙经》《难经》《伤寒论》《千金要方》等核心典籍
6. **无 MCP 工具**：没有 agent-tools 类的工具注册
7. **无六工具交互**：没有针/灸/砭/指/刮/罐的工具演示
8. **无疼痛教学**：没有症状→穴位的关联映射

## 七、对项目的可复用价值

| 我们需要的 | meridian-atlas 提供 | 复用方式 |
|---|---|---|
| 穴位国标编码 | ✅ 362穴+51奇穴 | 直接复用 `national-standard.json` |
| 结构化定位 | ✅ 6138行 | 直接复用 `standard-location-facts.json` |
| 古籍主治 | ✅ 逐条溯源 | 直接复用 `primary-indication-scan.json` |
| 穴序歌诀 | ✅ 十四经歌 | 直接复用 `classics.ts` |
| 经脉循行 | ✅ 分段叙述 | 直接复用 `jingmai.ts` |
| 络脉/奇经八脉 | ✅ 原文摘录 | 直接复用 `luo-data.ts` + `vessel-points.ts` |
| 穴位拼音 | ✅ 5453行 | 直接复用 `point-pronunciation.json` |
| 奇穴数据 | ✅ 51穴 | 直接复用 `extra-points.ts` |
| 穴位 3D 坐标 | ⚠️ 学习示意 | 可参考，但需基于 tcm-3d 坐标校准 |
| 3D 人体模型 | ❌ 太粗糙 | 不复用，用 tcm-3d 的 BodyParts3D |
| MCP 工具框架 | ❌ 无 | 不复用，用 tcm-3d 的 agent-tools |
| 六工具交互 | ❌ 无 | 不复用，用 tcm-3d 的 instruments |

**许可证注意**：AGPL-3.0 有传染性。如果本项目计划商用且闭源，**不能直接复制 meridian-atlas 的代码**，但可以：
1. 参考其数据结构设计，自行从国标 PDF 和古籍原文中抽取数据
2. 引用其公开的数据文件（事实、古籍原文不受 AGPL 约束）
3. 或者本项目也开源（AGPL 或更宽松许可）

**结论**：meridian-atlas 是本项目的**知识层蓝本**——它的数据分层架构和结构化设计直接指导我们的数据库 schema。其数据文件可以直接引用（事实不受版权约束），但代码不能直接复制（AGPL 传染性）。
