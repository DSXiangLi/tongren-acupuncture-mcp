# 中医针灸穴位 MCP App — 全面功能测试方案

> 2026-11-29 现行回归以 `npm run test:ui`（302 条，真实 MCP + 真鼠标 + 3D 快照）与 `npm run test:e2e`（32 条）为准；本文早期条目仅作历史参考。
> 2026-11-29 新增：批量高亮取景不侧视、名牌只给可见穴（射线可点）、引线端点 ≤2px、右侧机位选同侧实例。

> 日期：2026-11-07
> 基于架构审计结果编写，覆盖所有 Phase 的功能验收

## 一、测试分层

| 层 | 测试范围 | 方法 |
|---|---|---|
| L1 | 数据层（SQLite + Wiki） | 脚本验证 |
| L2 | MCP Server 工具 | HTTP 客户端调用 |
| L3 | 前端构建 | Vite build |
| L4 | 浏览器自动化 | Playwright 端到端 |

## 二、L1 数据层测试

### L1.1 SQLite 数据完整性
- [ ] points 表 413 行（362 标准 + 51 奇穴）
- [ ] meridians 表 14 行
- [ ] location_facts 362 行 + location_relations 656 行
- [ ] point_categories 84 行
- [ ] vessels 6 + vessel_members 54 + vessel_confluent 8
- [ ] luo_vessels 15
- [ ] combinations 5 + combination_points 16
- [ ] anatomy_systems 15 + anatomy_parts 2234
- [ ] LI4 合谷有坐标 + 原穴分类
- [ ] 所有穴位 code 唯一无重复

### L1.2 Wiki 完整性
- [ ] wiki/points/ 有 413 个 .md 文件
- [ ] wiki/meridians/ 有 14 个 .md 文件
- [ ] wiki/categories/ 有 7 个 .md 文件
- [ ] wiki/sources/ 有 4 个古籍原文文件
- [ ] INDEX.md 有 413 穴位条目
- [ ] lint-wiki.ts 4 项检查全通过（dead-links / completeness / index-sync / source-anchors）
- [ ] grep "合谷" wiki/ 返回穴位页+经络页+穴类页+索引页
- [ ] LI4 页面有古籍记载段落

### L1.3 3D 模型文件
- [ ] data/models/atlas.json 存在且可解析
- [ ] data/models/body-0.bin ~ body-14.bin 共 15 个文件
- [ ] data/models/meridian-surface.json 存在
- [ ] data/models/teaching-points.json 存在

## 三、L2 MCP Server 工具测试

### L2.1 Server 启动
- [ ] `npx tsx server/main.ts` 启动无报错
- [ ] 监听 http://localhost:3001/mcp
- [ ] initialize 返回 serverInfo.name = "TCM Acupuncture MCP App"

### L2.2 工具列表
- [ ] tools/list 返回 16 个工具
- [ ] 包含全部预期工具名

### L2.3 逐工具调用
- [ ] open_acupuncture_app → app_ready: true
- [ ] query_point(LI4) → 合谷 + 原穴 + 坐标
- [ ] query_by_meridian(LU) → 11 穴
- [ ] query_by_category(原) → 12 穴
- [ ] query_by_region(手背) → 返回穴位
- [ ] get_classic_text(LI4) → 古籍条目
- [ ] open_book → book_uri
- [ ] highlight_points([LI4,LR3]) → highlighted
- [ ] trace_meridian(LU) → route 11 点
- [ ] get_combination(消渴) → 5 方案
- [ ] write_analysis_cards → written: true
- [ ] load_body_model(0) → chunk 系统
- [ ] load_meridian_surface → loaded
- [ ] load_book_markdown(zhenjiu_dajeng/vol6.md) → content
- [ ] load_all_points → 413 穴
- [ ] start_quiz(meridian) → 题目
- [ ] start_quiz(meridian, meridian_id=LU) → 题目点属于 LU
- [ ] start_quiz(category) → 单选穴类（兼类穴不参与）
- [ ] start_quiz(location) → 3D 定位题
- [ ] start_quiz(codes=[LI4,LI11]) → 题目点限定在该池
- [ ] start_quiz(meridian, meridian_id=LU) 连续 6 次 → 全部 LU（限池生效）
- [ ] start_quiz(codes=[无效码]) → 回退全库仍出题，不返回「无法生成题目」
- [ ] start_quiz(category) 连续 12 次 → 全部单一穴类穴，正确类别在选项里
- [ ] start_quiz(location, difficulty=medium) → type=location、无选项、difficulty 回传
- [ ] start_quiz 返回体带 `_meta.ui.resourceUri`（展示型）

### L2.4 App HTML 资源
- [ ] resources/read(ui://tcm-acupuncture/mcp-app.html) 返回 HTML
- [ ] HTML 包含 root div

## 四、L3 前端构建测试

- [ ] `npx vite build` 成功无报错
- [ ] 输出 server/dist/mcp-app.html
- [ ] HTML 文件 < 2MB
- [ ] HTML 包含 Three.js 运行时代码

## 五、L4 浏览器自动化测试（Playwright）

### L4.1 页面加载
- [ ] 打开 MCP Host 页面 → App iframe 加载
- [ ] App 显示 "Connecting..." 然后连接成功
- [ ] 加载进度条显示（0% → 100%）

### L4.2 3D 模型渲染
- [ ] 页面中有 canvas 元素
- [ ] WebGLRenderer 成功创建（无 "无法启动 3D 视图" 错误）
- [ ] BodyParts3D 分块加载完成（进度 100%）
- [ ] 页面中可见 3D 人体模型
- [ ] OrbitControls 可旋转/缩放

### L4.3 穴位标记
- [ ] 页面中有穴位标记（绿色小球）
- [ ] 穴位标记数量 > 300
- [ ] 点击穴位标记 → 标注卡浮出
- [ ] 标注卡显示穴位名称和代码

### L4.4 标注卡交互
- [ ] compact 模式显示名称/经络/主治
- [ ] 点「详情」→ expanded 模式
- [ ] expanded 有 Tab 切换（基础/AI分析/神经）
- [ ] 点 × → 卡片关闭
- [ ] 点「古籍」→ 古籍抽屉滑入
- [ ] 旋转 3D → 标注卡跟随移动

### L4.5 底部工具栏
- [ ] 六工具按钮可见（针/灸/砭/指/刮/罐）
- [ ] 穴位/经络 toggle 按钮可切换
- [ ] 点「提问」→ 对话浮层浮出
- [ ] 点「典籍」→ 古籍抽屉滑入
- [ ] 对话浮层可输入并发送

### L4.6 古籍抽屉
- [ ] 抽屉从右滑入
- [ ] Markdown 渲染为 HTML（标题/引用块）
- [ ] 穴位名显示为链接（.point-link）
- [ ] 点穴位名链接 → 3D 高亮该穴
- [ ] 抽屉可拖拽调整宽度
- [ ] 点 × → 抽屉滑出

### L4.7 AI 驱动联动
- [ ] 调用 highlight_points 工具 → 3D 穴位高亮
- [ ] 调用 trace_meridian 工具 → 经络线高亮
- [ ] 调用 query_point 工具 → 标注卡浮出

### L4.7b 自测三种题型（本地出题，不依赖 AI）
- [ ] 底栏「自测」→ 答题条出现三个题型键（定位 / 归经 / 穴类）
- [ ] 切「归经」→ data-quiz-kind=meridian，4 个选项互不重复，选项含该穴 DB 真实归经
- [ ] 切「穴类」→ data-quiz-kind=category，选项数 == 库内 point_categories 种数
- [ ] 穴类题只抽单一穴类的穴（兼类穴的两类都算对，会误判）
- [ ] 选择题选对 → 「答对了」，成绩 1/1
- [ ] 「下一题」保持当前题型（不退回定位题）
- [ ] AI 出归经题 → 选对 → 「下一题」仍是归经题（4 选项，目标不落到 LI4）
- [ ] AI 出题中切「穴类」→ 真的出穴类题（空题池不能吃掉题型）
- [ ] 切回「定位」→ 无选项、data-quiz-kind=location
- [ ] AI 调 start_quiz(topic=meridian) 时，tool-input 不再被误判成 trace_meridian（不凭空播循行动画）

### L4.8 响应式
- [ ] 桌面分辨率（1920×1080）布局正确
- [ ] 平板分辨率（768×1024）布局适配
- [ ] 手机分辨率（375×667）布局适配

## 六、L5 技能层静态审计（`npm run audit:skill`）

- [ ] 每个 `skills/<name>/` 都有 SKILL.md
- [ ] frontmatter 有 name / description，name == 目录名
- [ ] description 长度 20–200 字
- [ ] 技能里 `tool(...)` 形式的工具名都在 `server/server.ts` 注册表（当前 16 个）
- [ ] 反引号里的工具名没有「差一个字母」的拼写错误（编辑距离 1）
- [ ] 引用的 `references/*.md` 都存在
- [ ] 技能里 `npm run x` 的脚本在 package.json 里存在
- [ ] 技能文档不写绝对路径
- [ ] 技能文档不含历史词（已修复 / 当前断点 / TODO）
- [ ] 反向覆盖：每个注册工具至少被一个技能提到（信息项）
- [ ] 负向自检：`SKILL_AUDIT_ROOT=<副本>` 注入违规后必须 FAIL（证明脚本不是空转）

