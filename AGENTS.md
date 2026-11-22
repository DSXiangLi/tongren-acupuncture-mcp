# AGENTS.md — 中医针灸穴位 MCP App

## 项目概述

一个 MCP App，用户在 3D 人体模型上点击穴位/经络学习针灸，支持自然语言提问和古籍阅读。核心是空间学习——3D 人体全屏为主体，信息以浮层依附于选中穴位。

## 技术选型

| 组件 | 选型 |
|---|---|
| MCP Server | TypeScript (Node.js + tsx) |
| App 前端 | React + Three.js（原生） |
| 3D 模型 | BodyParts3D 4.0（CC BY 4.0） |
| 固定数据 | SQLite（sql.js / WASM，穴位坐标/经络/解剖等结构化事实） |
| 知识库 | 纯 Markdown wiki（LLM 编译式，无向量库） |
| 构建 | Vite + vite-plugin-singlefile |
| 许可证 | MIT |

## 项目结构

```
tcm-acupuncture-app/
├── AGENTS.md                      ← 本文件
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
│   ├── bottom-bar.tsx             # 底部工具栏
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
│   ├── tcm.db                     # SQLite 固定数据
│   └── models/                    # 3D 模型（body-*.bin，从 tcm-3d 复制）
├── scripts/                       # 数据迁移/编译脚本
│   ├── migrate-points.ts
│   ├── migrate-meridians.ts
│   ├── migrate-all.ts
│   ├── fetch-classics.ts
│   ├── compile-wiki.ts
│   └── build-index.ts
├── mcp-app.html                   # 构建产物（vite-plugin-singlefile）
├── vite.config.ts
├── package.json
└── tsconfig.json
```

## 关键设计决策

1. **3D 全屏为主体**，卡片/古籍都是浮层
2. **知识库是 Markdown wiki**，不是数据库——参考 Karpathy LLM Wiki + OpenKB
3. **固定数据用 SQLite**，知识库用 wiki 文件——两者分离（SQLite 存坐标/编码，wiki 存原理/推理链）
4. **搜索用 grep + INDEX.md**，不用向量库
5. **LLM 编译知识**（导入时写 wiki），不只是检索（查询时读 wiki）
6. **原理层是核心**：`wiki/principles/` 页面承载"为什么"的推理链
7. **古籍抽屉不自动打开**，用户点「古籍」按钮才滑入，打开后自动跟随
8. **标注卡空间跟随**：浮在选中穴位旁边，旋转人体时卡片跟随移动
9. **三层交互**：UI2UI（callServerTool 直接更新）、UI→AI（updateModelContext）、AI→UI（ontoolinput）

## 数据来源

| 数据 | 来源 | 许可证 |
|---|---|---|
| 3D 人体模型 | tcm-3d `public/models/`（BodyParts3D 4.0） | CC BY 4.0 |
| 穴位 3D 坐标 | tcm-3d `app/teaching-points.json` | MIT |
| 穴位国标编码 | meridian-atlas `lib/national-standard.json` | 事实（不受 AGPL 约束） |
| 结构化定位 | meridian-atlas `lib/standard-location-facts.json` | 事实 |
| 古籍主治 | meridian-atlas `lib/primary-indication-scan.json` | 事实 |
| 经脉循行 | meridian-atlas `lib/jingmai.ts` | 事实 |
| 络脉/奇经 | meridian-atlas `lib/luo-data.ts` + `vessel-points.ts` | 事实 |
| 神经节段 | vAcuGene GitHub | MIT |
| 古籍原文 | Wikisource / ctext.org | 公有领域 |

**许可证注意**：meridian-atlas 是 AGPL-3.0，不复制其代码，只引用公开事实数据。tcm-3d 是 MIT，可直接复用代码。

## 开发规范

- TypeScript 严格模式
- Server 用 tsx 运行（开发时热重载）
- 前端用 Vite + vite-plugin-singlefile 打包为单 HTML
- SQLite 用 sql.js（WASM，无原生编译依赖）
- 古籍原文不可变（sources/ 目录一旦写入不修改）
- wiki/ 页面可由 LLM 编译和人工编辑，用 git 版本管理
- 不引入向量数据库、不引入 ORM、不引入 Redux

## 参考资源

- MCP Apps SDK: `@modelcontextprotocol/ext-apps` 2.x（已 clone 到 /tmp/mcp-ext-apps）
- tcm-3d 源码: `docs/source/tcm-3d/`
- meridian-atlas 源码: `docs/source/meridian-atlas/`
- 设计文档: `docs/design/00-总览.md` 到 `08-数据编译.md`
- 全屏与排查: `docs/MCP-App全屏展示与排查指南.md`（displayMode 协议、四级降级、宿主权限链、排查四步）
