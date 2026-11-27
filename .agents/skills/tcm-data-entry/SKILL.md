---
name: tcm-data-entry
description: >-
  中医针灸穴位 MCP App 的数据录入技能。当用户要为项目新增数据类型、补数据、加穴位、加古籍、加配穴方案、
  扩展 schema、写迁移脚本、还数据债务时，必须使用本技能。本技能把"加一类数据"从"看代码猜流程"
  变成"7 步安全入库"。触发词：加数据、录入数据、新增数据类型、迁移脚本、建表、数据入库、补数据、
  数据债务、migrate、schema、新增穴位、古籍入库、配穴方案、临床指南、特定穴。
---

# TCM 数据录入技能

本技能面向 AI agent（开发者侧），用于安全地为 `data/tcm.db` 新增一类数据。

## 核心约束（不可违背）

1. **数据必须来自书或结构化开源项目，禁止 AI 造数据**——没有源就不做入库
2. **原文只放一处**：`data/books/`（逐字、按卷、繁体原样）
3. **事实只信一处**：`data/tcm.db`（每张表必须带来源列）
4. **繁简只有一个入口**：`scripts/lib/chinese.ts`（opencc-js）
5. **每步必须可校验**：迁移脚本自带断言，不通过不写库

## 五层数据模型（先判断数据该进哪层）

| 层 | 位置 | 放什么 | 判据 |
|---|---|---|---|
| L0 外部参考 | `ref/` | 他人仓库、标准 PDF | "这是别人的东西" → 只读比对，不入库 |
| L1 原文 | `data/books/` | 整卷原文，不改一个字 | "是整段连续原文" → 逐字繁体 |
| L2 结构化 | `data/tcm.db` | 可查/可数/可排序的事实 | "需要过滤/计数/排序" → 带来源列 |
| L3 关系 | `data/relations.json` + 关系表 | 两个实体的连接 | "描述关系" → 必须有出处，可重建 |
| L4 叙述 | `wiki/` | 人读长文 | "给人连续阅读的解释" → 标注 derived_from |

决策树见 `references/data-layer-decision.md`。

## 7 步入库流程

### 步 1：判断层次

用决策树（`references/data-layer-decision.md`）判定数据进哪层。绝大多数结构化数据进 L2。

验收：数据有可靠来源、许可证允许入库、层次明确。

### 步 2：登记来源

在 `ref/MANIFEST.md` 登记来源、许可、体量、用途。同步更新 `README.md` 的数据来源表。
如果是 AGPL 数据，还要更新 `data/AGPL-NOTICE.md`。

模板见 `references/source-registration.md`。

验收：来源/许可/体量/用途四项写全。

### 步 3：建表（L2）或改表

在 `scripts/schema.ts` 的 `SCHEMA_SQL` 里加 `CREATE TABLE IF NOT EXISTS`。

原则：
- 主键必须有（`TEXT PRIMARY KEY` 或 `INTEGER PRIMARY KEY`）
- 来源列必须有（`source` / `source_name` / `source_url` / `page` / `clause` 之一或多个）
- 索引建在查询字段上（`CREATE INDEX IF NOT EXISTS`）
- 表名小写复数下划线：`point_classics`、`combination_points`

模板见 `references/schema-template.md`。

验收：DDL 语法正确、有来源列、有索引。

### 步 4：写迁移脚本

创建 `scripts/migrate-<name>.ts`。

骨架结构（照 `migrate-technique.ts` / `migrate-clinical-guidelines.ts` 模式）：
1. 读取源数据（从 `ref/` 或 `data/books/` 读）
2. 逐条解析 + 逐条断言（回源比对，不通过 `throw`）
3. 写入 DB
4. 验收断言（行数/唯一性/映射率/覆盖率）
5. 不通过 → `process.exit(1)`，不写坏库

模板见 `references/migrate-template.ts`。

关键：穴名解析用 `scripts/lib/point-match.ts` 的 `buildPointIndex`，不要自己写正则。

验收：脚本跑通 + 断言全过 + spot check 正确。

### 步 5：挂进管线

在 `scripts/migrate-b2.ts` 的 `STEPS` 数组加一行 `[名称, 路径]`。

注意依赖顺序：如果新数据依赖别名对齐，必须排在 `migrate-aliases.ts` 之后。

验收：`npm run migrate:b2` 全管线跑通。

### 步 6：暴露给 AI 和界面

在 `server/server.ts` 注册工具或资源：

- **查询型**（需要过滤/计数/排序）→ `registerAppTool`，照 `query_point` 模式
- **阅读型**（需要通读原文/大块数据）→ `server.registerResource`，照 `data://point-classics` 模式
- **索引更新**→ `data://index` 的 markdown 增加一节，照现有格式

模板见 `references/server-expose.md`。

验收：MCP Inspector 能看到新工具/资源；`data://index` 有新条目。

### 步 7：三重校验

```bash
npm run audit          # 数据覆盖率（38+ 项指标，新数据要加指标）
npm run audit:layout   # 落位校验（7 条断言）
npm run test:ui        # 界面与 AI 工具（真实 MCP 协议 + 3D 快照）
```

在 `scripts/audit-data.ts` 增加新数据的覆盖率指标：
```typescript
add("组名", "指标名", have, total, "note", "target%");
```

验收：三条命令全绿。数字写进 `docs/progress/` 当天记录。

## 已知数据债务（可认领）

| ID | 债务 | 还法 | 源数据位置 |
|---|---|---|---|
| D5 | 神经节段 `innervation` 0 行 | 从 WHO 标准针感/解剖层次提取 | 需找可靠来源 |
| D7 | 特定穴只覆盖 7 类 | 补郄/募/背俞/下合/八会 | GB/T 40997 |
| D8 | 进针手法无数据 | 从 GB/T 21709.20 提取 | openstd 在线预览 |
| D9 | 二十四式手法无数据 | 从 GB/T 21709.21 提取 | 需申请 NBSDC 数据集 |

详见 `references/known-debts.md`。

## 穴名解析规则（容易错的地方）

穴位解析用 `scripts/lib/point-match.ts` 的 `buildPointIndex(db)`，解析顺序：
1. 正名精确匹配（`points.name_simp`）
2. 别名精确匹配（`points.aliases_simp`）
3. 唯一后缀匹配（穴名末尾 N 字在库内唯一）
4. 歧义：返回所有候选并标注原因

不要自己写正则匹配穴名——已经有 65 穴别名 + 7 穴重复登记的边界情况。

## 繁简处理规则

- **服务端不引 opencc**：用 `data/tcm.db` 的 `char_simp` 表逐字转简体
- **脚本侧繁简入口唯一**：`scripts/lib/chinese.ts` 的 `toSimp()` / `toTrad()`
- 新增数据如果含繁体，入库时必须同时写 `_simp` 检索列（照 `points.name_simp` / `combinations.disease_simp` 模式）

## reference 文件

| 文件 | 什么时候读 |
|---|---|
| `references/data-layer-decision.md` | 步 1 判断层次时 |
| `references/schema-template.md` | 步 3 建表时 |
| `references/migrate-template.ts` | 步 4 写迁移脚本时 |
| `references/server-expose.md` | 步 6 暴露给 AI 时 |
| `references/known-debts.md` | 认领数据债务时 |
