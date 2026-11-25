# AGENTS.md — wiki/ 维护规则（L4 层）

> 本目录是**派生物**，不是数据源。规范见 `docs/design/22-数据分层与清理规范.md`。
> 改数据请改 `data/tcm.db` 或 `data/books/`，然后重建本目录。

## 硬规则

1. **`points/`、`meridians/`、`categories/`、`INDEX.md` 由脚本生成，禁止手改**——下次重建会被覆盖。
   重建：`npm run wiki`（生成 + lint）。
2. **不存古籍原文**。原文唯一来源是 `data/books/`（逐字、按卷）；结构化条文在 `point_classics`。
   页面只写「书·卷·篇 + 条数 + 取法」，全文用 `get_classic_text(point_code)` 或 `data://book/{bookId}/{vol}` 读。
3. **不写「待填充」占位**。没数据的段落直接不输出；要加段落就先让数据落进 DB。
4. **每页 frontmatter 必带 `derived_from`**（`lint-wiki` 会查）：
   - 生成页：列出用到的表名；
   - 手写页（`principles/`、`symptoms/`）：`[handwritten]`，并在正文给依据（书·卷·篇）。
5. **`principles/`、`symptoms/` 是唯一可手写的地方**，但不得抄原文、不得写无出处的「常一起用」。

## 页面结构

| 目录 | 生成方式 | 内容 |
|---|---|---|
| `points/` | 脚本 | 基本信息 / 3D 位置 / 主治（WHO）/ 刺灸（甲乙经）/ 古籍记载定位 / 配伍 / 八脉 / 络脉 |
| `meridians/` | 脚本 | 循行（结构化）/ 属络 / 络脉 / 穴位序列 / 八脉交会 |
| `categories/` | 脚本 | 成员表（按经分组）+ 归类来源 |
| `principles/` | 手写 | 配穴法与原理 |
| `symptoms/` | 手写 | 症状辨治 |
| `INDEX.md` | 脚本 | 全站目录（不写体量数字，数字看 `data://index`） |

## wikilink

`[[points/{code}-{name}|显示名]]`、`[[meridians/{id}-{name}|显示名]]`、
`[[categories/{name}|显示名]]`、`[[principles/{name}|显示名]]`、`[[symptoms/{name}|显示名]]`。
死链会被 `lint-wiki` 拦下。

## 已退役

- `sources/`：第三方摘录站（笈成 / meridian-atlas 编译稿）页面，既非原文也非结构化事实，2026-11-24 删除。
  需要原文去 `data/books/`。
- `classics/`：只做编译摘要的中间层，未落地即被 `point_classics` 取代。

## 不可做的事

- 不手改生成页（改脚本或 DB）
- 不编造未经记载的理论
- 不引入向量数据库或外部搜索服务
