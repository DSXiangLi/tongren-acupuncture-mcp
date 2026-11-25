# ref/ — 外部数据源本地副本

> 建立日期：2026-11-23
> 用途：只读参考库。**任何数据进入 `data/` 或 `wiki/` 前，必须先在本文件登记许可与出处。**
> 体量合计约 380MB，已在 `.gitignore` 中排除（见仓库根 `.gitignore`）。

## 清单一览

| 目录 | 来源 | 许可 | 体积 | 内容 | 使用判断 |
|---|---|---|---|---|---|
| `AcuKG-Knowledge-graph-for-medical-acupuncture/` | github.com/yimingli99/AcuKG-Knowledge-graph-for-medical-acupuncture | **未声明**（上游页面标注 SNOMED CT 从属许可） | 6.5MB | 360 穴 / 2363 条主治边 / 446 个不同主治词 / 3967 条临床试验边（175 穴）/ 455 条 PubMed 边 / 穴位-解剖关系 2963 条（UBERON） | **仅内部参考**。可用来交叉校验主治、找证据线索；**不得复制 SNOMED/UBERON 编码入库** |
| `Acu361/` | github.com/Elwyn921/Acu361（DOI 10.5281/zenodo.24448101） | 数据 CC BY-SA 4.0，代码 MIT | 108MB | WHO 361 穴 → 670 个 3D 点（mm，Z-Anatomy 人身高 1709.5mm）；14 条经络皮肤线；27 个骨度分寸标尺；7 层解剖（含神经层，2812 个命名结构）；每点最近骨与骨距 | **可用**，但须署名 + 衍生同协议。最适合：校验我们 3D 坐标、补"穴下解剖层次"、核对骨度分寸 |
| `acupoint/`（观穴） | github.com/aicuc/acupoint | MIT | 3.3MB | 361 穴名称表（14 经顺序）、区域/部位描述、示意坐标 | 坐标是**示意值非权威**，只用名称顺序与经络归属；坐标不采用 |
| `TCM-Ancient-Books/` | github.com/xiaopangxia/TCM-Ancient-Books | **未声明许可** | 250MB | 704 部古籍纯文本（GB18030 编码，`<篇名>` 结构）；针灸类 27 部，含《针灸大成》全文 28.5 万字（295 篇，含百症赋/标幽赋/玉龙歌/胜玉歌/肘后歌/**治症总要**）、《针灸甲乙经》29 万字、《针灸资生经》30 万字、《针灸聚英》25 万字、《针灸大全》《十四经发挥》《刺灸心法要诀》《普济方·针灸》等 | 文本本身为公有领域，但仓库未声明许可 → **仅作比对与补缺**；正式入库优先用 `jicheng/`（CC0） |
| `jicheng/`（中医笈成） | jicheng.tw 批量包 `book-20180111.7z` | **CC0**（对公有领域文本的筛选/标点/编辑成果），站点自撰页面 CC BY 4.0 | 306MB（压缩包 69MB） | **803 部**古籍，按卷切分（如《針灸大成》10 卷 + 索引，75 万字）；繁体、**已标点**、`=====篇名=====` 结构；针灸类 30 部（含《百家針灸歌賦》《扁鵲神應針灸玉龍經》《針灸甲乙經》17 卷、《針灸資生經》10 卷、《針灸聚英》10 卷） | **可入库**，是古籍的合规主源；繁体需转简体并与国标穴名对齐 |
| `Awesome-TCM-LLM/` | github.com/tyang816/Awesome-TCM-LLM | MIT | 5.1MB | 中医大模型/数据集/指南索引（含 `wiki/Datasets.md` 全量条目与可用性核验） | **可用**，作为持续找数据的目录；引用其条目时回溯原始出处 |
| `standards/who_2008.pdf` | WHO IRIS（handle 10665/353407） | WHO 版权，公开下载 | 10.1MB | WHO 2008 西太区标准穴位定位（361 穴，英文，扫描版） | **仅核对**：定位文字与骨度分寸比对；不整篇复制分发 |
| `standards/gbt12346-2021.pdf` | 上海中医药大学公开文件 | 国家标准（推荐性，全文公开系统可阅） | 481KB | GB/T 12346-2021《经穴名称与定位》48 页**扫描件**（无文字层） | **仅核对**：需看图/OCR；不整篇复制分发 |
| `standards/gbt40997-2021.pdf` | 第三方转载（仅前 3 页预览） | 同上 | 32KB | GB/T 40997-2021《经外奇穴名称与定位》预览页 | 需另找全文；定位数据可从 openstd 在线预览逐条核对 |
| `legacy-excerpts/` | 本项目早期从 meridian-atlas 整理出的穴位摘录页（原 `wiki/sources/`） | meridian-atlas（AGPL-3.0）编纂内容 + 公有领域原文 | 196KB | 大成卷六摘录（含白话摘要/校勘）、灵枢经脉/络脉整理、奇经八脉摘要、歌诀选段 | **仅参考、不入库、不分发**：白话与校勘是他人编纂成果；原文已改用 `data/books/`（笈成 CC0），见该目录 README |
| `standards/who_training_2020.pdf` / `standards/who_practice_2020.pdf` | WHO《Benchmarks for the training / practice of acupuncture》(2020) | WHO 版权，默认 CC BY-NC-SA 3.0 IGO（IGO 版仅限政府间组织，其他方用 CC BY-NC-SA 3.0/4.0 等价条款） | 未取 | 培训基准含**完整课程结构与学时**（经络腧穴 128h、技能 128h、治疗学 208h…合计 1568/2468）；实践基准含禁刺部位与不良事件处置 | **仅引用事实**（学时、科目、安全边界），不整篇分发；已整理成对照表见 `docs/research/现代针灸教材与开放课程调研.md` §四 |
| `standards/who_ictm_2022.pdf` | WHO《International Standard Terminologies on Traditional Chinese Medicine》(2022) | 同上（CC BY-NC-SA 3.0 IGO） | 未取 | 453 页 / **3415 条术语**，中英对照 + 定义（证候、治法、脏腑、经络） | **仅核对术语**：用于统一英文名/定义，不复制词表；若做衍生数据须按 CC BY-NC-SA 标注 |
| `acubench/` | huggingface.co/datasets/fromhope/acubench | 数据 **CC BY 4.0**，代码 MIT；明示**不含** AcuKG | 未取（HF 抓取失败，待重试） | `who_acupoints.csv`（WHO 361 穴）、`meridian_adjacency.csv`（经络邻接）、`sample_labels.jsonl` | **可用**：做穴名代码与经络邻接的独立交叉校验；署名 AcuBench（Taewan You, 2026） |
| `acusim/` | github.com/ZoeApokalypse/acuSim（XJTLU） | **CC BY 4.0** | 未取 | 174 穴多视角合成图（Blender）+ 2D/3D keypoints + 遮挡权重 | 与 BodyParts3D 不同源，**只作视觉定位研究参考**，坐标不采用 |
| `fhIR-twcm/`（网页，不落盘） | build.fhir.org/ig/nricmig/Nricm_TWCMIG 的 `TWCMAcupuncturePoint` | 派生自 WHO *Standard Acupuncture Nomenclature* 2nd ed，原文版权属 WHO | 未取 | 穴位代码系统（FHIR CodeSystem，机器可读） | 仅作代码映射对照；不复制代码表 |
| 海外教材（**不入 ref，只列名**） | Deadman《A Manual of Acupuncture》、Maciocia《Foundations / Practice of Chinese Medicine》、Cheng Xinnong《Chinese Acupuncture and Moxibustion》 | **商业版权** | 未取 | 英语世界院校主教材 | **只能买来对照**：定位颗粒度、章节组织、英文术语习惯；正文/图表不得入库。事实（归经/定位/主治）可用自己话重写 |
| `Acu-EBG-dataset/` | gitee.com/tcmdoc/Acu-EBG-dataset | **AGPL-3.0** | 210KB（xlsx） | 28 部《循证针灸临床实践指南》整理成 258 行 × 16 列：病名/证型/诊断标准/PICO/**取穴**/**操作方法**/**疗程**/注意事项/结局指标/**推荐建议（GRADE）**/证据解释；另含 56 题（28 文本 + 28 情境）与 56 组 QA | **已入库**（2026-11-25）：258 条 → `clinical_guidelines` + 1323 条穴位关联；派生表按 AGPL-3.0 单独声明（`data/AGPL-NOTICE.md`），代码仍 MIT |
| `standards/gbt21709-*.pdf`（未落盘，openstd 在线阅读） | GB/T 21709《针灸技术操作规范》22 部分 | 国标（在线全文公开，**不可商业复制**） | 未取 | 艾灸/头针/耳针/三棱针/拔罐/穴位注射/皮肤针/皮内针/穴位敷贴/穴位埋线/电针/火针/芒针/鍉针/眼针/腹针/鼻针/口唇针/腕踝针/毫针基本刺法/毫针基本手法/刮痧；.23 热敏灸起草中 | **技能与手法的权威骨架**：提取事实（角度/深度/频率/时长/禁忌）并标 `GB/T 21709.NNN-YYYY §x`，不整篇复制 |
| NBSDC 人体穴位知识图谱（未申请） | nbsdc.cn CSTR:16666.11.nbsdc.rt5fZiea（天津中医药大学/东北大学） | NBSDC 协议（CC 类），需注册申请 | 未取 | 1.67GB / 27 文件 / neo4j：疾病-症状-证型-穴位-操作手法 五层图谱 | 获批前不使用；获批后仅用于校验穴位-手法对应 |
| NBSDC 中医施针手法数据集（未申请） | 国家基础学科公共科学数据中心（天津中医药大学） | 同上，需申请 | 未取 | 名老中医提插/捻转补泻的力度/速度/位移/角度/时间/频率参数，3 类病，位移精度 0.5–1mm、角度 0.2° | 手法量化研究参考，非操作规范 |
| 香港《Evidence-based CM CPG for Stroke》 | chinmed-englishmed / Springer Open | **CC BY 4.0** | 未取 | 中风中西医诊断 + 针灸推荐 | 可引用/改编（署名） |

| `bencaodian/` bencaodian.org/data/v1/*.json | CC BY-SA 4.0（预期） | 0 | **未取到**：站点因 Netlify 配额暂停（返回 usage_exceeded） | 待站点恢复后重取；其 `acupoints.json`（208 穴）据说明含**针刺深度与手法、特定穴归属**，是 P2 的关键缺口 |

## 许可红线（写代码前先看）

- **CC BY-SA 4.0**（Acu361、本草典）：可商用、可改，但衍生数据必须同协议分发并署名 → 若入库，`wiki/` 相关页面需带署名与协议声明。
- **CC BY-NC-SA 3.0 IGO**（WHO 全部出版物）：WHO 官网明确「IGO 版只限政府间组织使用」，个人/企业应按 **CC BY-NC-SA 3.0 或 4.0** 的等价条款使用 → 可引用事实并署名，**不整篇分发**；基于其内容生成的衍生数据须以 CC BY-NC-SA 标注（与项目 MIT 并存时在文件头写明哪部分来自 WHO）。
- **CC BY 4.0**（AcuBench、AcuSim）：可入库，署名即可。
- **CC BY-NC-ND 4.0**（《针灸临床实践指南数据集》Scientific Data 2026）：**不可**改作、不可商用 → 只能阅读后用自己的话重写事实，不能整表搬运。
- **无许可仓库**（AcuKG、TCM-Ancient-Books）：默认"保留所有权利"→ 只能内部参考，不随产品分发。
- **AGPL-3.0**（meridian-atlas 上游，已在 `docs/source/`）：只引用事实数据，不复制代码；本项目 MIT 不受污染。
- **SNOMED CT / UBERON 编码**：有从属许可，不入库；只用中文穴名/主治文本。

## 复核要求

任何从 `ref/` 迁入 `data/tcm.db` 或 `wiki/` 的条目，必须满足：

1. 有 `source`（书名/标准号 + 版本 + 页码或 URL）；
2. 与至少一个第二来源交叉核对（例如 WHO 2008 ↔ GB/T 12346-2021）；
3. 差异不自行"择一"，而是两条都记，标 `conflict=true` 待人工裁决；
4. 迁移脚本写在 `scripts/`，可用 `npm run audit` 复核覆盖率。
