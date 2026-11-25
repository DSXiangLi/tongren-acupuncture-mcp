# 中医针灸穴位 MCP App

在 3D 人体上点穴位学针灸：全屏人体模型是主体，信息以浮层依附在选中的穴位上。
支持自然语言提问、古籍原文对照、经络循行与定位自测。

> **项目的一条硬规矩：所有知识性内容必须来自书籍或开源项目的结构化数据，不允许 AI 生成后写进知识库。**
> 每条事实都要能追到「书名 + 卷/篇/页」或「标准号 + 条款」，AI 只做检索、解释与问答。

---

## 快速开始

```bash
npm install

npm run dev          # MCP 服务端（tsx watch）+ 前端增量构建
npm run build        # 前端单文件 + 服务端类型检查
npm run test:ui      # 真实端到端：真宿主 + 真 MCP 协议 + 真鼠标点击（Playwright）
npm run test:e2e     # 协议层端到端（工具/资源返回）
npm run audit        # 数据完备度审计（30 项指标）
npm run migrate      # 从 docs/source 与 ref 迁移固定数据到 data/tcm.db
npm run migrate:b2   # B2 抽取管线（现代主治/别名/刺灸/配穴/多书条文/经脉病候，逐项自带验收）
```

本仓库是 MCP App：宿主通过 MCP 协议拉起 `open_acupuncture_app` 工具后渲染 `ui://tcm-acupuncture/mcp-app.html`。
本地体验见 `start-demo.sh`（MCP 服务端 3001 / 宿主 8080 / sandbox 8081）。

---

## 目录结构

```
server/        MCP Server（工具与资源注册、SQLite 查询、wiki 读取）
src/           App 前端（Three.js 3D + React 浮层）
data/          tcm.db（结构化事实）、3D 模型、区域与关系 JSON
wiki/          知识库（Markdown，**派生物**）：穴位页 / 经络页 / 穴类 / 原理 / 症状
scripts/       数据迁移、抽取、编译、审计脚本（scripts/lib 为共用工具）
tests/         协议 E2E、UI E2E、预览宿主
docs/          设计、调研、进度
ref/           外部数据源本地副本（**不入库**，见下）
```

---

## 数据来源与许可

> 本节是**唯一的总账**：任何数据入库前必须在此登记；更细的核验记录见 `ref/MANIFEST.md`。
> 数据该放哪一层（原文 / 结构化 / 关系 / wiki）见 **`docs/design/22-数据分层与清理规范.md`**，
> 落位是否合规用 `npm run audit:layout` 校验。

### 1. 已入库（可随项目分发）

| 数据 | 用途 | 来源 | 许可 |
|---|---|---|---|
| 3D 人体模型（简化后 7.6MB） | 3D 主体 | BodyParts3D 4.0，经 [tcm-3d](https://github.com/JICio/tcm-3d) 简化 | CC BY 4.0（模型）/ MIT（代码） |
| 穴位 3D 坐标 | 3D 位置 | tcm-3d `teaching-points.json` | MIT |
| 经穴名称与定位 | 362 穴条款号/页码/定位 | GB/T 12346-2021《经穴名称与定位》 | 国标（只引用条款号与定位文字等事实） |
| 经外奇穴名称与定位 | 51 个奇穴条款/页码 | GB/T 40997-2021《经外奇穴名称与定位》 | 国标（引用事实） |
| 现代主治关键词 | 361 穴现代主治 | WHO 2008《标准针灸穴位定位》+ *Chinese Acupuncture and Moxibustion* (1999)，经 TARA 整理 | 引用事实 + 标注页码 |
| 古籍原文 | 条文与循行 | 中医笈成（jicheng.tw）整理本；辅以 Wikisource / ctext.org | **CC0**（对公有领域文本的整理）/ 公有领域 |
| 穴位别名 | 65 穴 / 83 条 | 《针灸甲乙经》卷三「諸穴」的「一名X」 | CC0（笈成整理本） |
| 古籍刺灸法 | 249 穴（刺入/灸壮原句） | 《针灸甲乙经》卷三「諸穴」 | CC0 |
| 多书古籍条文 | 1595 条 / 4 部（大成·甲乙经·资生经·聚英） | 笈成 CC0 全文，按「穴条 / 主治」语法位置抽取 | CC0 |
| 古籍全文（阅读器） | 6 部 / 52 卷 / 100.7 万字 | 笈成 CC0 全文，`scripts/migrate-books.ts` 按卷/篇切分，`data/books/` | CC0 |
| 十二经病候 | 12 经（是动病/所生病原文） | 《黄帝内经灵枢集注·经脉第十》（笈成 CC0） | CC0 |
| 八脉交会 | 8 穴「穴 → 奇经」（**配对穴暂空**） | `meridian-atlas/lib/vessel-points.ts`；配对穴原为迁移脚本手写且与经典相反，已置空，待《大成》八脉交会八穴歌入库 | 事实引用 |
| 十五络脉 | 15 条（本穴/别走/原文） | `meridian-atlas/lib/luo-data.ts` + 《灵枢·经脉》原文 | 事实引用 / CC0 |
| 治症配穴 | 143 条（带卷/篇/条目号） | 《针灸大成》卷九「治症總要」 | CC0 |
| 现代临床指南 | 258 条 / 28 部 / 27 病种（取穴·操作·疗程·GRADE·证据） | Acu-EBG dataset（整理自中国针灸学会《循证针灸临床实践指南》） | **AGPL-3.0** → 派生表单独声明，见 `data/AGPL-NOTICE.md` |
| 检索键（派生） | name_simp / aliases_simp / pinyin_key / disease_simp；char_simp 311 字 | 由上述数据经 opencc 生成，落库供服务端查询；服务端**不引** opencc | 派生数据 |
| 经络循行 passage | 19 条简体循行 + 3D 节点 | meridian-atlas `lib/*-course.json`（事实数据） | 只引用事实，不复制其 AGPL 代码 |
| 穴位主治/定位事实 | 主治扫描、骨度关系 | meridian-atlas `primary-indication-scan` / `location-facts` | 同上（事实数据） |

### 2. 仅作参考与交叉校验（**不入库、不分发**，副本在 `ref/`）

| 数据 | 用途 | 来源 | 许可 / 限制 |
|---|---|---|---|
| Acu361（670 点 / 7 层解剖 / 骨度标尺） | 坐标与骨度交叉校验 | github.com/Elwyn921/Acu361 | 数据 CC BY-SA 4.0、代码 MIT → 若入库须署名且同协议 |
| AcuKG | 主治与证据线索交叉校验 | github.com/yimingli99/AcuKG | **未声明许可** + SNOMED/UBERON 从属许可 → 不复制编码 |
| 观穴 acupoint | 穴名顺序与归经校验 | github.com/aicuc/acupoint | MIT；坐标为示意值，不采用 |
| TCM-Ancient-Books | 古籍比对底本 | github.com/xiaopangxia/TCM-Ancient-Books | **未声明许可** → 仅比对，正式入库用笈成 CC0 |
| WHO 2008 PDF | 定位文字核对 | WHO IRIS 10665/353407 | WHO 版权，公开下载 → 不整篇再分发 |
| GB/T 12346-2021 / 40997-2021 PDF | 条款核对 | 国家标准全文公开系统 | 国标 → 不整篇再分发 |
| 本草典 | 刺灸法/特定穴候选源 | bencaodian.org | CC BY-SA 4.0（预期）；**当前站点暂停，未取到** |
| WHO 培训/实践基准（2020）、ICTM 术语（2022） | 课程结构与术语对照 | who.int / iris.who.int | CC BY-NC-SA 3.0 IGO（IGO 版限政府间组织，其他方用 3.0/4.0 等价条款）→ **只引用事实，不整篇分发** |
| AcuBench | 穴名代码与经络邻接交叉校验 | huggingface.co/datasets/fromhope/acubench | 数据 CC BY 4.0 / 代码 MIT（**待取**） |
| AcuSim | 2D/3D 穴位定位研究 | github.com/ZoeApokalypse/acuSim | CC BY 4.0（**未取**） |
| Acu-EBG | 治疗学/手法/疗程/推荐等级 | gitee.com/tcmdoc/Acu-EBG-dataset | **AGPL-3.0**（已取，258 行 / 28 部指南）→ 只提取事实并单独声明，代码仍 MIT |
| GB/T 21709（22 部分） | 技能与手法操作规范 | openstd.samr.gov.cn | 国标（在线公开阅读）→ 提取事实并标条款，不整篇复制 |
| NBSDC 穴位知识图谱 / 施针手法数据集 | 病症-穴位-手法图谱、手法参数 | nbsdc.cn | 需注册申请 → **获批前不使用** |
| 海外教材（Deadman / Maciocia / Cheng） | 术语与章节结构对照 | 商业出版 | **商业版权，只能读不能复制** |
| vAcuGene | 神经节段候选源 | GitHub | MIT，但**仓库为空，无数据** |
| 历史摘录页 `legacy-excerpts/` | 对照 meridian-atlas 当时怎么整理 | 原 `wiki/sources/`（meridian-atlas 编纂） | AGPL 编纂内容 → **仅参考、不入库、不分发**；原文已改用 `data/books/`（笈成 CC0） |

`ref/` 约 380MB，已在 `.gitignore` 排除（保留 `ref/MANIFEST.md` 作为清单）。重新获取方式见该清单。

### 3. 明确不可用的来源

- **《针灸临床实践指南数据集》**（Sci Data 2026）：CC BY-NC-ND 4.0，禁止改作与商用，不进入本项目。
- **SNOMED CT / UBERON 编码**：有从属许可，只使用中文穴名与主治文本，不使用其编码。

---

## 文本转换（繁简）唯一入口

古籍是繁體、库内穴名是简体，转换必须集中，避免同一部书在两处被转成两个名字：

- 依赖：**`opencc-js`**（Apache-2.0，离线本地，无网络请求）
- 唯一入口：`scripts/lib/chinese.ts`
  - `toSimp(text)` — 繁体 → 简体
  - `pointNameKey(name)` — NFKC + 去标点空格 + 去「者/穴」后缀 + 繁简归一，用于穴名比对
- **禁止**任何脚本自带替换表或再引第二个繁简库；穴名别名/古名属于**数据**，
  唯一存放处是 `data/tcm.db` 的 `points.aliases`。
- 已实测：`百會 風市 環跳 手三裡 陽陵泉` → `百会 风市 环跳 手三里 阳陵泉`（`npm run test:ui` 不依赖它，
  抽取脚本接入时用 `scripts/lib/chinese.ts` 的 `toSimp` / `pointNameKey`）。

---

## 文档索引

| 文档 | 内容 |
|---|---|
| `AGENTS.md` | 项目结构、技术选型、关键设计决策 |
| `docs/design/00-总览.md` … `22-*` | 模块设计、问题修复与**数据分层规范** |
| `docs/design/22-数据分层与清理规范.md` | **数据落位规范**：原文 / 结构化 / 关系 / wiki 四层判据、命名、退役清单、校验命令 |
| `docs/design/20-穴位卡与导航信息架构重构.md` | 卡片 4 tab / 浏览抽屉 / 经络展示方案 |
| `docs/progress/2026-11-24-穴位卡与导航重构-设计与数据确认.md` | 数据门（现有/待抽取/无数据）+ 批次计划 |
| `docs/research/针灸数据源调研.md` | 全网数据源与许可调研 |
| `ref/MANIFEST.md` | 外部数据源清单与迁移要求 |
| `docs/MCP-App全屏展示与排查指南.md` | displayMode 协议与四级降级排查 |

---

## 许可证

代码 MIT。数据部分遵循各自来源的许可，见上表；引用古籍与国标时保留书名/标准号与页码。
