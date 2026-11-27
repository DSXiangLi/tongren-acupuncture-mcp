# P0 交互修复方案

> 来源：`docs/design/24-学习流程交互审计.md` §六。
> 此处为函数级方案摘要，供 coder agent 直接执行。

## P0-1 卡片上下穴 + 本经序号（I1）

改动文件：
- `server/server.ts`：`data://points` 映射补 `pointIndex: p.point_index ?? null`
- `src/point-callout.tsx`：副标题改 `经名 · 第 N 穴 / 共 M 穴`；底部加 `[‹ 上一穴] [下一穴 ›]`
- `src/mcp-app.tsx`：新增 `gotoAdjacentPoint(dir)`，键盘 `←` / `→` 绑定

验收：LI4 卡片含"第 5 穴 / 共 20 穴"；点下一穴 → `callout.code === "LI11"`

## P0-2 自测绑定上下文 + 答错揭晓（I2/I3/I17/I9-start_quiz）

改动文件：
- `src/mcp-app.tsx`：
  - 新增 `buildQuizPool()`：优先级 `当前经络` > `scopeCodes` > `highlightedPoints` > `QUIZ_POOL`
  - `answerQuiz`：`code === ""` 时不计 asked/correct
  - 答错后 `quizState.reveal = true`，出现 `[看这个穴]` 按钮
  - `ontoolinput` 补 `case "start_quiz"`：映射 `quiz` 到 `QuizState`
- `src/quiz-bar.tsx`：增选项按钮渲染（meridian/category 题型）、`[看这个穴]` 按钮

验收：选中 LU 后连开 5 题，`targetCode ∈ LU`；答错后 `[data-reveal]` 出现；点空白 `asked` 不变

## P0-3 读与展示分离（I4）

改动文件：
- `server/server.ts`：`query_point` / `query_by_meridian` 的 `present` 参数已有（`z.boolean().default(false)`）
- `src/mcp-app.tsx`：`ontoolinput` 的 `query_point` / `query_by_meridian` 分支改为 `if (args.present !== false)` 才触发 UI

验收：调 `query_point({code:"LI4"})` → `callouts.length === 0`；`present:true` → 卡片打开

## P0-4 搜索不夺焦（I5）

改动文件：
- `src/browse-panel.tsx`：删除 `onChange` 里的 `if (e.target.value) onLens("point")`

验收：症状视角输入"腰"→ 视角仍为 symptom，列表被过滤

## P0-5 卡片不被书架盖住（I6）

改动文件：
- `src/mcp-app.tsx`：`CalloutLayer` 的 `leftInset` 增加 `bookOpen ? Math.round(width * 0.35) + 12 : ...`

验收：1280×820 打开书架 + 打开 LI4 卡片 → 两矩形不相交

## P0-6 古籍跳转对书（I7）

改动文件：
- `src/point-callout.tsx`：每条条文一个 `[打开原书]`（`data-open-book={bookId}`），不再取 `books[0]`

验收：某穴有 ≥2 部书时，点第二条的"打开原书"→ `bookSel.bookId` = 该条 `bookId`

## P0-7 Esc 顺序（I8）

改动文件：
- `src/mcp-app.tsx`：Esc 顺序改为 `quiz` → `panel` → `aiResult` → `trace` → `scope` → `select`

验收：浮层 + 结果条同时存在 → 一次 Esc 后 `panel===null` 且 `aiResult` 仍非空

## P0-8 前端消费 start_quiz / trace_meridian（I9）

见 P0-2 的 `start_quiz` 部分。

`trace_meridian`：`ontoolinput` 的 `trace_meridian` 分支改为启动循行动画（不只是 `meridian_selected`）。

验收：AI 调 `start_quiz` → 自测模式启动；调 `trace_meridian` → 循行动画播放

---

## 注意事项

1. **每轮改动必须跑 `npm run test:ui`**（真实 MCP 协议 + 真鼠标 + 3D 内部快照断言）
2. **改完前端要验证构建指纹**：`APP_BUILD_ID` 变了宿主才会重新拉取；会话内走预览 `http://localhost:8080`
3. **只增不改既有交互语义**（除 4 处明确错误修正：I4/I5/I7/I8）
4. P0 全部不需要新增数据——`point_index` 已在库里、`start_quiz` 已写好、`meridian-info` 已带穴序
