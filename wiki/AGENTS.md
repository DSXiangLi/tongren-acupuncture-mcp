# AGENTS.md — Wiki 维护规则

> 本文件定义 LLM 维护 wiki 的规则。wiki/ 是纯 Markdown 知识库，LLM 编译式，无向量库。

## 核心原则

1. **古籍原文不可变**：`sources/` 目录一旦写入不修改。原文带 `<!-- anchor: CODE -->` 锚点标记。
2. **编译式知识**：导入时 LLM 将古籍原文编译为 wiki 页面（`points/`、`classics/`、`principles/`），不只是检索。
3. **原理层是核心**：`principles/` 页面承载"为什么"的推理链，是本知识库的最大价值。
4. **SQLite 存硬事实，wiki 存叙述知识**：坐标/编码在 SQLite，原理/古籍在 wiki。

## 页面类型

| 类型 | 目录 | 文件名规范 | 必含段落 |
|---|---|---|---|
| point | points/ | `{code}-{name}.md` | 基本信息/定位/主治/古籍记载/配伍 |
| meridian | meridians/ | `{id}-{name}.md` | 循行/属络关系/穴位序列/穴序歌 |
| category | categories/ | `{name}.md` | 定义/成员穴位/临床意义 |
| principle | principles/ | `{name}.md` | 定义/原理/关联穴位/出处 |
| symptom | symptoms/ | `{name}.md` | 辨经选穴/经典配穴/相关原理 |
| classic | classics/ | `{name}.md` | 编译摘要/原文链接 |
| source | sources/ | 不可变 | 原文+锚点 |
| exploration | explorations/ | `{name}.md` | 分析记录 |

## wikilink 规范

| 链接类型 | 格式 |
|---|---|
| 穴位 | `[[points/{code}-{name}|显示名]]` |
| 经络 | `[[meridians/{id}-{name}|显示名]]` |
| 原理 | `[[principles/{name}|显示名]]` |
| 古籍编译 | `[[classics/{name}|显示名]]` |
| 古籍原文 | `[[sources/{path}#anchor|显示名]]` |
| 穴类 | `[[categories/{name}|显示名]]` |

## 操作流程

### 添加古籍
1. 原文存入 `sources/{book}/{chapter}.md`，带锚点
2. LLM 编译为 `classics/{book}-{chapter}.md`
3. 更新相关 `points/` 页面的古籍记载段落
4. 发现新原理 → 创建 `principles/` 页面
5. 更新 `INDEX.md`

### 写穴位页面
必含：基本信息（归经/穴类/定位）、主治（附原理链接）、古籍记载（带出处）、配伍表

### 写原理页面
必含：定义、原理（中医逻辑表格或叙述）、关联穴位、出处

## 不可做的事

- 不删除用户手工编辑
- 不编造未经古籍记载的理论
- 不修改 `sources/` 原文
- 不引入向量数据库或外部搜索服务
