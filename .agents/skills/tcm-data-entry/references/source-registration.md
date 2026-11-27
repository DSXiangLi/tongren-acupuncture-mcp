# 来源登记模板

> 每次新增数据源，必须同步更新三处。

## 1. ref/MANIFEST.md

格式：

```markdown
## <来源名称>

- **路径**：`ref/<目录名>/`
- **许可**：CC0 / AGPL-3.0 / MIT / GB/T（国标公开）
- **体量**：N 条 / N 卷 / N 万字
- **用途**：L1 原文 / L2 结构化事实 / L0 仅比对
- **入库存放**：`data/books/<bookId>/` / `data/tcm.db <表名>` / 不入库
- **登记日期**：2026-MM-DD
```

## 2. README.md 数据来源表

在 README 的"数据来源"表格加一行：

```markdown
| <数据名> | <来源> | <许可> |
```

## 3. data/AGPL-NOTICE.md（仅 AGPL 数据）

如果数据来源是 AGPL-3.0（如 Acu-EBG），必须在 `data/AGPL-NOTICE.md` 声明：

```markdown
## <数据名>

- 来源：<原始出处>
- 许可：AGPL-3.0
- 入库表：`<table_name>`
- 原始数据集：`ref/<目录>/`（不入 git）
```

## 常见来源与许可

| 来源 | 许可 | 可做什么 |
|---|---|---|
| 笈成 jicheng.tw | CC0 | 原文入库（L1）、抽取条文（L2） |
| GB/T 12346 / 40997 | 国标（公开） | 引用条款号/页码/定位文字 |
| WHO 2008 | WHO 版权 | 引用主治事实 + 页码，不整篇分发 |
| tcm-3d | MIT + CC BY 4.0 | 模型与坐标，需署名 |
| meridian-atlas | AGPL-3.0 | 只抽事实字段，不复制代码与编纂文字 |
| Acu361 | CC BY-SA 4.0 | 若入库须署名 + 同协议 |
| TCM-Ancient-Books / AcuKG | 未声明 | 仅比对，不入库 |
