---
name: tcm-guided-learning
description: >-
  中医针灸穴位 MCP App 的引导式学习技能。当用户要设计或修改教学交互逻辑、创建学习场景、
  修复学习流程问题、改进 AI 教学行为、调整教学提示词或工具描述时，必须使用本技能。本技能把"3D 字典"
  变成"学习工具"——让 AI 主动引导学生走完认穴→学经→从病找穴→复习的完整闭环。触发词：
  引导式学习、教学行为、学习场景、认穴、学经、从病找穴、复习测验、学习流程、交互审计、
  教学技能、学习闭环、针灸学习、教学提示词、工具描述。
---

# TCM 引导式学习技能

本技能面向 AI agent（开发者侧），用于设计和管理 MCP App 的教学行为。

## 解决什么问题

`docs/design/24-学习流程交互审计.md` 的结论：当前 App 是一本很好的"3D 字典"，不是"学习工具"。
字典的交互是"查—看—关"，学习工具的交互是"看—练—错—改—记住"。

问题不在数据——420 穴 / 1570 条古籍 / 149 方 / 258 条指南全在库里。
问题在 AI 不知道怎么把数据组织成教学行为：学生选中合谷后该引导看什么、学完一条经怎么收束、
答错了怎么解释。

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
| AI 行为 | `search_points` → `query_point(present=true)` → 口述定位+主治+刺灸 → 建议"看同经下一穴"或"测一下" |
| 收束标志 | 学生知道穴在哪、治什么、凭什么（古籍/国标） |

### 场景 B：学一条经

| | |
|---|---|
| 学生意图 | "我想学肺经" / "肺经怎么走" |
| AI 行为 | `query_by_meridian(present=true)` → `trace_meridian` → 口述循行+病候 → `start_quiz(topic=meridian)` 出 3 题 → 答错揭晓 |
| 收束标志 | 学生能按走向说出穴位序列、知道是动/所生病 |

### 场景 C：从病找穴

| | |
|---|---|
| 学生意图 | "失眠该扎哪" / "头痛取什么穴" |
| AI 行为 | 先问证型 → `get_combination` 查古方 → `query_guideline` 查现代证据 → `highlight_points` 批量点亮 → 口述配穴原理 |
| 收束标志 | 学生记住一组穴和它的出处（古籍+现代指南） |

### 场景 D：复习

| | |
|---|---|
| 学生意图 | "考考我" / "复习一下" |
| AI 行为 | 根据上下文选池 → `start_quiz` → 答错后 `query_point(present=true)` 揭晓+解释 → 口述"为什么是这个穴" |
| 收束标志 | 答对率提升、错题被纠正 |

详细交互设计见 `references/learning-scenarios.md`。

## 上下文协议

App 前端通过 `app.updateModelContext` 向 AI 推送当前状态，AI 据此判断学生在学什么：

| 上下文字段 | 来源 | AI 怎么用 |
|---|---|---|
| 选中穴位 code | `linkage-engine` point_selected | 知道学生在看哪个穴，回答时聚焦 |
| 当前经络 id | 经络卡 / 浏览面板 | 判断学生在学哪条经，自测出该经的题 |
| 浏览范围 | `scopeCodes` / `scopeSymptom` | 知道学生在看哪类穴/哪个病 |
| 自测进度 | `quizState` | 知道学生答了几题、错了哪些 |

上下文应在状态变化时 debounce 推送（审计 I12 的修法），不是只在发送时推一次。

## 工具调用规范（读与展示分离）

审计文档 I4 的核心问题：查询工具直接改 UI，AI 思考时界面乱跳。

规则：
- `query_point` / `query_by_meridian` 默认 `present=false`（只读查询，不碰 UI）
- 只有学生明确要求"看看/打开"时才 `present=true`
- `highlight_points` / `trace_meridian` 是纯 UI 工具，直接改变界面
- `answer_question` 是 AI 回答回填工具，把结构化字段（points/meridians）联动到 3D

## P0 交互修复

审计文档 I1–I18 有 18 个问题，其中 P0 项必须先落地才能让教学行为有效：

| ID | 问题 | 影响哪个场景 |
|---|---|---|
| I1 | 卡片无上下穴导航 | 场景 A：学生看完一个穴无法接着看下一个 |
| I2 | 自测池固定 30 穴 | 场景 D：学完肺经无法只测肺经 |
| I3 | 答错无纠正 | 场景 D：答错后无法揭晓 |
| I4 | 查询工具直接改 UI | 全部：AI 内部查询时界面乱跳 |
| I9 | start_quiz 前端不消费 | 场景 D：AI 出题后界面不动 |

完整的函数级修复方案见 `references/p0-fixes.md`。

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
| `references/p0-fixes.md` | 修复 P0 交互问题时 |
