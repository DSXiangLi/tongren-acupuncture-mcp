# Server 暴露模板：工具与资源注册

> 照 `server/server.ts` 现有模式。新增数据后，需要让 AI 和界面能访问到。

## 两种暴露方式

| 方式 | 用途 | 注册函数 | 例子 |
|---|---|---|---|
| Tool（工具） | 需要 AI 执行查询/过滤/计数 | `registerAppTool(server, name, meta, handler)` | `query_point`、`get_combination` |
| Resource（资源） | 需要 AI/界面 读取大块数据 | `server.registerResource(id, uri, meta, handler)` | `data://point-classics`、`data://books` |

判断口诀：**能一句话回答"哪些/多少/是不是"的 → Tool；需要"读一段才知道"的 → Resource**。

## Tool 注册模板

```typescript
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { getDB, queryAll, queryOne } from "./db.ts";

registerAppTool(server, "<tool_name>", {
  title: "工具标题",
  description: "一句话描述用途。说明前置条件（如需要 code 先用 search_points）。",
  inputSchema: z.object({
    param1: z.string().describe("参数说明"),
    param2: z.number().int().optional().describe("可选参数，默认值"),
  }),
  _meta: {},
}, async (args: any): Promise<CallToolResult> => {
  const db = await getDB();
  // 查询 DB
  const rows = queryAll(db, "SELECT ... WHERE ...", [args.param1]);

  // 构建返回
  return {
    content: [{ type: "text", text: `找到 ${rows.length} 条` }],
    structuredContent: { count: rows.length, data: rows },
  };
});
```

## Resource 注册模板

```typescript
server.registerResource(
  "data-<name>", "data://<name>",
  { mimeType: "application/json", description: "资源描述" },
  async () => {
    const db = await getDB();
    const rows = queryAll(db, "SELECT ...");
    return {
      contents: [{
        uri: "data://<name>",
        mimeType: "application/json",
        text: JSON.stringify({ count: rows.length, data: rows }),
      }],
    };
  }
);
```

## data://index 更新模板

`data://index` 是 AI 的阅读入口（`server/server.ts` 的 `data-index` 资源）。
新增数据类型后，在 markdown 里加一节：

```typescript
// 在 data://index 的 handler 里追加
const newCount = n("SELECT COUNT(*) AS n FROM <new_table>");
// 在 markdown 字符串里加：
md += `## N. <数据类型名>\n- 量：${newCount} 条\n- 工具：\`<tool_name>\`（说明）\n- 阅读：\`data://<resource_uri>\`\n`;
```

## 读与展示分离

工具分两类，**必须是两个工具，不能靠参数切换**：
- **查询工具**（`query_point`、`query_by_meridian`、`get_*`）：定义里只写 `_meta: {}`，
  不带 `ui.resourceUri`，也不要有 `present` 之类「可选展示」参数
- **UI 工具**（`show_point`、`highlight_points`、`trace_meridian`、`answer_question`）：
  定义与返回体都带 `UI_META`，直接改变界面

为什么不能合：宿主按**工具定义**判断要不要开视图，且是「每次调用新开一个实例」——
给查询工具挂 meta 做可选展示，结果是查一次弹一个窗口（详见 `docs/design/01-MCP-Server.md` 事故记录）。
新增工具时先明确它是哪类；查询工具不要在 `ontoolinput` 里改 UI。

## 注意事项

- App 前端通过 `ontoolinput` 消费工具返回的 `structuredContent`，新工具如果要驱动 UI，需要在 `src/mcp-app.tsx` 的 `ontoolinput` switch 里加 case
- 资源是 App 启动时一次性加载的，适合大块只读数据；工具是按需调用的，适合精确查询
- 工具的 `description` 是 AI 选择工具的主要依据，要写清楚前置条件和用途
