# 01 — MCP Server

> MCP Server 是 App 的后端，注册工具和资源，读取 SQLite 固定数据和 wiki/ Markdown 知识库。

## 职责

- 注册 18 个面向 AI 的 MCP 工具 + 4 个 app-only 工具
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

### 面向 AI 的工具（模型可见）

| 工具 | 输入 | 输出 | UI 行为 |
|---|---|---|---|
| `open_acupuncture_app` | initial_view, initial_points | app_ready | 打开 App |
| `query_point` | code | point 全维度 | 点亮+标注卡 |
| `query_by_symptom` | symptom | points[] | 批量点亮+卡片推荐模式 |
| `query_by_meridian` | meridian_id | meridian + points | 高亮经络+信息卡 |
| `query_by_category` | category | points[] | 按穴类批量标记 |
| `query_by_region` | region | points[] | 高亮区域穴位 |
| `query_by_nerve` | nerve/segment | points[] | 神经节段穴 |
| `query_by_time` | timestamp | meridian + points | 子午流注旺经 |
| `get_classic_text` | classic_id, point_code, keyword | entries[] | 返回古籍条目 |
| `open_book` | classic_id, anchor, highlight_terms | book_uri | 抽屉滑入 |
| `get_combination` | disease/pattern | combination | 配穴方案+多色标记 |
| `get_point_relations` | code | relations | 关系网络 |
| `compare_points` | codes[] | comparison | 对比分析+写卡片 |
| `highlight_points` | codes[], colors? | — | 3D 批量点亮 |
| `trace_meridian` | meridian_id | — | 循行动画 |
| `write_analysis_cards` | analysis_type, cards[] | written | 写入 AI 卡片 |
| `annotate_text` | text, context | annotation | 书籍段落注释 |
| `start_quiz` | topic, difficulty | quiz | 自测模式 |

### App-only 工具（`visibility: ["app"]`，对模型隐藏）

| 工具 | 用途 |
|---|---|
| `load_body_model` | 按需加载 BodyParts3D 分块（chunked 模式） |
| `load_meridian_surface` | 加载预计算经络皮肤投影 |
| `save_view_state` | 保存相机/选中状态（localStorage 持久化用 viewUUID） |
| `load_book_markdown` | 加载古籍 Markdown 原文 |

## 工具实现规范

每个工具的实现分两部分：
1. **数据获取**：从 `db.ts` 或 `wiki-reader.ts` 读数据
2. **返回格式**：`content`（text 兜底）+ `structuredContent`（结构化数据，驱动 UI）

### 数据来源分流

| 工具 | 数据来源 |
|---|---|
| `query_point` | db.ts（坐标/定位/穴类）+ wiki-reader.ts（古籍记载/配伍/原理） |
| `query_by_symptom` | wiki-reader.ts grep wiki/symptoms/ |
| `query_by_meridian` | db.ts（经络+穴位序列）+ wiki-reader.ts（循行/歌诀） |
| `query_by_category` | db.ts（point_categories 表） |
| `query_by_region` | db.ts（location_facts.region） |
| `query_by_nerve` | db.ts（innervation 表） |
| `get_classic_text` | wiki-reader.ts grep wiki/classics/ + wiki/sources/ |
| `open_book` | wiki-reader.ts 读 sources/ Markdown |
| `get_combination` | wiki-reader.ts 读 wiki/principles/ |
| `get_point_relations` | wiki-reader.ts 读穴位页面的 wikilink |
| `compare_points` | wiki-reader.ts + LLM 分析 |
| `annotate_text` | LLM 生成（调用 thai 模型） |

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
    _meta: { ui: { resourceUri: APP_URI } },
  }, async ({ initial_points }) => ({
    content: [{ type:"text", text:"App opened" }],
    structuredContent: { app_ready: true, initial_points: initial_points || [] },
    _meta: { viewUUID: crypto.randomUUID() },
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
