# AGENTS.md — 中医针灸穴位 MCP App

## 项目概述

一个 MCP App，用户在 3D 人体模型上点击穴位/经络学习针灸，支持自然语言提问和古籍阅读。核心是空间学习——3D 人体全屏为主体，信息以浮层依附于选中穴位。

## 仓库结构与运行形态

只有一个主干 `main`。曾经试过「main 只放用户内容、dev 放开发者内容」，2026-11-27 放弃：
双分支同步成本高于收益，而且很容易把用户资产（`skills/`）误判成开发者材料移走。

- `README.md` 面向使用者（功能 / 安装 / 数据来源与许可）；`docs/`、`scripts/`、`tests/`、`ref/`、
  本文件是开发者材料。两者靠**目录职责**区分，不再靠分支裁剪。
- 用户侧资产必须留在根目录：`media/`（README 演示图）、`skills/`（装到用户 AI 的技能）、
  `host/`（降级预览宿主）、`start-demo.sh`。
- **主要形态是 MCP App**：装进支持 MCP App 的客户端，3D 界面出现在对话里。
- `host/` 是**降级通道**：客户端不支持 MCP App 时，本机起预览宿主，用浏览器看同一份界面。
  它不改变产品形态，也不该被写成主用法。
- `./start-demo.sh` 起这个降级通道：按需 `build:app` + 构建 `host/dist`，再起
  `server/main.ts`(3001) + `host/serve.ts`(8080/8081)。**不要**指向 `/tmp/mcp-ext-apps` 这类外部路径。
- `host/` 复用根目录依赖（express/cors/ext-apps/vite/tsx 都在），**不需要**在 `host/` 里单独
  `npm install`；构建走 `node_modules/.bin/vite` + `INPUT=<html>`。

## 技术选型

| 组件 | 选型 |
|---|---|
| MCP Server | TypeScript (Node.js + tsx) |
| App 前端 | React + Three.js（原生） |
| 3D 模型 | BodyParts3D 4.0（CC BY 4.0） |
| 固定数据 | SQLite（sql.js / WASM，穴位坐标/经络/解剖等结构化事实） |
| 知识库 | **SQLite 为唯一事实源**（古籍/主治/配穴/病候均已入库）；wiki 仅保留穴位页与经络页作为长文叙述 |
| 构建 | Vite + vite-plugin-singlefile |
| 许可证 | MIT |

## 项目结构

```
tcm-acupuncture-app/
├── AGENTS.md                      ← 本文件
├── README.md                      # 使用者视角：功能 / 安装 / 数据来源
├── skills/                        # 两个 agent 技能（装到用户 AI 侧）
│   ├── tcm-data-entry/            # 加数据：7 步入库流程 + schema/迁移模板
│   └── tcm-guided-learning/       # 教学行为：四场景 + 可选客户端提示词
├── host/                          # 本机预览宿主（客户端不支持 MCP App 时用）
│   ├── index.html                 # 单 App 渲染器：进页面即开 App，只铺 3D 界面
│   │                              #   ?tool=show_point&args={"point_code":"LI4"} 可指定挂载工具
│   │                              #   （复现「视图由展示工具自己创建」的真宿主时序，测试 [0] 用它）
│   ├── demo.html                  # 对话演示宿主：左对话 / 右 App 在被调用时才挂载
│   └── src/demo-script.ts         # 演示会话脚本（台词回放，工具调用是真协议）
├── media/                         # README 演示 GIF（scripts/record-readme-gifs.ts 生成）+ 项目 logo 与封面
├── docs/
│   ├── design/                    # 设计文档（9 份模块文档）
│   │   ├── 00-总览.md             # 项目定位、模块关系、实施顺序
│   │   ├── 01-MCP-Server.md       # 工具/资源注册、协议流
│   │   ├── 02-3D前端.md           # BodyViewer3D、穴位标记、六工具
│   │   ├── 03-浮层UI.md           # 标注卡、工具栏、对话浮层
│   │   ├── 04-联动引擎.md         # 六种联动事件、防循环
│   │   ├── 05-古籍抽屉.md         # Markdown渲染、锚点、AI注释
│   │   ├── 06-知识库.md           # Wiki结构、页面模板、搜索
│   │   ├── 07-固定数据.md         # SQLite schema、迁移
│   │   ├── 08-数据编译.md         # 源项目迁移、古籍导入、LLM编译
│   │   └── archive/               # 历史版本
│   ├── research/                  # 调研报告
│   │   ├── tcm-3d-源码调研.md
│   │   ├── meridian-atlas-源码调研.md
│   │   └── 下一步-补充经典数据建议.md
│   └── source/                    # 开源参考项目（已 clone）
│       ├── tcm-3d/                # 技术底座（MIT + CC BY 4.0）
│       └── meridian-atlas/        # 知识蓝本（AGPL-3.0）
├── server/                        # MCP Server（已实现）
│   ├── server.ts                  # 工具/资源注册
│   ├── main.ts                    # 启动入口
│   ├── db.ts                      # SQLite 查询层（sql.js）
│   ├── wiki-reader.ts             # Wiki 文件读取 + grep
│   └── paths.ts                   # cwd 无关路径解析
├── src/                           # App 前端（已实现）
│   ├── mcp-app.tsx                # 入口（useApp hook）
│   ├── body-viewer-3d.tsx         # 3D 渲染（移植 tcm-3d）
│   ├── model-loader.ts            # 3D 模型分块加载
│   ├── anatomy.ts                 # 解剖系统定义
│   ├── teaching-overlay.tsx       # 穴位/经络覆盖层
│   ├── callout-layer.tsx          # 标注卡浮层
│   ├── point-callout.tsx          # 单张标注卡
│   ├── book-drawer.tsx            # 古籍抽屉
│   ├── markdown-renderer.ts       # Markdown 渲染
│   ├── linkage-engine.ts          # 联动引擎
│   ├── bottom-bar.tsx             # 底部入口（穴位 / 经络 / 浏览 / 自测 / 典籍 / 提问，带图标）
│   ├── icons.tsx                  # 底栏图标（内联 SVG，不引图标库）
│   ├── dock.ts                    # 浮层停靠算法（详情卡与名牌共用，保证不压穴位）
│   ├── name-tag-layer.tsx         # DOM 名牌层（hover / 循行当前穴 / 起止，停靠 + 引线）
│   ├── browse-panel.tsx           # 浏览抽屉（症状 / 部位 / 经络 / 穴位 四视角）
│   ├── meridian-scroll.tsx        # 经络卡（横版经卷：时辰/表里/病候/穴序）
│   ├── relations.ts               # 关系图类型（由 scripts/compile-relations.ts 生成）
│   └── dialog-float.tsx           # 对话浮层
├── wiki/                          # 知识库（纯 Markdown）
│   ├── AGENTS.md                  # LLM 维护 wiki 的规则
│   ├── INDEX.md                   # 全量索引
│   ├── points/                    # 穴位页面（420）
│   ├── meridians/                 # 经络页面（14）
│   ├── categories/                # 穴类页面（9）
│   ├── principles/                # 配穴原理页面（★核心）
│   ├── symptoms/                  # 症状页面
│   ├── anatomy/                   # 解剖区域页面
│   ├── classics/                  # 古籍编译页面
│   ├── sources/                   # 古籍原文（不可变）
│   └── explorations/              # AI 分析记录
├── data/
│   ├── tcm.db                     # SQLite 固定数据（事实源）
│   ├── relations.json             # 关系图（编译产物，data://relations）
│   ├── regions.json               # 9 区归一（区域过滤）
│   ├── books/                     # 古籍全文（6 部 52 卷，按卷切分 + manifest.json）
│   └── models/                    # 3D 模型（body-*.bin，从 tcm-3d 复制）
├── ref/jicheng/book/              # 笈成古籍全文（不入库，CC0；见 ref/MANIFEST.md）
├── scripts/                       # 数据迁移/抽取脚本
│   ├── lib/chinese.ts             # **繁简唯一入口**（opencc-js）
│   ├── lib/point-match.ts         # 穴名解析（正名/别名/唯一后缀/歧义）
│   ├── migrate-all.ts             # 基础结构（穴位/经络/络脉/解剖/配伍）
│   ├── migrate-b2.ts              # 抽取管线（主治/别名/刺灸/配穴/多书条文/病候/检索键）
│   ├── migrate-books.ts           # 古籍全文切卷
│   ├── migrate-search-index.ts    # 检索列 + char_simp 单字繁简表
│   ├── migrate-duplicates.ts      # 重复穴位登记（不删行）
│   ├── compile-relations.ts       # 关系图编译
│   ├── snap-meridian-surface.ts  # 经络路径 + 穴位/奇穴重投影到体表（写 normals）
│   ├── bridge-meridian-gaps.ts   # 桥接 0.03–0.12m 意外小断点（贴肤插值；大断点保留）
│   ├── bridge-meridian-front.ts  # 前腹 0.12–0.6m 大断点：皮肤网格最短路/直线贴肤兜底
│   ├── measure-skin-distance.ts  # 经络离肤距离复测（只读）
│   ├── lib/skin-surface.ts       # 皮肤/渲染体表三角面 + 最近点/前向射线查询
│   └── audit-data.ts              # 数据覆盖审计（38 项）
│   ├── audit-facts.ts             # 数据事实核验（48 条断言：回源/交叉/一致/语义）
│   ├── repair-facts.ts            # 按核验结论幂等修数据（--dry 预演）
│   ├── audit-point-coords.ts      # 显示坐标 vs 参考坐标（覆盖/串侧/贴肤/偏移）
│   ├── audit-ui-binding.ts        # UI↔数据联动静态审计（字段闭合/硬编码/计数一致）
│   └── audit-skill.ts             # 技能层静态审计（工具名/拼写/引用文件/npm 脚本/frontmatter）
│   ├── record-readme-gifs.ts      # README 演示 GIF 录制（真实 MCP + 真实点击；含小黄鸭遮挡层）
│   ├── extract-duck-sprite.py     # 遮挡贴图：原图缩放到 512px；原图缺失时从成片反解 → media/assets/duck-sprite.png
│   └── gen-duck-shorts.ts         # 遮挡贴图回退版（SVG → 透明 PNG media/assets/duck-shorts.png）
├── mcp-app.html                   # 构建产物（vite-plugin-singlefile）
├── vite.config.ts
├── package.json
└── tsconfig.json
```

## 常用命令

```bash
npm run dev          # MCP 服务端（热重载）+ 前端增量构建
npm run build        # 前端单文件 + 服务端类型检查
npm run test:ui      # 端到端：真实 MCP 协议 + 真实鼠标点击（Playwright）
npm run test:e2e     # 协议层端到端（工具/资源返回）
npm run audit        # 数据完备度审计（覆盖率够不够）
npm run audit:facts  # 数据事实核验（值对不对，must 失败即退出 1）
npm run audit:ui     # UI↔数据联动静态审计（字段闭合/硬编码/计数一致）
npm run audit:tools  # 工具接线审计（展示型/查询型 meta、tool-result 回放表、参数形状判据）
npm run audit:skill  # 技能层静态审计（工具名存在/拼写/引用文件/npm 脚本/frontmatter）
npm run audit:coords # 显示坐标审计（库坐标 vs 参考 / 贴肤 / 左右不串侧）
npm run audit:layout # 数据落位合规校验
npm run snap:meridian # 经络路径 + 穴位/奇穴重投影到当前体表（改模型/坐标后先跑这个）
npm run bridge:gaps  # 经络小断点贴肤桥接（改 meridian-surface 后跑，再 measure:skin）
npm run bridge:front # 前腹大断点按皮肤最短路桥接（任督/背侧支脉不处理）
npm run migrate      # 从源数据迁移到 data/tcm.db
npm run wiki         # 从数据库生成 wiki 页面 + lint
```

## 数据分层（改数据前必读）

| 层 | 位置 | 放什么 | 谁读 |
|---|---|---|---|
| L0 外部参考 | `ref/`（不入库） | 他人仓库、标准 PDF、历史摘录 | 只做比对 |
| L1 原文 | `data/books/`（6 部 52 卷，逐字繁体） | 整卷原文，不改一个字 | `data://books` / `data://book/{id}/{vol}` |
| L2 结构化 | `data/tcm.db` | 可查/可数/可排序的事实（带来源列） | 工具 + 资源 + 界面 |
| L3 关系 | `data/relations.json` + 关系表 | 穴-经、穴-条、穴-病等，必须有出处 | 界面关系 tab / AI |
| L4 叙述 | `wiki/` | 人读长文 + `INDEX.md` 目录 | 离线阅读 |

完整规范与判据：**`docs/design/22-数据分层与清理规范.md`**
落位校验：`npm run audit:layout`（10 条断言：书目/卷、wiki 无摘录、ref 登记、脚本有效、书 id 一致、运行时不引 AGPL、README 登记、经络路径贴肤）
经络几何：`data/models/meridian-surface.json` 顶点已贴皮肤并带 `normals`；改动后跑 `npm run measure:skin` 复核（量渲染体表，含阴毛层；med 应 ≈0）
显示坐标：3D 画的是 `meridian-surface.json.points` + `extra-surface.json`，不是 DB 原始坐标。
**穴位以同经、同侧经络路径为骨架重锚**（点-线 ≤5mm），参考坐标只作种子与报告；
定向提示：`data/models/point-normal-hints.json`（旧 tcm-3d 目标法线，只用于给投影法线定朝向）；
`npm run audit:coords` 对表：库坐标 362/362 与 teaching-points.json 逐位一致；显示层查点-线、贴肤、左右不串侧

## 关键设计决策

1. **3D 全屏为主体**，卡片/古籍都是浮层
2. **SQLite 是唯一事实源**：穴位/主治/刺灸/配穴/病名/古籍条文/病候/检索键全部入库；
   wiki 只保留「穴位页 / 经络页」这类长文叙述，不再作为知识主存储
3. **数据必须来自书或结构化开源项目，禁止 AI 造数据**：没有源就不做界面（无占位、无编造）
4. **检索靠落库的检索列 + char_simp 单字表**，不用向量库、不引 FTS（当前 LIKE 已够）
5. **繁简只有一个入口** `scripts/lib/chinese.ts`（opencc-js）；服务端不引 opencc，靠 `char_simp` 查表
6. **AI 访问分两层**：查询类走工具（search_points / query_point / get_combination …），
   阅读类走资源（`data://index` 导航 + `data://book/{bookId}/{vol}` 原文）
7. **古籍抽屉不自动打开**，用户点「古籍」按钮才滑入，打开后自动跟随
8. **标注卡空间跟随**：浮在选中穴位旁边，旋转人体时卡片跟随移动
9. **三层交互**：UI2UI（callServerTool 直接更新）、UI→AI（updateModelContext）、AI→UI（ontoolinput）
10. **默认只渲染皮肤，骨骼按需**：`data://model/integumentary` 先加载（约 1MB / 2 万三角形），
    `data://model/skeletal` 在用户点「骨骼」时才拉（6.6MB / 29 万三角形）；隐藏的骨骼不参与射线。
    首屏资源并行、二级数据（书目/条文/指南）后台加载；诊断入口 `window.__gpu` / `window.__perf`

## 数据来源

| 数据 | 来源 | 许可证 |
|---|---|---|
| 3D 人体模型 | tcm-3d `public/models/`（BodyParts3D 4.0） | CC BY 4.0 |
| 穴位 3D 坐标 | tcm-3d `app/teaching-points.json` | MIT |
| 穴位国标编码 | meridian-atlas `lib/national-standard.json` | 事实（不受 AGPL 约束） |
| 结构化定位 | meridian-atlas `lib/standard-location-facts.json` | 事实 |
| 现代主治 | WHO 2008（经 meridian-atlas `point-reference.json`，361 条带页码） | 事实引用 |
| 古籍条文 | 笈成《针灸大成/甲乙经/资生经/聚英》**1562 条** | CC0 |
| 古籍全文 | 同上 **6 部 52 卷 100.7 万字**（按卷切分，繁体原样） | CC0 |
| 经脉病候 | 《灵枢集注·经脉第十》12 经（是动/所生病原文） | CC0 |
| 络脉/奇经 | meridian-atlas `lib/luo-data.ts` + `vessel-points.ts`（15 条 / 6 脉 54 穴） | 事实 |
| 配穴方案 | 《针灸大成》卷九「治症總要」149 方 / 143 病名 | CC0 |
| 别名 | 《针灸甲乙经》卷三「一名X」83 条 / 65 穴 | CC0 |
| 刺灸法 | 《针灸甲乙经》卷三「刺入X分 / 灸X壮」249 穴 | CC0 |
| 神经节段 | **无可用源**（`innervation` 表 0 行，界面不显示） | — |

**许可证注意**：meridian-atlas 是 AGPL-3.0，不复制其代码，只引用公开事实数据。tcm-3d 是 MIT，可直接复用代码。

## 开发规范

- TypeScript 严格模式
- Server 用 tsx 运行（开发时热重载）
- 前端用 Vite + vite-plugin-singlefile 打包为单 HTML
- SQLite 用 sql.js（WASM，无原生编译依赖）
- 古籍原文只有一处：`data/books/`（逐字、按卷、不可改写）
- `wiki/` 是派生物：`points/`/`meridians/`/`categories/`/`INDEX.md` 由 `npm run wiki` 生成，禁止手改；只有 `principles/`、`symptoms/` 可手写
- 不引入向量数据库、不引入 ORM、不引入 Redux
- **每轮改动必须跑 `npm run test:ui`**（真实 MCP 协议 + 真鼠标 + 3D 内部快照断言），失败先修实现
- **改 UI 数据通路必须跑 `npm run audit:ui`**（10 条静态断言：资源↔类型↔赋值闭合、硬编码副本、计数一致）
- **新增/改名任何工具必须跑 `npm run audit:tools`**：展示型工具必须同时有
  ①`src/tool-shape.ts` 的 `RESULT_REPLAY` 一格 ②`applyToolInput` 一个 case，缺一条就是
  「宿主只推 tool-result 时静默失效」。它还自检参数形状判据（宽判据顺序错了会把 A 认成 B）
- **改数据必须跑 `npm run audit:facts`**（48 条事实断言，must 失败即非零退出）；
  它查的是「值对不对」，与 `npm run audit`（覆盖率够不够）分工不同
- **改模型或穴位/经络坐标必须跑 `npm run snap:meridian` + `npm run audit:coords`**：
  3D 显示的是贴肤投影层，换了简化模型后旧投影会脱皮/被皮肤剔除；`audit:coords` 查覆盖、
  左右不串侧、贴体表与偏移上限
- `clinical_guidelines` 没有「证型」列：`symptoms_signs` 是源表「症状及体征」，
  证型线索只在 `population`（「证见实证(胃火亢盛)」）。**不要把 symptoms_signs 当证型展示**
- 指南取穴解析（`scripts/lib/guideline-parse.ts`）的模糊匹配有硬约束：≥3 字、首尾字相同、
  候选唯一；症状/目的词在匹配前拦截。匹配原词存 `points_json[].src`，审计脚本据此复核
- **改完前端要验证「宿主拿到的是新包」**：App HTML 的 URI 带构建指纹
  （`ui://.../mcp-app.html?v=<mtime>`，见 `server/server.ts` 的 `APP_BUILD_ID`），
  指纹变了宿主才会重新拉取。但**会话内**的 MCP App 走的是会话启动时那个 stdio 进程，
  它加载的是当时的服务端代码 → 前端/资源改动要**新开一个会话**才能看到；
  浏览器预览（`http://localhost:8080`，由 `host/serve.ts` + `server/main.ts` 支撑）可以即时验证
- 数据脚本自带事实性验收（逐条回源比对），验收不过不写库
- 界面只做「库里已有数据」；缺数据的字段整行不渲染，不留占位

## 参考资源

- MCP Apps SDK: `@modelcontextprotocol/ext-apps` 2.x（已 clone 到 /tmp/mcp-ext-apps）
- tcm-3d 源码: `docs/source/tcm-3d/`
- meridian-atlas 源码: `docs/source/meridian-atlas/`
- 设计文档: `docs/design/00-总览.md` … `28-UI与数据联动核验方案.md`（29 份）；
  数据核验的维度定义与逐项判据在 27 号；UI↔数据联动的 55 项交互清单在 28 号
- 进度与实施记录: `docs/progress/`（含每轮真实数据与取舍）
- 全屏与排查: `docs/MCP-App全屏展示与排查指南.md`（displayMode 协议、四级降级、宿主权限链、排查四步）
