---
name: tcm-guided-learning
description: >-
  中医针灸穴位 MCP App 的引导式学习技能。当用户要设计或修改教学交互、创建学习场景、
  修复学习流程、改进 AI 教学行为、调整教学提示词或工具描述时使用。触发词：
  引导式学习、教学行为、学习场景、认穴、学经、从病找穴、复习测验、学习流程、
  交互审计、教学技能、针灸学习、教学提示词、工具描述。
---

# TCM 引导式学习技能

本技能面向 AI agent（开发者侧），用于设计和管理 MCP App 的教学行为。

## 定位

把 App 从「3D 字典」变成学习工具：AI 按「认穴 → 学经 → 从病找穴 → 复习」组织教学，
而不是一次性倒出数据。库内现有 420 穴 / 1562 条古籍 / 149 方 / 258 条指南。

## 教学行为从哪来（不做提示词注入）

**本项目没有服务端提示词注入**：`createServer()` 只传 `name` / `version`，没有 `instructions`
字段，`server/` 下也没有 `teaching-instructions.txt`。不存在「往服务端写提示词」这一步。

教学行为实际由三处决定：

| 通道 | 位置 | 管什么 |
|---|---|---|
| 工具描述 | `server/server.ts` 里每个 `registerAppTool` 的 `description` | AI 什么时候该调哪个工具（最直接的杠杆） |
| 上下文推送 | `src/mcp-app.tsx` 的 `selectionContext` / `updateModelContext` | AI 知道学生正在看哪个穴、哪条经、答了几题 |
| 本技能 | 本文件 + `references/` | AI 怎么把数据组织成「认穴→学经→从病找穴→复习」 |

`references/teaching-prompt.md` 是一份**可选的客户端侧文案**：客户端支持「自定义指令 / 项目指令」时，
用户可以自己把正文贴进去加强约束。那是用户在自己客户端里的设置，不改本项目代码，也不是必需步骤。

## 四个学习场景

### 场景 A：认穴

| | |
|---|---|
| 学生意图 | "合谷在哪" / "我想学合谷" / 身上某处不舒服 |
| AI 行为 | `search_points` → `query_point`（取数据）→ `show_point(point_code)`（挂载视图 + 选中该穴 + 开卡）→ 口述定位+主治+刺灸 → 建议"看同经下一穴"或"测一下" |
| 收束标志 | 学生知道穴在哪、治什么、凭什么（古籍/国标） |

### 场景 B：学一条经

| | |
|---|---|
| 学生意图 | "我想学肺经" / "肺经怎么走" |
| AI 行为 | `query_by_meridian`（取数据）→ `trace_meridian`（挂载视图 + 切到该经 + 循行动画）→ 口述循行+病候 → `start_quiz(topic="meridian", meridian_id="LU")` 出**第 1 题**（一次调用只出一题；学生点「下一题」由 App 沿同一条经继续，不必每答一题就重新调用）→ 答错揭晓 |
| 收束标志 | 学生能按走向说出穴位序列、知道是动/所生病 |

### 场景 C：从病找穴

| | |
|---|---|
| 学生意图 | "腰痛该扎哪" / "头痛取什么穴" |
| AI 行为 | 先问辨证 → `get_combination` 查古方 → `query_guideline` 查现代证据 → `highlight_points` 批量点亮 → 口述配穴原理 |
| 收束标志 | 学生记住一组穴和它的出处（古籍+现代指南） |

### 场景 D：复习

| | |
|---|---|
| 学生意图 | "考考我" / "复习一下" |
| AI 行为 | 根据上下文选池 → `start_quiz(topic=..., meridian_id=当前经 / codes=刚看过的穴)` 出**第 1 题** → 后续「下一题」由 App 保持同一题型、按题目穴所属经络继续（一次调用 = 一题，别连着调）→ 答错后 `show_point(point_code=目标穴)` 揭晓+解释 → 口述"为什么是这个穴" |
| 收束标志 | 答对率提升、错题被纠正 |

详细交互设计见 `references/learning-scenarios.md`。

## 上下文协议

App 前端通过 `app.updateModelContext` 向 AI 推送当前状态，AI 据此判断学生在学什么：

| 上下文字段 | 来源 | AI 怎么用 |
|---|---|---|
| 选中穴位 code | `linkage-engine` point_selected | 知道学生在看哪个穴，回答时聚焦 |
| 当前经络 id | 经络卡 / 浏览面板 | 判断学生在学哪条经，自测出该经的题 |
| 浏览范围 | `scopeCodes` / `scopeSymptom` | 知道学生在看哪类穴/哪个病 |
| 自测进度 | 上下文文本「自测中：已答 N 题，答对 M。」 | 知道学生答了几题、错得多不多（题目与题型不在上下文里，别猜） |

上下文在状态变化时 debounce 约 250ms 推送，不要只在发送时推一次（当前实现是**对话浮层打开时**才推）。

## 工具调用规范（读与展示分离）

规则：**查询与展示是两套工具，不许用参数混着来。**

原因（宿主机制，踩过两次）：工具定义里带 `_meta.ui.resourceUri`，宿主会为**每一次调用**
新开一个 App 视图——不是「这次要不要显示」，而是「这个工具一调就开窗」。所以任何
「查询 + `present` 可选展示」的设计，在真宿主上都会变成「查一次弹一个窗口」，
且后弹的那个没选中任何穴位，学生看到的就是「AI 说指了，屏幕没反应」。
（2026-12-01 用户实测：问「合谷在哪里」时弹出两个 3D 窗口，合谷没点亮。）

- **纯查询型**（返回数据给 AI 用，绝不碰界面）：`search_points`、`query_point`、
  `query_by_meridian`、`query_by_category`、`query_by_region`、`get_classic_text`、
  `get_combination`、`query_guideline`。**它们没有 `present` 参数**，别试着传。
- **展示型**（调用即挂载/驱动视图）：`open_acupuncture_app`、`show_point`、
  `highlight_points`、`trace_meridian`、`open_book`、`answer_question`、`start_quiz`、
  `write_analysis_cards`
  每个展示型工具都同时接了两条投递通道（tool-input 与 tool-result）。这是项目内部实现，
  对学生不可见，但意味着：**「我已经调了工具」不等于「学生屏幕上有变化」**。口述前先确认
  工具真的把数据带上了（`points` / `meridian_id` / `book_id` 等结构化字段别省），
  空参调用等于让 App 无从联动。
- **`show_point(point_code, mode?)`**：指认单个穴位——选中 + 开详情卡；`mode="expanded"`
  直接展开全卡（默认 `compact` 小卡）
- `answer_question` 是 AI 回答回填工具，把结构化字段（points/meridians）联动到 3D
- `start_quiz` 用 `topic`（meridian / category / location）选题型，用 `meridian_id` 或 `codes` 限定题池。
  **「学完哪条经就测哪条经」必须传 `meridian_id`**；不传就是全库随机，不是当前上下文。
  题型按训练目标选：练手上有位置感用 `location`（在 3D 上点）、练归经记忆用 `meridian`、
  练穴类（五输/原/络/郄…）用 `category`。**一次调用只出 1 题**：学生点「下一题」时
  App 会保持同一题型、沿题目穴所属经络继续出题，不需要你再调一次工具。
  学生也能在答题条上直接切定位 / 归经 / 穴类（本地出题，不经过 AI）——出题后别再假定只有定位题
- `query_by_category` / `query_by_region`：按穴类 / 身体部位取穴（同类穴对比、只看某个部位）
- `get_classic_text` / `open_book`：按穴取多书条文（只读）/ 打开整卷原文（拉出阅读器）
- `open_acupuncture_app`：打开或聚焦 App 本体（学生说"打开模型"时用；其它展示型工具也能把它带出来）
- `write_analysis_cards`：AI 分析卡片（非教学主路径）

## 怎么改教学行为

1. 改工具描述：编辑 `server/server.ts` 里对应工具的 `description` 字段（最有效）
2. 改上下文推送：编辑 `src/mcp-app.tsx` 的 `selectionContext` / `updateModelContext` 逻辑
3. 改引导流程：编辑本文件的四个场景，或 `references/learning-scenarios.md`
4. 验收：`npm run test:ui`（真实 MCP 协议 + 3D 快照断言）

## reference 文件

| 文件 | 什么时候读 |
|---|---|
| `references/teaching-prompt.md` | 想给客户端贴自定义指令时（可选文案，非服务端注入） |
| `references/learning-scenarios.md` | 设计新学习场景或改现有场景时 |
