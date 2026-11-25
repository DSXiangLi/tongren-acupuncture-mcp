# Schema 建表模板

> 照 `point_technique` / `clinical_guidelines` 模式。

## 基本原则

1. 主键必须有（`TEXT PRIMARY KEY` 或 `INTEGER PRIMARY KEY`）
2. 来源列必须有（`source` / `source_name` / `source_url` / `page` / `clause` 之一或多个）
3. 索引建在查询字段上（`CREATE INDEX IF NOT EXISTS`）
4. 表名小写复数下划线：`point_classics`、`combination_points`
5. 关联表命名 `<主语>_<宾语>`：`combination_points`、`guideline_points`

## DDL 模板

```sql
-- <表用途一句话>
CREATE TABLE IF NOT EXISTS <table_name> (
    id              INTEGER PRIMARY KEY,    -- 自增主键（无自然主键时用）
    point_code      TEXT NOT NULL,          -- 外键 → points.code
    <字段名>        <类型> [NOT NULL],      -- 业务字段
    source          TEXT NOT NULL,          -- 来源（书/标准名）
    source_url      TEXT,                   -- 来源 URL（可选）
    volume          TEXT,                   -- 卷（可选）
    chapter         TEXT,                   -- 篇（可选）
    page            INTEGER,                -- 页码（可选）
    excerpt         TEXT NOT NULL           -- 原文摘录（如有）
);
CREATE INDEX IF NOT EXISTS idx_<table>_<query_field> ON <table_name>(<query_field>);
```

## 现有表清单（参考）

| 表 | 行数 | 来源列 | 用途 |
|---|---|---|---|
| `points` | 420 | `standard_clause/page`、`position_provenance` | 身份/坐标/归经/别名 |
| `location_facts` | 420 | `clause` | 归一区域 + 定位条款 |
| `location_relations` | 656 | `reference/line_names` | 骨度关系（6 种 kind） |
| `point_categories` | 84 | — | 特定穴（7 类） |
| `point_indications_modern` | 361 | `source_id/reference/page` | 现代主治（WHO 2008） |
| `point_technique` | 249 | `source/volume/chapter` | 刺灸法（甲乙经卷三） |
| `point_classics` | 1570 | `book_id/volume/chapter/line` | 按穴条文（4 书） |
| `meridian_channel` | 12 | `book/chapter` | 是动/所生病 |
| `meridians` | 14 | `source_url` | 时辰/表里/属络 |
| `luo_vessels` | 15 | `source_url` | 十五络脉 |
| `vessels` / `vessel_members` / `vessel_confluent` | 6 / 54 / 8 | — | 奇经与八脉交会 |
| `combinations` / `combination_points` | 149 / 627 | `source_name` | 病名与配穴 |
| `clinical_guidelines` | 258 | `source_name/source_license/source_row` | 现代循证指南 |
| `guideline_points` | 1323 | — | 指南→穴位 |
| `char_simp` | 311 | — | 单字繁简 |

## 扩展现有表 vs 新建表

- 新增字段（如 `point_categories` 加 `sub_category='郄'`）→ 不改 schema，改迁移脚本写数据
- 新增来源类型（如从新书目抽取条文）→ 新建迁移脚本，写入现有 `point_classics` 表
- 新增数据维度（如"神经节段"）→ 新建表

## sql.js 注意事项

本项目用 sql.js（WASM），不用 better-sqlite3。DDL 写在 `scripts/schema.ts` 的 `SCHEMA_SQL` 常量里。
`initSchema(db)` 一次性执行全部 DDL。新增表只需在 `SCHEMA_SQL` 末尾追加，不需要改 `initSchema`。
