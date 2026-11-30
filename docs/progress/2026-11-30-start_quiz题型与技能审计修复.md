# 2026-11-30 · start_quiz 题型/题池与技能审计修复

> 起因：全量核对 MCP 工具调用时发现 `start_quiz` 的 `location` 题型未实现、题池无法按上下文限定，
> 且学习技能里仍写着「start_quiz 前端不消费」等过时断点。本轮一并修正，并按「技能检查」技能做了审计。

## 一、start_quiz

| 问题 | 修复 |
|---|---|
| `topic` 描述含 `location`，代码只有 meridian/category | 补 location 分支：随机标准穴，返回 3D 定位题（无选项） |
| 无法「学完哪条经就测哪条经」 | 新增 `meridian_id`（按经限池）与 `codes`（按穴池限池）；`codes` 优先，限定值无效时回退全库 |
| category 抽到兼类穴（如 LR3 同属原/输）时，另一个正确类别会被判错 | 只从「单一穴类」的穴位出题（子查询 `COUNT = 1`） |

`server/server.ts` 头部注释同步改为「15 个 AI 可见工具」，与实际注册一致。

## 二、学习技能审计与修正

按「技能检查」技能执行 12 项检查，修复项：

- description 约 200 字 → 146 字，去掉比喻与直引号
- 删除 SKILL.md 的 P0 历史章节；「解决什么问题」压缩为「定位」
- 删除 learning-scenarios 的「已修复 / 当前断点」历史段；保留真正未做的「病名未分组」
- 修正 `病名 149 条` → `143 个病名 / 149 方`
- `references/p0-fixes.md` 移出技能目录 → `docs/progress/2026-11-25-学习流程交互修复-函数级方案.md`
- `test:ui` 验收统一在 SKILL.md，teaching-prompt 改为引用
- 技能目录现仅 `SKILL.md` + `references/learning-scenarios.md` + `references/teaching-prompt.md`

复验：`zombie_detector.py` 0 僵尸；`frontmatter_check.py` 通过；无历史词、无绝对路径；description 146 字。

## 三、文档同步

- `docs/design/01-MCP-Server.md`：工具表按实际 15 个工具重写；删除已不存在的 app-only 工具；
  数据来源表同步；`start_quiz` 补 `meridian_id` / `codes` / `location`
- `docs/design/09`、`10`：加注「自测已于 2026-11-30 落地」，保留当时快照
- `docs/test-plan.md`：补 start_quiz 三种题型与题池限定用例
- `AGENTS.md`：古籍条文计数 1570 → 1562

## 四、验证

| 检查 | 结果 |
|---|---|
| `npm run build:server` | 通过 |
| `npm run test:e2e` | 34/34 |
| `npm run audit:ui` | 10/10 |
| start_quiz 题池专项 | 39/39 |
| category 单一穴类专项 | 65/65 |
| `npm run test:ui` 全量 | 301 passed / 1 failed（射线 38.1ms > 30ms，环境性能门槛，与本轮无关；quiz 断言全绿） |

## 五、改动文件

- `server/server.ts`
- `skills/tcm-guided-learning/SKILL.md`
- `skills/tcm-guided-learning/references/learning-scenarios.md`
- `skills/tcm-guided-learning/references/teaching-prompt.md`
- `skills/tcm-guided-learning/references/p0-fixes.md`（移出）
- `docs/progress/2026-11-25-学习流程交互修复-函数级方案.md`（移入）
- `docs/design/01-MCP-Server.md`、`09-关系驱动重构.md`、`10-交互体验优化.md`
- `docs/test-plan.md`
- `AGENTS.md`
