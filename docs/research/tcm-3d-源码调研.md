# tcm-3d 源码深度调研报告

> 仓库来源：https://github.com/JICio/tcm-3d （MIT 代码 / CC BY 4.0 数据）
> 本地路径：`docs/source/tcm-3d/`
> 调研日期：2026-11-05

## 一、项目定位

tcm-3d 是一个由"王斗提需求 + GPT-6 Codex 协作实现"的开源项目，目标是在浏览器中提供可交互的 3D 中医针灸教学人体。它不是从零建模，而是在 **ashemag/human-atlas**（最成熟的 Web 解剖浏览器，MIT）基础上二次开发，叠加了穴位覆盖层、六种中医工具交互、皮肤接触反馈和疼痛关联教学。

在线 Demo：https://tcm.jic.io/3d/

## 二、技术架构

### 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 框架 | React + Next.js + Vite | 页式路由，Vite 构建 |
| 3D 引擎 | Three.js（原生，非 R3F） | 直接操作 Scene/Mesh/Material |
| 模型格式 | 自定义二进制分块（.bin + .gz） | 15 个 body-N.bin 文件，按解剖系统分组 |
| 模型源 | BodyParts3D 4.0 | 2234 个网格，15 个显示系统，CC BY 4.0 |
| 状态管理 | React useState + useRef | 无 Redux，状态在 page.tsx 中集中管理 |
| 部署 | Vercel 静态站点 | `npm run build` → `dist/` |

### 目录结构

```
tcm-3d/
├── app/
│   ├── scene.tsx              # 核心 3D 场景（186行），Three.js 原生渲染
│   ├── anatomy.ts             # 解剖系统定义（15系统）+ Atlas 类型
│   ├── teaching.ts            # 穴位/工具/区域/系统中文映射的数据中枢
│   ├── teaching-overlay.ts    # 穴位点标记 + 工具接触 + 经络线渲染（113行）
│   ├── teaching-points.json   # 362穴 × 670实例的 3D 坐标数据（11257行）
│   ├── meridians.json         # 14 经脉定义（颜色/名称/路径点）
│   ├── meridian-surface.json  # 预计算的皮肤三角面索引 + 26条显示路径
│   ├── instruments.ts         # 六种工具的 3D 几何（256行，针/灸/砭/指/刮/罐）
│   ├── pain-relations.ts      # 4 个疼痛教学案例（头/颈/腰/膝）
│   ├── pain-overlay.ts        # 疼痛标记渲染
│   ├── agent-tools.ts         # MCP 工具注册（find_anatomy / inspect_anatomical_structure）
│   ├── teaching-skin.ts       # 皮肤形变（会阴区平滑处理）
│   ├── tool-drag.ts           # 工具拖动交互
│   ├── surface-tool-input.ts  # 表面输入处理
│   ├── pointer-tap.ts        # 点击拾取
│   ├── explosion-layout.ts   # 爆炸视图布局
│   ├── model-download.ts     # 模型加载（gzip 解压）
│   └── page.tsx              # 主页面（UI + 状态）
├── data/
│   └── legacy-meridians.mjs  # 旧铜人种子数据（14经 × 穴名 + 路径坐标）
├── scripts/
│   ├── expand-meridians.mjs  # 从种子扩展为全量目录
│   ├── bake-meridian-surface.mjs  # 预计算皮肤投影
│   ├── convert-anatomy.py    # BodyParts3D OBJ → 二进制分块
│   ├── compress-models.mjs   # 模型压缩
│   └── validate-*.mjs        # 验证脚本
├── public/models/
│   ├── atlas.json            # 解剖图谱元数据（1.3MB，2234 part 定义）
│   ├── body-0.bin ~ body-14.bin  # 15 个系统几何数据（~90MB）
│   └── *.bin.gz              # gzip 压缩版（~2MB/个）
└── docs/
    ├── MAKING-OF.md          # 开发过程记录
    └── INTRODUCTION.en.md    # 英文介绍
```

## 三、核心模块详解

### 3.1 解剖模型层（anatomy.ts + scene.tsx）

**15 个解剖系统**（`SystemId`）：
骨骼、肌肉、心脏、感觉器官、动脉、静脉、神经、呼吸、消化、泌尿、淋巴、内分泌、生殖、皮肤、结缔组织。

**数据结构**：
```typescript
interface Part {
  id: string;        // FMA ID
  name: string;      // 结构名
  conceptId: string; // 归属概念
  system: SystemId;  // 系统
  chunk: number;     // 二进制块索引
  positions/normals/indices: number; // 偏移量
  bounds: [number[], number[]];      // 包围盒
}
interface Atlas {
  parts: Part[];     // 2234 个网格
  concepts: Concept[]; // 3432 个命名概念
  chunks: {url, bytes}[]; // 15 个 .bin 文件
  triangles: number; // 2,288,268 三角形
}
```

**渲染策略**：
- GPU 纹理批渲染：用 DataTexture 存储每个 part 的选中状态，在 shader 中实现高亮
- 按系统分组渲染，支持系统级 visible/hidden 切换
- 爆炸视图：`createExplosionLayout` 按系统沿 Y 轴偏移
- 相机：PerspectiveCamera 34° FOV，OrbitControls 阻尼旋转

**性能**：228 万三角形在浏览器中流畅运行，靠的是：
1. 合并几何体（`mergeGeometries`）
2. 系统级批渲染（一个 system 一个 draw call）
3. GPU 纹理选择（不用每次重建材质）
4. gzip 传输（90MB → ~30MB 传输量）

### 3.2 穴位数据层（teaching.ts + teaching-points.json）

**数据结构**（`TeachingPoint`）：
```typescript
{
  code: "LU1",              // 国标编码
  name: "中府",             // 中文名
  pinyin: "Zhongfu",        // 拼音
  meridian: "手太阴肺经",    // 经络中文名
  meridianId: "LU",         // 经络代码
  position: [x, y, z],     // 3D 坐标（吸附皮肤后）
  normal: [x, y, z],       // 法向量（穴位朝向）
  region: "abdomen",       // 区域分类
  midline: false,          // 是否正中线（决定单/双侧）
  reviewed: false,         // ⚠️ 是否专业审核（全部 false）
  generated: true,         // 是否算法生成
  source: "https://...",   // 国标来源 URL
  positionProvenance: "...", // 坐标来源说明
  originalPosition: [x, y, z] // 原始种子坐标
}
```

**坐标生成方式**：
1. 旧铜人种子（`legacy-meridians.mjs`）提供初始 XYZ
2. `expand-meridians.mjs` 扩展为全量 362 穴
3. 运行时射线投射吸附皮肤表面（`teaching-overlay.ts` 中的 raycaster）
4. 记录吸附后的三角面和法向量

**穴位覆盖**：362 经穴 × 双侧/中线 = 670 个体表实例。龈交（GV28，口内）不显示体表标记。

### 3.3 工具交互层（instruments.ts + teaching-overlay.ts + tool-drag.ts）

**六种工具**：针（needle）、灸（moxa）、砭石（stone）、指压（finger）、刮痧（scraper）、火罐（cup）。

每种工具用 Three.js 基础几何体（Cylinder/Sphere/Cone/Torus）程序化构建，不加载外部模型。例如针 = 圆锥针尖 + 圆柱针身 + 圆柱针柄 + 24 个 Torus 缠绕线。

**交互逻辑**：
1. 工具根节点定位在皮肤接触点，局部 +Z 轴朝外
2. `tool-drag.ts` 实现拖动：抓取偏移 → 沿皮肤移动 → 离开轮廓时停在最后有效位置
3. 接近穴位时吸附（`snapTarget`，阈值 0.018m）
4. 每种工具有独立的视觉效果：针刺压陷、灸温热光圈、刮痧轨迹（128 个 CircleGeometry 粒子）、火罐吸附隆起

**皮肤反馈**（shader 效果）：
- 压放形变（deform uniform）
- 温热范围（moxa 的暖色光圈）
- 刮拭色痕（trail 粒子）
- 杯口负压形变

### 3.4 经络走向（meridians.json + meridian-surface.json）

**预计算流程**：
1. `legacy-meridians.mjs` 提供每经的穴位序列和路径坐标点
2. `bake-meridian-surface.mjs` 将路径点投影到皮肤三角面
3. 生成 `meridian-surface.json`（26 条左右/中线显示路径）
4. 页面加载时直接复用，不做运行时投影

**渲染**：按穴序分段连线，在分支跳转或投射失败处断开。不代表完整传统循行或深部路线。

### 3.5 疼痛教学（pain-relations.ts + pain-panel.tsx）

**4 个教学案例**：

| 症状 | 局部穴 | 远端穴 | 来源 |
|---|---|---|---|
| 头痛 | — | LI4（合谷） | MSK 患者教育 |
| 颈痛 | GB20（风池） | SI3, TE5, BL60 | BMJ 慢性颈痛 RCT |
| 腰痛 | BL23（肾俞） | BL40, BL60, GB34, KI3 | 慢性腰痛 RCT |
| 膝痛 | ST35, ST36, SP9, GB34 | BL60, SP6, KI3 | 膝骨关节炎 RCT |

**交互**：红色痛处 + 金色局部穴 + 蓝色远端穴。工具移动后原痛处保持。区域匹配用粗略坐标判断（`matchPainRegion`），不是症状诊断。

### 3.6 MCP 工具雏形（agent-tools.ts）

**已注册两个 MCP 工具**：
```typescript
// 通过 document.modelContext.registerTool 注册
1. find_anatomy(query: string)
   → 在 atlas.concepts 中模糊匹配，返回 {id, name, pieces}

2. inspect_anatomical_structure(id: string)
   → 选中 3D 结构并打开详情面板
```

**关键代码**：
```typescript
export function registerAtlasTools(atlas: Atlas, inspect: (concept: Concept) => void) {
  const context = (document as Document & {modelContext?: ...}).modelContext;
  if (!context?.registerTool) return; // 浏览器不支持时降级
  // 注册工具，返回清理函数
}
```

这是 MCP App 模式的最小可行实现——通过 `document.modelContext` 注册工具，让 AI agent 可以调用浏览器中的 3D 交互。但目前只覆盖了解剖结构查找，**没有穴位查询、经络查询、症状关联等工具**。

### 3.7 穴位定位数据（teaching.ts 中的 LOCATION）

只有 8 个穴位有完整的国标定位文字（ST36, LI4, PC6, GB21, CV12, BL23, BL40, KI1），其余 354 穴只有 3D 坐标，没有文字定位。这是相比 meridian-atlas 的最大短板。

## 四、数据资产清单

| 资产 | 文件 | 大小 | 可复用性 |
|---|---|---|---|
| 3D 人体模型 | `public/models/body-*.bin` | 90MB | ⭐⭐⭐ 高，BodyParts3D 4.0 CC BY 4.0 |
| 解剖图谱元数据 | `public/models/atlas.json` | 1.3MB | ⭐⭐⭐ 高，2234 part 定义 |
| 穴位 3D 坐标 | `app/teaching-points.json` | ~600KB | ⭐⭐ 中，坐标未审核 |
| 经络走向 | `app/meridians.json` + `meridian-surface.json` | ~500KB | ⭐⭐ 中，预计算皮肤投影 |
| 旧铜人种子 | `data/legacy-meridians.mjs` | 14KB | ⭐ 低，已被扩展数据替代 |
| 六工具几何 | `app/instruments.ts` | 256行 | ⭐⭐ 中，程序化几何 |
| 疼痛案例 | `app/pain-relations.ts` | ~40行 | ⭐ 低，只有4例 |
| MCP 工具框架 | `app/agent-tools.ts` | 13行 | ⭐⭐⭐ 高，可扩展 |
| 模型转换脚本 | `scripts/convert-anatomy.py` | — | ⭐⭐ 中，OBJ→bin |

## 五、优势与不足

### 优势

1. **3D 解剖精度高**：BodyParts3D 4.0 是基于 2mm MRI 的成人男性参考解剖，15 个系统分层，228 万三角形，远优于 meridian-atlas 的 MakeHuman 简化模型
2. **交互能力最强**：六种中医工具拖动 + 皮肤形变反馈 + 爆炸视图 + 系统级显隐，是目前最丰富的针灸 3D 交互
3. **MCP 工具雏形**：已有 `document.modelContext.registerTool` 的注册框架，可以直接扩展
4. **许可证友好**：MIT 代码 + CC BY 4.0 数据，可商用
5. **模型处理完善**：OBJ→bin 转换、gzip 压缩、分块加载、GPU 纹理批渲染，工程成熟度高
6. **可部署**：纯静态站点，`npm run build` 即可

### 不足

1. **知识层极薄**：362 穴只有 3D 坐标，没有定位文字、主治、古籍原文、穴类、配穴。8 个有定位文字的穴位是硬编码
2. **古籍内容为零**：没有任何《针灸大成》《灵枢》等古籍原文
3. **穴类/理论缺失**：没有五输穴、原穴、络穴、八脉交会穴的分类
4. **配穴/辨证缺失**：只有 4 个疼痛案例，没有系统的辨证配穴
5. **穴位坐标未审核**：全部 `reviewed: false`，坐标来自旧铜人种子 + 皮肤吸附
6. **经络走向简化**：只有体表分段连线，没有体内分支、络脉、经别
7. **无后端/数据库**：所有数据在前端 JSON/TS 中，无法做复杂查询
8. **中英文混杂**：部分系统名是英文，穴位只有中文

## 六、对项目的可复用价值

| 我们需要的 | tcm-3d 提供 | 复用方式 |
|---|---|---|
| 精准 3D 人体 | ✅ BodyParts3D 15系统 | 直接复用 `public/models/` |
| 穴位 3D 坐标 | ✅ 362穴 670实例 | 复用 `teaching-points.json`，但需校准 |
| 六工具交互 | ✅ 完整实现 | 参考或移植 `instruments.ts` + `tool-drag.ts` |
| 3D 渲染引擎 | ✅ Three.js 原生 | 复用 `scene.tsx` 架构 |
| MCP 工具框架 | ✅ 雏形 | 扩展 `agent-tools.ts` |
| 穴位知识内容 | ❌ 几乎没有 | 从 meridian-atlas 迁移 |
| 古籍原文 | ❌ 没有 | 需独立收集 |
| 辨证配穴 | ❌ 只有4例 | 需独立建设 |

**结论**：tcm-3d 是本项目最佳的技术底座（3D 渲染 + 交互 + MCP 框架），但知识层需要完全从 meridian-atlas 和其他来源重建。
