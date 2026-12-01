# 2026-12-01 answer_question 回填兜底

## 起因

用户先问「合谷穴在哪里」，再问「为何胃疼用合谷」。第二个问题我只在聊天框里讲解 + 画了张 SVG，
没有驱动 App。用户追问：「你为何没有把这个问题提交给 mcp-app 呢？」

- 行为层面的错：这类「为什么这么配」的问题，正规路径是 `answer_question`（AI 回填工具），
  把 `points` / `meridians` / `principle` 回填给 App，浮层显示回答 + 3D 点亮 + 切经。
- 代码层面的错：补调工具后查代码发现，`ontoolresult` 里**没有 `answer_question` 分支**，
  若宿主只推 tool-result，这条回填会静默失效（AI 的文字在聊天框里，学生看不出故障）。

## 改动

| 文件 | 改动 |
|---|---|
| `src/mcp-app.tsx` | `ontoolresult` 增 `answer` 判据分支，回放成同一次 tool-input；新增 `answeredByInputRef` 按答案正文去重 |
| `host/src/index.tsx` | 新增 `__host.callToolResultOnly()`（`runCall(..., skipInput=true)`），复现「只推 tool-result」的宿主 |
| `tests/e2e-ui.ts` | 新增第 [3b] 节：A 常规通道（5 条断言）+ B 只推 tool-result（3 条断言）；`TcmSnapshot` 增 `aiSelected` |
| `docs/design/32-冷启动直调展示工具.md` | 追加第 6 节（现状/方案/验收/实施记录/测试坑） |

## 结果

- `npm run build`：0 error
- `npm run test:ui`：**336 passed / 0 failed**
- [3b] 实测：`aiSelected=["LI4","ST36","CV12","PC6"]`、`focusedMeridian=LI`；只推 tool-result 时为
  `["ST36","CV12"]` / `ST`，浮层正文都在。

## 顺带记下的两条测试规则

1. `Escape` 只路由到有焦点的文档；`callTool` 之后没有点击时，必须先给 App 内元素焦点。
2. `answer_question` 会打开对话浮层（`panel="ask"`），Esc 层级是「面板 → AI 结果」，
   清 AI 结果层要按两次。
