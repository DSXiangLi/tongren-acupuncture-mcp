# 01 — MCP Server

> MCP Server 是 App 的后端，注册工具和资源，读取 SQLite 固定数据和 wiki/ Markdown 知识库。

## 职责

- 注册 15 个 AI 可见 MCP 工具 + `data://` 资源（模型 / 穴位 / 古籍 / 关系 / 指南等）
- 注册 App HTML 资源（`ui://tcm-acupuncture/mcp-app.html`）
- 工具实现读取 `data/tcm.db`（固定数据）和 `wiki/`（知识库）
- 支持 HTTP + stdio 两种传输

## 文件

| 文件 | 职责 |
|---|---|
| `server/server.ts` | 工具/资源注册 |
| `server/main.ts` | 启动入口（HTTP + stdio） |
| `server/db.ts` | SQLite 查询层 |
| `server/wiki-reader.ts` | Wiki 文件读取 + grep 搜索 |

## 协议流

```
View (App) ←PostMessage→ Host (AppBridge) ←MCP Client→ Server
```

1. Host 创建 iframe 加载 App HTML（从 `registerAppResource` 获取）
2. App 用 `useApp` hook 初始化，调用 `connect()`
3. Host 发送 `sendToolInput` 带工具参数
4. App 通过 `ontoolinput` 接收，更新 UI
5. App 可 `callServerTool`（UI2UI）或 `updateModelContext`（UI→AI）
6. Host 发送 `sendToolResult`，App 通过 `ontoolresult` 接收

## 工具清单

### 面向 AI 的工具（模型可见，15 个）

| 工具 | 输入 | 输出 | 用途 / UI 行为 |
|---|---|---|---|
| `open_acupuncture_app` | initial_view, initial_points | app_ready | 打开 App（展示型） |
| `search_points` | q, limit | matches[] | 按编码/穴名/别名/拼音查穴（繁简归一，歧义标注；只读） |
| `query_point` | code, classic_limit, present | point 全维度 | 查穴详情；`present=true` 挂载视图并选中该穴 |
| `query_by_meridian` | meridian_id, present | meridian + points + course + channel | 按经查穴/循行/病候；`present=true` 挂载视图并切到该经 |
| `query_by_category` | category | points[] | 按穴类查穴（只读） |
| `query_by_region` | region | points[] + availableRegions | 按身体区域查穴（只读） |
| `get_classic_text` | point_code, classic_id, limit | entries[] | 按穴取多书古籍条文（只读） |
| `open_book` | book_id/classic_id, volume, anchor, highlight_terms | book + volume | 打开古籍阅读器（展示型） |
| `query_guideline` | disease, point_code, limit | guides[] | 现代循证临床指南（只读） |
| `get_combination` | disease, point_code, limit | combinations[] | 古方配穴方案（只读） |
| `highlight_points` | codes, colors? | highlighted | 3D 批量点亮（展示型） |
| `trace_meridian` | meridian_id | route | 经络循行动画（展示型） |
| `write_analysis_cards` | analysis_type, cards[] | written | 写入 AI 分析卡片（展示型） |
| `answer_question` | question, answer, points, meridians, classic_id, principle | 结构化回答 | AI 回答回填 + 3D 联动（展示型） |
| `start_quiz` | topic（meridian/category/location）, difficulty, meridian_id?, codes? | quiz | 自测；可按经络或穴位池限定题池（展示型） |

### 展示型 vs 查询型：谁带 `_meta.ui.resourceUri`

App 视图有**两级开关，缺一不可**：

1. **tools/list 的工具定义带 `_meta.ui.resourceUri`** —— 宿主（WorkBuddy 桌面版）在拿到
   工具列表时就 `classifyMcpTool()` 打标 `isApp`：只认工具定义里的这个字段。不带的工具
   被当成纯数据工具，**返回体里的 ui meta 连进入渲染分支的机会都没有**。
2. **CallToolResult 里的 `_meta.ui.resourceUri`** —— 决定这一次调用要不要真的挂/切视图。

按这两条分三类：

| 类型 | 工具 | 定义（tools/list） | 返回体 |
|---|---|---|---|
| 展示型 | `open_acupuncture_app`、`highlight_points`、`trace_meridian`、`open_book`、`answer_question`、`start_quiz`、`write_analysis_cards` | 带 | 恒带 `_meta: UI_META` |
| 查询 + 可选展示 | `query_point`、`query_by_meridian` | 带（否则宿主不认它「能」出界面） | 仅 `present=true` 时带 |
| 纯查询型 | `search_points`、`query_by_category`、`query_by_region`、`get_classic_text`、`get_combination`、`query_guideline` | 不带 | 不带（纯数据，避免界面乱跳） |

`UI_META` 是 `server/server.ts` 里的单一常量（`{ ui: { resourceUri: APP_URI } }`），不要再手写对象字面量。

**2026-11-30 事故**：`query_point` 只有 tools/list 的 `_meta: {}`、返回体也不带 ui meta，
学生说「指给我看」时前端 `applyToolInput` 派发的 `point_selected` 无人接收，界面根本不出现——
AI 却在回答里说「已打开」。当时只补了「返回体带 meta」，判据写成
「能不能看到取决于返回体」——**这个结论只对了一半**。

**2026-12-01 修正（根因）**：再问「为何 3D 没打开」，去反编译宿主找证据：

```js
function readMcpAppToolUiMetadata(e){ /* 读 e._meta.ui.resourceUri，兼容 e._meta["ui/resourceUri"] */ }
function classifyMcpTool(e){ let t = readMcpAppToolUiMetadata(e) !== undefined; return {...e, isApp: t}; }
```

`classifyMcpTool` 的入参是**工具定义**，不是调用结果。`query_point` 定义里是 `_meta: {}`
→ `isApp=false` → 11-30 那次修复在真宿主上等于没生效（本地预览宿主的挂载判据更宽松，
`test:ui` 因此一路绿）。改法：`query_point` / `query_by_meridian` 的工具定义也挂 `UI_META`，
返回体继续按 `present` 分流，才同时满足「只读不弹窗」和「present 真能挂载」。

判据（修正后）：
- **工具定义不带** → 永远看不到界面，`present=true` 也白搭；
- **定义带、返回体不带** → 宿主知道它「能」渲染，但这次不挂（不弹窗）；
- **定义带、返回体也带** → 挂载并切到目标穴位/经络。

### App-only 工具

当前没有 app-only 工具。3D 模型、穴位、古籍等 App 只读数据统一走 `data://` 资源
（`data://points`、`data://model/{system}/*`、`data://book/{bookId}/{vol}` 等），
避免 App 反向 `tools/call` 触发授权弹窗。

## 工具实现规范

每个工具的实现分两部分：
1. **数据获取**：从 `db.ts` 或 `wiki-reader.ts` 读数据
2. **返回格式**：`content`（text 兜底）+ `structuredContent`（结构化数据，驱动 UI）

### 数据来源分流

| 工具 | 数据来源 |
|---|---|
| `search_points` | db.ts（points.name_simp / aliases_simp / pinyin_key） |
| `query_point` | db.ts（points/location_facts/location_relations/point_categories/point_technique/point_indications_modern/point_classics/vessel_confluent/luo_vessels/meridian_channel/combinations）+ wiki 穴位页摘要 |
| `query_by_meridian` | db.ts（meridians/points/meridian_sections/meridian_channel） |
| `query_by_category` | db.ts（point_categories） |
| `query_by_region` | db.ts（location_facts.region，回退 points.region） |
| `get_classic_text` | db.ts（point_classics） |
| `open_book` | data/books/manifest.json + `data://book/{bookId}/{vol}` |
| `query_guideline` | db.ts（clinical_guidelines/guideline_points） |
| `get_combination` | db.ts（combinations/combination_points） |
| `trace_meridian` | db.ts（points） |
| `start_quiz` | db.ts（points/point_categories/meridians） |
| `highlight_points` / `write_analysis_cards` / `answer_question` | 无 DB 读取（仅返回结构化参数） |

## 关键实现细节

### registerAppTool 模式

```typescript
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer, type CallToolResult, type ReadResourceResult } from "@modelcontextprotocol/server";
import { z } from "zod";

const APP_URI = "ui://tcm-acupuncture/mcp-app.html";

export function createServer(db: Database, wiki: WikiReader): McpServer {
  const server = new McpServer({
    name: "TCM Acupuncture MCP App",
    version: "1.0.0",
  });

  // 主工具：打开 App
  registerAppTool(server, "open_acupuncture_app", {
    title: "中医针灸穴位 3D 模型",
    description: "打开交互式 3D 人体针灸模型。",
    inputSchema: z.object({
      initial_view: z.enum(["front","back","side"]).default("front"),
      initial_points: z.array(z.string()).optional(),
    }),
    outputSchema: z.object({ app_ready: z.boolean() }),
    _meta: UI_META,
  }, async ({ initial_points }) => ({
    content: [{ type:"text", text:"App opened" }],
    structuredContent: { app_ready: true, initial_points: initial_points || [] },
    _meta: UI_META,
  }));

  // ... 其他 17 个工具

  // 注册 App HTML 资源
  registerAppResource(server, APP_URI, APP_URI, {
    mimeType: RESOURCE_MIME_TYPE,
    description: "中医针灸 3D 交互 App",
  }, async () => {
    const html = await fs.readFile(path.join(DIST_DIR, "mcp-app.html"), "utf-8");
    return {
      contents: [{
        uri: APP_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: html,
        _meta: {
          ui: {
            csp: {
              "script-src": ["'self'", "'unsafe-inline'"],
              "style-src": ["'self'", "'unsafe-inline'"],
              "img-src": ["'self'", "data:"],
              "connect-src": ["'self'"],
            },
          },
        },
      }],
    };
  });

  return server;
}
```

### main.ts 启动

```typescript
import { createServer } from "./server.js";
import { Database } from "./db.js";
import { WikiReader } from "./wiki-reader.js";

const db = new Database("data/tcm.db");
const wiki = new WikiReader("wiki");
const server = createServer(db, wiki);

// HTTP 传输（用于 Host 连接）
// stdio 传输（用于 Claude Desktop 等本地集成）
```

### wiki-reader.ts 核心方法

```typescript
export class WikiReader {
  constructor(private wikiRoot: string) {}

  // 读单个 wiki 页面
  async readPage(relativePath: string): Promise<string> {
    return fs.readFile(path.join(this.wikiRoot, relativePath), "utf-8");
  }

  // 读穴位页面（按 code 定位文件）
  async readPointPage(code: string): Promise<string | null> {
    const pattern = `points/${code}-*.md`;
    const files = await glob(pattern, { cwd: this.wikiRoot });
    if (files.length === 0) return null;
    return this.readPage(files[0]);
  }

  // grep 搜索（Layer 1 精确搜索）
  async grep(query: string, scope?: string): Promise<string[]> {
    // 等价于: grep -rl "query" wiki/{scope}/
    // 返回匹配的文件路径列表
  }

  // 读 INDEX.md（Layer 2 语义定位）
  async readIndex(): Promise<string> {
    return this.readPage("INDEX.md");
  }

  // 提取 wikilink
  extractWikilinks(markdown: string): string[] {
    const regex = /\[\[([^\]]+)\]\]/g;
    const links: string[] = [];
    let match;
    while ((match = regex.exec(markdown)) !== null) {
      links.push(match[1].split("|")[0].split("#")[0]);
    }
    return links;
  }

  // 读古籍原文段落（按锚点）
  async readSourceAnchor(classicId: string, anchor: string): Promise<string | null> {
    const sourcePath = `sources/${classicId}`;
    const files = await glob(`${sourcePath}/**/*.md`, { cwd: this.wikiRoot });
    for (const file of files) {
      const content = await this.readPage(file);
      const regex = new RegExp(`<!-- anchor: ${anchor} -->(.*?)(?=<!-- anchor:|$)`, "s");
      const match = content.match(regex);
      if (match) return match[1].trim();
    }
    return null;
  }
}
```

## 依赖

```json
{
  "dependencies": {
    "@modelcontextprotocol/ext-apps": "^2.0.0",
    "@modelcontextprotocol/server": "^2.0.0",
    "@modelcontextprotocol/node": "^2.0.0",
    "@modelcontextprotocol/express": "^2.0.0",
    "better-sqlite3": "^11.0.0",
    "zod": "^4.2.0",
    "express": "^4.21.0",
    "cors": "^2.8.5",
    "glob": "^11.0.0"
  },
  "devDependencies": {
    "typescript": "^5.6.0",
    "tsx": "^4.19.0",
    "@types/node": "^22.0.0",
    "@types/express": "^5.0.0",
    "@types/cors": "^2.8.17",
    "@types/better-sqlite3": "^7.6.0"
  }
}
```

## npm scripts

```json
{
  "scripts": {
    "dev": "cross-env NODE_ENV=development concurrently 'cross-env INPUT=mcp-app.html vite build --watch' 'tsx --watch server/main.ts'",
    "build": "vite build && tsc -p tsconfig.server.json",
    "serve": "tsx server/main.ts",
    "check": "tsc --noEmit"
  }
}
```

## 验证标准

1. `npm run dev` 启动 Server，无报错
2. MCP Inspector（或 basic-host）可调用 `open_acupuncture_app` 工具
3. 工具返回的 `structuredContent` 包含正确数据
4. `query_point({ code: "LI4" })` 返回合谷的完整信息（坐标 + 定位 + 古籍 + 配伍）
5. `get_classic_text({ point_code: "LI4" })` 返回古籍条目
6. App HTML 资源可通过 `resources/read` 获取
