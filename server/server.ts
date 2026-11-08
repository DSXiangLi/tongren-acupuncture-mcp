/**
 * server.ts — MCP Server 工具/资源注册
 * 注册 18 个 AI 可见工具 + 4 个 app-only 工具 + App HTML 资源
 */
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer, type CallToolResult, type ReadResourceResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { getDB, queryAll, queryOne, closeDB } from "./db.ts";
import { WikiReader } from "./wiki-reader.ts";

const SERVER_FILE = fileURLToPath(import.meta.url);
const DIST_DIR = SERVER_FILE.endsWith(".ts")
  ? join(dirname(SERVER_FILE), "dist")
  : dirname(SERVER_FILE);

const APP_URI = "ui://tcm-acupuncture/mcp-app.html";
const WIKI_ROOT = join(process.cwd(), "wiki");

export function createServer(): McpServer {
  const server = new McpServer({
    name: "TCM Acupuncture MCP App",
    version: "1.0.0",
    capabilities: { tools: {}, resources: {}, prompts: {} },
  });

  const wiki = new WikiReader(WIKI_ROOT);

  // === Main tool: open_acupuncture_app ===
  registerAppTool(server, "open_acupuncture_app", {
    title: "中医针灸穴位 3D 模型",
    description: "打开交互式 3D 人体针灸模型，可点击穴位/经络学习针灸。",
    inputSchema: z.object({
      initial_view: z.enum(["front", "back", "side"]).default("front"),
      initial_points: z.array(z.string()).optional(),
    }),
    _meta: { ui: { resourceUri: APP_URI } },
  }, async (args: any): Promise<CallToolResult> => {
    return {
      content: [{ type: "text", text: "App opened" }],
      structuredContent: {
        app_ready: true,
        initial_view: args.initial_view ?? "front",
        initial_points: args.initial_points ?? [],
      },
    };
  });

  // === query_point ===
  registerAppTool(server, "query_point", {
    title: "查询穴位",
    description: "查询穴位的完整信息：坐标、定位、穴类、古籍记载、配伍。",
    inputSchema: z.object({
      code: z.string().describe("穴位代码，如 LI4、ST36"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const point = queryOne(db, "SELECT * FROM points WHERE code = ?", [args.code]);
    if (!point) {
      return { content: [{ type: "text", text: `穴位 ${args.code} 未找到` }] };
    }
    const cats = queryAll(db, "SELECT category FROM point_categories WHERE point_code = ?", [args.code]);
    const loc = queryOne(db, "SELECT * FROM location_facts WHERE point_code = ?", [args.code]);
    const locRels = queryAll(db, "SELECT * FROM location_relations WHERE point_code = ? ORDER BY ordinal", [args.code]);
    const wikiPage = wiki.readPointPage(args.code);

    const result = {
      code: point.code,
      name: point.name,
      pinyin: point.pinyin,
      meridian: point.meridian_id,
      categories: cats.map((c: any) => c.category),
      position: { x: point.pos_x, y: point.pos_y, z: point.pos_z },
      location: { region: loc?.region, relations: locRels },
      wiki: wikiPage ? wikiPage.substring(0, 500) : null,
    };

    return {
      content: [{ type: "text", text: `${point.code} ${point.name}：${cats.map((c: any) => c.category).join(", ") || "无穴类"}` }],
      structuredContent: result,
    };
  });

  // === query_by_meridian ===
  registerAppTool(server, "query_by_meridian", {
    title: "按经络查询",
    description: "查询某经的全部穴位 + 经络信息。",
    inputSchema: z.object({
      meridian_id: z.string().describe("经络代码，如 LU、LI、ST"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const meridian = queryOne(db, "SELECT * FROM meridians WHERE id = ?", [args.meridian_id]);
    const points = queryAll(db,
      "SELECT code, name, pos_x, pos_y, pos_z, region FROM points WHERE meridian_id = ? AND catalog = 'standard' ORDER BY point_index",
      [args.meridian_id]);

    return {
      content: [{ type: "text", text: `${meridian?.name ?? args.meridian_id}：${points.length}穴` }],
      structuredContent: { meridian, points },
    };
  });

  // === query_by_category ===
  registerAppTool(server, "query_by_category", {
    title: "按穴类查询",
    description: "查询某穴类（井/荥/输/经/合/原/络）的所有穴位。",
    inputSchema: z.object({
      category: z.string().describe("穴类名称，如 井、荥、输、经、合、原、络"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const points = queryAll(db,
      `SELECT p.code, p.name, p.meridian_id, p.pos_x, p.pos_y, p.pos_z
       FROM points p JOIN point_categories c ON p.code = c.point_code
       WHERE c.category = ? ORDER BY p.meridian_id, p.point_index`,
      [args.category]);

    return {
      content: [{ type: "text", text: `穴类"${args.category}"：${points.length}穴` }],
      structuredContent: { category: args.category, points },
    };
  });

  // === query_by_region ===
  registerAppTool(server, "query_by_region", {
    title: "按区域查询",
    description: "查询某区域的穴位。",
    inputSchema: z.object({
      region: z.string().describe("区域名称，如 手背、前胸部"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const points = queryAll(db,
      "SELECT code, name, meridian_id, pos_x, pos_y, pos_z FROM points WHERE region = ? OR region LIKE ? ORDER BY meridian_id",
      [args.region, `%${args.region}%`]);

    return {
      content: [{ type: "text", text: `区域"${args.region}"：${points.length}穴` }],
      structuredContent: { region: args.region, points },
    };
  });

  // === get_classic_text ===
  registerAppTool(server, "get_classic_text", {
    title: "查询古籍记载",
    description: "获取某穴位在古籍中的记载。",
    inputSchema: z.object({
      point_code: z.string().describe("穴位代码，如 LI4"),
      classic_id: z.string().optional().describe("古籍ID，如 zhenjiu_dajeng"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const results = wiki.searchSourcesForCode(args.point_code);
    if (results.length === 0) {
      return { content: [{ type: "text", text: `未找到 ${args.point_code} 的古籍记载` }] };
    }
    return {
      content: [{ type: "text", text: `${args.point_code} 古籍记载：${results.length}条` }],
      structuredContent: { point_code: args.point_code, entries: results },
    };
  });

  // === open_book ===
  registerAppTool(server, "open_book", {
    title: "打开古籍",
    description: "打开古籍阅读器，定位到指定锚点。",
    inputSchema: z.object({
      classic_id: z.string().describe("古籍ID，如 zhenjiu_dajeng、lingshu"),
      anchor: z.string().optional().describe("锚点，如 LI4、meridian-LU"),
      highlight_terms: z.array(z.string()).optional(),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    return {
      content: [{ type: "text", text: `打开古籍 ${args.classic_id}` }],
      structuredContent: {
        book_uri: `wiki://sources/${args.classic_id}`,
        anchor: args.anchor,
        highlight_terms: args.highlight_terms ?? [],
      },
    };
  });

  // === highlight_points ===
  registerAppTool(server, "highlight_points", {
    title: "批量点亮穴位",
    description: "在3D模型上批量点亮指定穴位。",
    inputSchema: z.object({
      codes: z.array(z.string()).describe("穴位代码列表"),
      colors: z.record(z.string(), z.string()).optional().describe("穴位代码到颜色的映射"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    return {
      content: [{ type: "text", text: `点亮 ${args.codes.length} 个穴位` }],
      structuredContent: { highlighted: args.codes, colors: args.colors ?? {} },
    };
  });

  // === trace_meridian ===
  registerAppTool(server, "trace_meridian", {
    title: "经络循行动画",
    description: "在3D模型上播放经络循行动画。",
    inputSchema: z.object({
      meridian_id: z.string().describe("经络代码"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const meridian = queryOne(db, "SELECT * FROM meridians WHERE id = ?", [args.meridian_id]);
    const points = queryAll(db,
      "SELECT code, name, pos_x, pos_y, pos_z FROM points WHERE meridian_id = ? AND catalog = 'standard' ORDER BY point_index",
      [args.meridian_id]);
    return {
      content: [{ type: "text", text: `播放 ${meridian?.name ?? args.meridian_id} 循行动画` }],
      structuredContent: { meridian_id: args.meridian_id, route: points },
    };
  });

  // === get_combination ===
  registerAppTool(server, "get_combination", {
    title: "查询配穴方案",
    description: "获取某疾病/证型的配穴方案。",
    inputSchema: z.object({
      disease: z.string().describe("疾病名称，如 消渴"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const combos = queryAll(db, "SELECT * FROM combinations WHERE disease LIKE ?", [`%${args.disease}%`]);
    const result = combos.map((c: any) => {
      const points = queryAll(db, "SELECT point_code, role FROM combination_points WHERE combination_id = ?", [c.id]);
      return { ...c, points };
    });
    return {
      content: [{ type: "text", text: `配穴方案：${result.length}条` }],
      structuredContent: { disease: args.disease, combinations: result },
    };
  });

  // === write_analysis_cards ===
  registerAppTool(server, "write_analysis_cards", {
    title: "写入分析卡片",
    description: "AI 分析结果写入卡片。",
    inputSchema: z.object({
      analysis_type: z.string(),
      cards: z.array(z.object({
        title: z.string(),
        content: z.string(),
      })),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    return {
      content: [{ type: "text", text: `写入 ${args.cards.length} 张分析卡片` }],
      structuredContent: { written: true, count: args.cards.length },
    };
  });

  // === App-only tools (hidden from model) ===
  registerAppTool(server, "load_body_model", {
    title: "加载 3D 人体模型",
    description: "加载 BodyParts3D 分块数据。",
    inputSchema: z.object({
      chunk: z.number().describe("分块编号 0-14"),
    }),
    _meta: { visibility: ["app"] },
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const systems = queryAll(db, "SELECT * FROM anatomy_systems");
    const chunkSystems = systems.filter((s: any) => {
      const parts = queryAll(db, "SELECT * FROM anatomy_parts WHERE system = ? AND chunk = ?", [s.id, args.chunk]);
      return parts.length > 0;
    });
    return {
      content: [{ type: "text", text: `加载分块 ${args.chunk}` }],
      structuredContent: { chunk: args.chunk, systems: chunkSystems },
    };
  });

  registerAppTool(server, "load_meridian_surface", {
    title: "加载经络皮肤投影",
    description: "加载预计算的经络皮肤投影数据。",
    inputSchema: z.object({}),
    _meta: { visibility: ["app"] },
  }, async (): Promise<CallToolResult> => {
    const surfacePath = join(process.cwd(), "data", "models", "meridian-surface.json");
    if (!existsSync(surfacePath)) {
      return { content: [{ type: "text", text: "经络皮肤投影数据未找到" }] };
    }
    const data = readFileSync(surfacePath, "utf-8");
    return {
      content: [{ type: "text", text: "经络皮肤投影已加载" }],
      structuredContent: { loaded: true, data_size: data.length },
    };
  });

  registerAppTool(server, "load_book_markdown", {
    title: "加载古籍 Markdown",
    description: "加载古籍原文 Markdown 文件内容。",
    inputSchema: z.object({
      path: z.string().describe("相对 wiki/sources/ 的文件路径"),
    }),
    _meta: { visibility: ["app"] },
  }, async (args: any): Promise<CallToolResult> => {
    const filePath = join(process.cwd(), "wiki", "sources", args.path);
    if (!existsSync(filePath)) {
      return { content: [{ type: "text", text: `文件未找到: ${args.path}` }] };
    }
    const content = readFileSync(filePath, "utf-8");
    return {
      content: [{ type: "text", text: `加载 ${args.path}` }],
      structuredContent: { path: args.path, content, size: content.length },
    };
  });

  registerAppTool(server, "load_all_points", {
    title: "加载全部穴位坐标",
    description: "加载全部穴位 3D 坐标数据，供前端渲染穴位标记。",
    inputSchema: z.object({}),
    _meta: {},
  }, async (): Promise<CallToolResult> => {
    const db = await getDB();
    const points = queryAll(db,
      "SELECT code, name, meridian_id, pos_x, pos_y, pos_z, normal_x, normal_y, normal_z, bilateral, catalog FROM points ORDER BY meridian_id, point_index");
    return {
      content: [{ type: "text", text: `加载 ${points.length} 穴位` }],
      structuredContent: {
        count: points.length,
        points: points.map((p: any) => ({
          code: p.code, name: p.name, meridianId: p.meridian_id,
          position: [p.pos_x, p.pos_y, p.pos_z],
          normal: [p.normal_x ?? 0, p.normal_y ?? 0, p.normal_z ?? 1],
          midline: p.bilateral === 0,
        })),
      },
    };
  });

  registerAppTool(server, "start_quiz", {
    title: "自测模式",
    description: "生成针灸自测题目，随机出题供用户在 3D 模型上作答。",
    inputSchema: z.object({
      topic: z.string().describe("主题：meridian / category / location"),
      difficulty: z.enum(["easy", "medium", "hard"]).default("easy"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const topic = args.topic || "meridian";
    const difficulty = args.difficulty || "easy";

    let question: any = null;
    if (topic === "meridian") {
      const meridians = queryAll(db, "SELECT id, name FROM meridians ORDER BY RANDOM() LIMIT 1");
      if (meridians.length > 0) {
        const m = meridians[0];
        const points = queryAll(db,
          "SELECT code, name FROM points WHERE meridian_id = ? AND catalog = 'standard' ORDER BY RANDOM() LIMIT 1", [m.id]);
        if (points.length > 0) {
          // Get 3 wrong options from other meridians
          const wrongOptions = queryAll(db,
            "SELECT id as code, name FROM meridians WHERE id != ? ORDER BY RANDOM() LIMIT 3", [m.id]);
          const options = [m.id, ...wrongOptions.map((w: any) => w.code)];
          // Shuffle
          options.sort(() => Math.random() - 0.5);
          question = {
            type: "meridian",
            question: `穴位「${points[0].name}（${points[0].code}）」属于哪条经络？`,
            point_code: points[0].code,
            point_name: points[0].name,
            correct_answer: m.id,
            correct_name: m.name,
            options: options.map((code: string) => {
              const mer = queryOne(db, "SELECT name FROM meridians WHERE id = ?", [code]);
              return { code, name: mer?.name ?? code };
            }),
          };
        }
      }
    } else if (topic === "category") {
      const cats = queryAll(db, "SELECT DISTINCT category FROM point_categories ORDER BY RANDOM() LIMIT 1");
      if (cats.length > 0) {
        const cat = cats[0].category;
        const points = queryAll(db,
          `SELECT p.code, p.name, p.meridian_id FROM points p
           JOIN point_categories c ON p.code = c.point_code
           WHERE c.category = ? ORDER BY RANDOM() LIMIT 1`, [cat]);
        if (points.length > 0) {
          question = {
            type: "category",
            question: `穴位「${points[0].name}（${points[0].code}）」属于哪个穴类？`,
            point_code: points[0].code,
            correct_answer: cat,
            options: ["井", "荥", "输", "经", "合", "原", "络"].sort(() => Math.random() - 0.5),
          };
        }
      }
    }

    if (!question) {
      return { content: [{ type: "text", text: "无法生成题目" }] };
    }
    return {
      content: [{ type: "text", text: question.question }],
      structuredContent: { quiz: question, difficulty },
    };
  });

  // === Register App HTML resource ===
  registerAppResource(server, APP_URI, APP_URI,
    { mimeType: RESOURCE_MIME_TYPE, description: "中医针灸 3D 交互 App" },
    async (): Promise<ReadResourceResult> => {
      const htmlPath = join(DIST_DIR, "mcp-app.html");
      let html = "<html><body><h1>TCM Acupuncture App</h1><p>Connecting...</p></body></html>";
      if (existsSync(htmlPath)) {
        html = readFileSync(htmlPath, "utf-8");
      }
      // Inject server origin so the App iframe can fetch static files
      // from the MCP server (not the sandbox origin)
      const serverOrigin = `http://localhost:${process.env.PORT ?? "3001"}`;
      html = html.replace("<head>", `<head><script>window.__MCP_SERVER_ORIGIN__ = "${serverOrigin}";</script>`);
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
                // Use connectDomains (not connect-src) per MCP sandbox CSP spec
                "connectDomains": [serverOrigin],
                "resourceDomains": [serverOrigin],
              },
            },
          },
        }],
      };
    }
  );

  return server;
}
