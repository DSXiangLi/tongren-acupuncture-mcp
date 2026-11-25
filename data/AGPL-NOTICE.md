# AGPL-3.0 数据来源声明

> 项目代码许可是 MIT（见根 `LICENSE` / `package.json`）。但**数据**可能包含以 AGPL-3.0 分发的外部整理成果。
> 凡引用以下来源生成的数据文件，必须在本清单登记，并在该文件头部写明来源与许可。
> 目的：不隐瞒来源，也不让 AGPL 传染到 MIT 代码。

## 当前登记

| 数据文件 / 表 | 来源 | 许可 | 状态 |
|---|---|---|---|
| `data/tcm.db` → `clinical_guidelines`（258 行）、`guideline_points`（1323 行） | Acu-EBG dataset，整理自《循证针灸临床实践指南》（中国针灸学会） | **AGPL-3.0** | ✅ 已入库（2026-11-25，`scripts/migrate-clinical-guidelines.ts`） |

## 使用规则

1. **只提取事实**：病名、穴位组合、操作描述、疗程、推荐等级（GRADE）、结局指标。
   事实不受版权保护，可入 `data/tcm.db` 或 JSON。
2. **派生文件单独标注**：文件头写
   ```
   <!-- 本文件部分内容整理自 Acu-EBG dataset（AGPL-3.0），
        原始指南为《循证针灸临床实践指南》（中国针灸学会）。
        本文件按 AGPL-3.0 分发；项目其余代码为 MIT。 -->
   ```
3. **不并入代码**：AGPL 数据不得编译进 `server/`、`src/` 的构建产物；运行时按需读取 `data/`。
4. **ref/ 不入库**：`ref/Acu-EBG-dataset/` 原始 xlsx 已被 `.gitignore` 排除，只保留其登记信息在 `ref/MANIFEST.md`。

## 为什么这么处理

Acu-EBG 的整理者选择了 AGPL-3.0（而非 CC），这在数据集里不常见。AGPL 的核心要求是「衍生作品同协议 + 提供源代码」。
我们只取事实、且把派生文件单独声明为 AGPL，就同时满足：不侵权、不污染 MIT 代码、下游能追溯来源。
