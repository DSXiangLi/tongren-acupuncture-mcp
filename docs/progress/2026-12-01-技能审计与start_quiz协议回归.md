# 2026-12-01 · 技能层审计 + start_quiz 协议回归

> 起因：被问「是否测试了 AI 工具调用和技能调用」。核下来两个缺口：
> ① `start_quiz` 的 topic 三个分支在协议层没有常驻用例（11-30 的「题池专项 39/39」是临时脚本）；
> ② `skills/` 是给宿主 AI 的提示词，**没有任何自动化检查**，改错了测试全绿也发现不了。

## 一、协议层：start_quiz 全分支（`tests/e2e-mcp.ts` 6c）

原来只有两条断言：工具存在、定义带 `_meta.ui.resourceUri`。现在按分支钉住：

| 用例 | 断言 | 实测 |
|---|---|---|
| `topic=meridian` | type=meridian、4 选项互不重复、正确归经在选项里（与 `query_point` 的 `meridian.id` 对表）、返回体带 ui meta | point=BL20 want=BL |
| `meridian_id=LU` 连续 6 次 | 每次题目的穴都属于 LU（限池真的生效） | 6/6 |
| `codes=[LI4,LI11,ST36]` 连续 5 次 | 题目穴都在池内 | 5/5 |
| `codes=[ZZ99]`（无效） | 回退全库仍出题，不返回「无法生成题目」 | BL57 |
| `topic=category` 连续 12 次 | 只抽单一穴类穴（兼类穴的两类都算对，会误判）、正确类别在选项里 | 12/12、12/12 |
| `topic=location` + `difficulty=medium` | type=location、`options` 为空、difficulty 回传 | opts=0 / medium |

`npm run test:e2e`：**58 → 69 passed / 0 failed**。

## 二、技能层：`scripts/audit-skill.ts`（`npm run audit:skill`）

技能没有运行时，只能静态审计「文档承诺 vs 仓库事实」：

| 项 | 查什么 | 为什么 |
|---|---|---|
| K1 | 每个 `skills/<name>/` 有 SKILL.md | 目录名与技能名一致 |
| K2 | frontmatter 有 name/description，name == 目录名 | 宿主按 frontmatter 识别技能 |
| K3 | description 20–200 字 | 技能列表要一眼看懂（当前 199 / 146 字） |
| K4 | 技能里 `tool(...)` 的工具名都在 `server/server.ts` 注册表 | **最重要**：教 AI 调不存在的工具，是静默失败 |
| K5 | 反引号里工具名无「差一个字母」拼写（编辑距离 1） | 工具改名后旧名字会残留 |
| K6 | 引用的 `references/*.md` 存在 | 文档搬家后引用断链 |
| K7 | 技能里 `npm run x` 的脚本存在 | 让 AI 跑不存在的命令 |
| K8 | 无绝对路径 | 技能要能装到别人机器 |
| K9 | 无历史词（已修复 / 当前断点 / TODO） | 技能里不该留开发过程话术 |
| K10 | 每个注册工具至少被一个技能提到（信息项） | 工具没说明，AI 想不起来用 |

实现细节：
- 工具注册表从 `server.ts` 正则提取 `registerAppTool(server, "x")`，当前 **16 个**；
- frontmatter 支持 YAML 折叠块 `description: >-`（本项目两个技能都是这种写法，一开始按单行解析得到「2 字」的假失败）；
- `SKILL_AUDIT_ROOT=<副本>` 可把审计指向副本，用于**负向自检**：注入
  `query_by_meridan(...)` / `foo_bar(...)` / `references/missing.md` / `npm run not-exist` 后
  必须 K4/K5/K6/K7 FAIL、退出码 1 —— 已实测通过（证明脚本不是空转）。

真实仓库：**10/10 通过**。

## 三、仍然没覆盖的（如实记录）

- **AI 决策层**：没有让真模型自己选工具/填参数的测试。`test:ui` 的 `__host.callTool(...)` 参数是写死的，
  `host/src/demo-script.ts` 是台词回放。要覆盖得接真 LLM 在环，成本高，暂不做。
- **技能装了之后的实际行为**：audit 只保证「文档说的存在」，不保证宿主 AI 照着做。
- **真机位**：仍在本地预览宿主跑，不是在装好的客户端里真人点。

## 四、改动文件

- `tests/e2e-mcp.ts`（6c start_quiz 全分支，+11 条断言）
- `scripts/audit-skill.ts`（新增，10 项）
- `package.json`（`audit:skill`）
- `AGENTS.md`（命令表 + 目录结构）
- `docs/test-plan.md`（L2.3 start_quiz 分支、L5 技能层）
