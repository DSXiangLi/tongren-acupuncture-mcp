/**
 * server.ts — MCP Server 工具/资源注册
 * 注册 18 个 AI 可见工具 + 4 个 app-only 工具 + App HTML 资源
 */
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer, type CallToolResult, type ReadResourceResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { getDB, queryAll, queryOne, closeDB } from "./db.ts";
import { WikiReader, CLASSIC_CATALOG, listClassics } from "./wiki-reader.ts";
import { WIKI_DIR, MODELS_DIR, DATA_DIR, REGIONS_PATH } from "./paths.ts";

const SERVER_FILE = fileURLToPath(import.meta.url);
const DIST_DIR = SERVER_FILE.endsWith(".ts")
  ? join(dirname(SERVER_FILE), "dist")
  : dirname(SERVER_FILE);

const APP_URI = "ui://tcm-acupuncture/mcp-app.html";
const WIKI_ROOT = WIKI_DIR;

// === 数据路径（模块级，供 body/wiki 预读缓存复用，避免每次连接重建 server 时重复读盘） ===
const BODY_BIN_PATH = join(MODELS_DIR, "body-simple.bin");
const ATLAS_PATH = join(MODELS_DIR, "atlas-simple.json");
const SURFACE_PATH = join(MODELS_DIR, "meridian-surface.json");
const EXTRA_PATH = join(MODELS_DIR, "extra-surface.json");
const RELATIONS_PATH = join(DATA_DIR, "relations.json");
const CHUNK_SIZE = 512 * 1024; // 512KB per chunk（base64 后 ~700KB，块数 31→16，兼顾单条消息体积安全）

// body 分块 base64 预编码缓存（7.92MB → 8 段 base64，只编码一次）
let cachedBodyChunks: string[] | null = null;
let cachedBodyByteLength = 0;
// wiki 穴位页全文缓存（避免每次 data://points 请求重读 420 个文件）
let cachedPointWiki: Map<string, string> | null = null;

function getBodyChunks(): { chunks: string[]; byteLength: number } {
  if (cachedBodyChunks) return { chunks: cachedBodyChunks, byteLength: cachedBodyByteLength };
  const buf = existsSync(BODY_BIN_PATH) ? readFileSync(BODY_BIN_PATH) : null;
  const chunks: string[] = [];
  if (buf) {
    for (let i = 0; i < buf.length; i += CHUNK_SIZE) {
      chunks.push(buf.subarray(i, Math.min(i + CHUNK_SIZE, buf.length)).toString("base64"));
    }
  }
  cachedBodyChunks = chunks;
  cachedBodyByteLength = buf?.length ?? 0;
  return { chunks, byteLength: cachedBodyByteLength };
}

/** 从 wiki 页提取某个 `## 标题` 段落的正文（不含标题行，截到下一个 `## `） */
function extractWikiSection(md: string, heading: string): string {
  const idx = md.indexOf(`## ${heading}`);
  if (idx < 0) return "";
  const rest = md.slice(idx + heading.length + 3);
  const end = rest.indexOf("\n## ");
  return (end >= 0 ? rest.slice(0, end) : rest).trim();
}

/** 建立 code → wiki 页全文 的映射（一次性读取 points/ 目录，结果缓存） */
function buildPointWikiMap(): Map<string, string> {
  const map = new Map<string, string>();
  const dir = join(WIKI_ROOT, "points");
  if (!existsSync(dir)) return map;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".md")) continue;
    const content = readFileSync(join(dir, f), "utf-8").replace(/\r\n/g, "\n");
    const m = content.match(/^code:\s*(\S+)/m);
    if (m) map.set(m[1], content);
  }
  return map;
}

function getPointWikiMap(): Map<string, string> {
  if (!cachedPointWiki) cachedPointWiki = buildPointWikiMap();
  return cachedPointWiki;
}

export function createServer(): McpServer {
  const server = new McpServer({
    name: "TCM Acupuncture MCP App",
    version: "1.0.0",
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
      // 关键：WorkBuddy 接入文档要求 CallToolResult 里也带 _meta.ui.resourceUri，
      // 宿主据此在工具调用时渲染 widget（仅有 tools/list 里的定义 meta 不够）。
      _meta: { ui: { resourceUri: APP_URI } },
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
    const results = wiki.searchSourcesForCode(args.point_code, args.classic_id);
    if (results.length === 0) {
      return { content: [{ type: "text", text: `未找到 ${args.point_code} 的古籍记载` }] };
    }
    return {
      content: [{ type: "text", text: `${args.point_code} 古籍记载：${results.length}条` }],
      structuredContent: { point_code: args.point_code, classic_id: args.classic_id ?? null, entries: results },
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
    const entry = CLASSIC_CATALOG[args.classic_id];
    return {
      content: [{ type: "text", text: `打开古籍 ${entry?.name ?? args.classic_id}` }],
      structuredContent: {
        classic_id: args.classic_id,
        classic_name: entry?.name ?? args.classic_id,
        files: entry?.files ?? [],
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

  // === 数据资源（readServerResource 免授权，替代 callServerTool 数据通道） ===
  // WorkBuddy 安全模型：App 反向 tools/call 会弹授权，反向 resources/read 免授权。
  // 因此 3D 模型/表面投影/穴位/古籍等 App 只读数据统一走 resource。
  // body 分块 base64 已模块级预编码缓存，这里直接取。
  const { chunks: bodyChunks, byteLength: bodyByteLength } = getBodyChunks();
  const bodyTotalChunks = bodyChunks.length;

  // manifest：数据元信息（body 分块数 + 古籍列表）
  server.registerResource(
    "data-manifest", "data://manifest",
    { mimeType: "application/json", description: "3D 模型与古籍数据元信息" },
    async () => ({
      contents: [{
        uri: "data://manifest", mimeType: "application/json",
        text: JSON.stringify({
          body: { totalChunks: bodyTotalChunks, chunkSize: CHUNK_SIZE, byteLength: bodyByteLength },
          classics: listClassics(),
        }),
      }],
    }),
  );

  // 关系图：穴位↔症状↔原理↔配伍↔经络（App 启动时一次性加载，关系跳转零网络往返）
  server.registerResource(
    "data-relations", "data://relations",
    { mimeType: "application/json", description: "穴位知识关系图（症状/原理/配伍/表里经）" },
    async () => ({
      contents: [{
        uri: "data://relations", mimeType: "application/json",
        text: existsSync(RELATIONS_PATH) ? readFileSync(RELATIONS_PATH, "utf-8") : '{"symptoms":{},"principles":{},"pointRelations":{}}',
      }],
    }),
  );

  // 区域归一化：穴位 → 身体区域（App 端做「只看某个部位」的过滤）
  server.registerResource(
    "data-regions", "data://regions",
    { mimeType: "application/json", description: "穴位身体区域归一化表" },
    async () => ({
      contents: [{
        uri: "data://regions",
        mimeType: "application/json",
        text: existsSync(REGIONS_PATH) ? readFileSync(REGIONS_PATH, "utf-8") : '{"regions":[],"byPoint":{}}',
      }],
    }),
  );

  // atlas 索引
  server.registerResource(
    "data-atlas", "data://atlas",
    { mimeType: "application/json", description: "3D 模型 atlas 索引" },
    async () => ({
      contents: [{
        uri: "data://atlas", mimeType: "application/json",
        text: existsSync(ATLAS_PATH) ? readFileSync(ATLAS_PATH, "utf-8") : "{}",
      }],
    }),
  );

  // body 二进制分块（base64 已预编码，直接返回缓存，避免每次请求重复编码）
  for (let i = 0; i < bodyTotalChunks; i++) {
    const chunk = i;
    server.registerResource(
      `data-body-${i}`, `data://body/${i}`,
      { mimeType: "application/json", description: `3D 模型二进制分块 ${i + 1}/${bodyTotalChunks}` },
      async () => ({
        contents: [{
          uri: `data://body/${chunk}`, mimeType: "application/json",
          text: JSON.stringify({ chunk, base64: bodyChunks[chunk] }),
        }],
      }),
    );
  }

  // 标准穴皮肤投影
  server.registerResource(
    "data-meridian-surface", "data://meridian-surface",
    { mimeType: "application/json", description: "标准穴经络皮肤投影" },
    async () => ({
      contents: [{
        uri: "data://meridian-surface", mimeType: "application/json",
        text: existsSync(SURFACE_PATH) ? readFileSync(SURFACE_PATH, "utf-8") : '{"points":[],"paths":[]}',
      }],
    }),
  );

  // 奇穴皮肤投影
  server.registerResource(
    "data-extra-surface", "data://extra-surface",
    { mimeType: "application/json", description: "奇穴经络皮肤投影" },
    async () => ({
      contents: [{
        uri: "data://extra-surface", mimeType: "application/json",
        text: existsSync(EXTRA_PATH) ? readFileSync(EXTRA_PATH, "utf-8") : '{"points":[]}',
      }],
    }),
  );

  // 全部穴位（DB 动态查询 + wiki 主治/定位），App 本地一次性加载，
  // 点击穴位时无需反向 callServerTool（避免 WorkBuddy 授权弹窗与对话噪音）。
  server.registerResource(
    "data-points", "data://points",
    { mimeType: "application/json", description: "全部穴位完整信息（坐标/穴类/定位/主治）" },
    async () => {
      const db = await getDB();
      const points = queryAll(db,
        "SELECT code, name, pinyin, meridian_id, point_index, pos_x, pos_y, pos_z, normal_x, normal_y, normal_z, bilateral, aliases, standard_clause, standard_page, catalog FROM points ORDER BY meridian_id, point_index");

      // 穴类（井/荥/输…）
      const catRows = queryAll(db, "SELECT point_code, category FROM point_categories");
      const catMap = new Map<string, string[]>();
      for (const c of catRows) {
        if (!catMap.has(c.point_code)) catMap.set(c.point_code, []);
        catMap.get(c.point_code)!.push(c.category);
      }

      // 定位区域
      const locRows = queryAll(db, "SELECT point_code, region, clause FROM location_facts");
      const locMap = new Map<string, { region: string; clause: string | null }>();
      for (const l of locRows) locMap.set(l.point_code, { region: l.region, clause: l.clause });

      // 骨度关系（"距前正中线旁开 6 寸" 这类可读事实）
      const relRows = queryAll(
        db,
        "SELECT point_code, kind, reference, direction, cun, space, line_names, detail FROM location_relations ORDER BY point_code, ordinal",
      );
      const relMap = new Map<string, string[]>();
      for (const r of relRows) {
        const parts: string[] = [];
        // 6 种 kind 都要覆盖：intercostal 只有 space（"第 3 肋间隙"），axis 在 reference（"腋中线"）
        if (r.kind === "distance") parts.push(`距${r.reference ?? ""}${r.direction ?? ""}${r.cun ?? ""}寸`);
        else if (r.kind === "level") parts.push(r.reference ?? "");
        else if (r.kind === "anatomical") parts.push(r.detail ?? "");
        else if (r.kind === "intercostal") parts.push(r.space ? `第${r.space}肋间隙` : "");
        else if (r.kind === "axis") parts.push(r.reference ?? "");
        else parts.push(r.line_names ?? "");   // line：字段全空，无信息可展示
        const text = parts.filter(Boolean).join("");
        if (!text) continue;
        const list = relMap.get(r.point_code) ?? [];
        if (!list.includes(text)) list.push(text);
        relMap.set(r.point_code, list);
      }

      // 古籍刺灸法（甲乙经卷三）：一穴可能多条，取首条并标记禁忌
      const techRows = queryAll(db, "SELECT point_code, needle, moxa, volume, chapter FROM point_technique ORDER BY id");
      const techMap = new Map<string, { needle: string; moxa: string; source: string; forbidden: boolean }>();
      for (const t of techRows) {
        if (techMap.has(t.point_code)) continue;
        const forbidden = /禁|不可/.test(`${t.needle ?? ""}${t.moxa ?? ""}`);
        techMap.set(t.point_code, {
          needle: t.needle ?? "", moxa: t.moxa ?? "",
          source: `针灸甲乙经·${t.volume ?? "卷三"}·${t.chapter ?? "诸穴"}`,
          forbidden,
        });
      }

      // 现代主治（WHO 2008，带页码）
      const modernRows = queryAll(db, "SELECT point_code, indications, page FROM point_indications_modern");
      const modernMap = new Map<string, { text: string; page: number | null }>();
      for (const m of modernRows) modernMap.set(m.point_code, { text: m.indications, page: m.page });

      // 八脉交会（8 组，双向登记：每穴既记所属奇经，也记配对穴）
      const confRows = queryAll(
        db,
        `SELECT c.point_code, c.vessel_id, v.name AS vessel_name, c.pair_point_code, p.name AS pair_name,
                m.name AS meridian_name
         FROM vessel_confluent c
         LEFT JOIN vessels v ON v.id = c.vessel_id
         LEFT JOIN meridians m ON m.id = c.vessel_id
         LEFT JOIN points p ON p.code = c.pair_point_code`,
      );
      const confMap = new Map<string, { vesselId: string; vesselName: string; pairCode: string; pairName: string }>();
      for (const c of confRows) {
        if (confMap.has(c.point_code)) continue;
        confMap.set(c.point_code, {
          vesselId: c.vessel_id ?? "",
          // vessels 表只有 6 条奇经，任/督在 meridians 里；两者都取不到才退回 id
          vesselName: c.vessel_name ?? c.meridian_name ?? c.vessel_id ?? "",
          pairCode: c.pair_point_code ?? "",
          pairName: c.pair_name ?? c.pair_point_code ?? "",
        });
      }

      // 十五络脉（每穴只取自己的络脉条）
      const luoRows = queryAll(db, "SELECT point_code, name, connection, excerpt FROM luo_vessels");
      const luoMap = new Map<string, { name: string; connection: string; excerpt: string }>();
      for (const l of luoRows) {
        luoMap.set(l.point_code, { name: l.name ?? "", connection: l.connection ?? "", excerpt: l.excerpt ?? "" });
      }

      // 重复穴位登记（只登记不删行）：UI 据此不再展示重复项
      const dupRows = queryAll(db, "SELECT point_code, canonical_code, reason FROM point_duplicates");
      const dupMap = new Map<string, { canonical: string; reason: string }>();
      for (const d of dupRows) dupMap.set(d.point_code, { canonical: d.canonical_code, reason: d.reason ?? "" });

      // wiki 页：主治 + 定位（模块级缓存）
      const wikiMap = getPointWikiMap();

      const mapped = points.map((p: any) => {
        const wiki = wikiMap.get(p.code) ?? "";
        const loc = locMap.get(p.code);
        const region = loc?.region ?? "";
        const locationText = (wiki.match(/- \*\*定位\*\*[：:]\s*(.+)/)?.[1] ?? "").trim();
        return {
          code: p.code,
          name: p.name,
          catalog: p.catalog ?? "standard",
          pinyin: p.pinyin ?? "",
          meridianId: p.meridian_id,
          position: [p.pos_x, p.pos_y, p.pos_z],
          normal: [p.normal_x ?? 0, p.normal_y ?? 0, p.normal_z ?? 1],
          midline: p.bilateral === 0,
          categories: catMap.get(p.code) ?? [],
          region,
          location: locationText || region,
          aliases: p.aliases ? JSON.parse(p.aliases) : [],
          standardClause: p.standard_clause ?? "",
          standardPage: p.standard_page ?? null,
          locationClause: loc?.clause ?? "",
          locationRelations: relMap.get(p.code) ?? [],
          indicationsModern: modernMap.get(p.code)?.text ?? "",
          indicationsModernPage: modernMap.get(p.code)?.page ?? null,
          technique: techMap.get(p.code) ?? null,
          confluent: confMap.get(p.code) ?? null,
          luo: luoMap.get(p.code) ?? null,
          duplicateOf: dupMap.get(p.code) ?? null,
          keyIndications: extractWikiSection(wiki, "主治"),
        };
      });
      return {
        contents: [{ uri: "data://points", mimeType: "application/json", text: JSON.stringify({ count: mapped.length, points: mapped }) }],
      };
    },
  );

  // 按穴古籍条文（多书，带书名/卷/篇）：一次下发，App 本地按 code 建索引
  server.registerResource(
    "data-point-classics", "data://point-classics",
    { mimeType: "application/json", description: "按穴位聚合的多书古籍条文（书名/卷/篇/原文）" },
    async () => {
      const db = await getDB();
      const rows = queryAll(
        db,
        "SELECT point_code, book_name, volume, chapter, excerpt FROM point_classics ORDER BY point_code, book_name, id",
      );
      const byPoint: Record<string, Array<{ book: string; volume: string; chapter: string; excerpt: string }>> = {};
      for (const r of rows) {
        (byPoint[r.point_code] ??= []).push({
          book: r.book_name ?? "", volume: r.volume ?? "", chapter: r.chapter ?? "", excerpt: r.excerpt ?? "",
        });
      }
      return {
        contents: [{ uri: "data://point-classics", mimeType: "application/json", text: JSON.stringify({ count: rows.length, byPoint }) }],
      };
    },
  );

  // 古籍原文（每本一个 resource）
  for (const [id, entry] of Object.entries(CLASSIC_CATALOG)) {
    server.registerResource(
      `data-book-${id}`, `data://book/${id}`,
      { mimeType: "application/json", description: `${entry.name} 古籍原文` },
      async () => {
        const classic = wiki.readClassic(id);
        return {
          contents: [{
            uri: `data://book/${id}`, mimeType: "application/json",
            text: JSON.stringify({
              name: classic?.name ?? entry.name,
              files: classic?.files ?? entry.files,
              content: classic?.content ?? "",
            }),
          }],
        };
      },
    );
  }

  registerAppTool(server, "answer_question", {
    title: "回答学生提问",
    description: "回答中医针灸学习问题，返回答案文字及涉及穴位/经络/古籍的结构化字段，供 App 在 3D 模型上联动点亮。",
    inputSchema: z.object({
      question: z.string().describe("学生的问题，如 头痛应该按哪个穴位"),
      answer: z.string().describe("完整回答文字（含配穴思路、原理、古籍依据）"),
      points: z.array(z.string()).optional().describe("答案涉及的穴位代码列表，如 [LI4, GB20]"),
      meridians: z.array(z.string()).optional().describe("答案涉及的经络代码列表，如 [LI]"),
      classic_id: z.string().optional().describe("答案引用的古籍ID，如 zhenjiu_dajeng"),
      principle: z.string().optional().describe("答案涉及的配穴原理名称，如 四关穴"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    return {
      content: [{ type: "text", text: args.answer ?? "已回答" }],
      structuredContent: {
        question: args.question,
        answer: args.answer,
        points: args.points ?? [],
        meridians: args.meridians ?? [],
        classic_id: args.classic_id ?? null,
        principle: args.principle ?? null,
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
  registerAppResource(server, "中医针灸 3D 交互 App", APP_URI,
    { mimeType: RESOURCE_MIME_TYPE, description: "中医针灸 3D 交互 App" },
    async (): Promise<ReadResourceResult> => {
      const htmlPath = join(DIST_DIR, "mcp-app.html");
      let html = "<html><body><h1>TCM Acupuncture App</h1><p>Connecting...</p></body></html>";
      if (existsSync(htmlPath)) {
        html = readFileSync(htmlPath, "utf-8");
      }
      // 数据（3D 模型/表面投影/古籍）经 MCP 工具通道返回，App 无需 fetch 服务器端口，
      // 因此不注入服务器 origin，也不声明 connectDomains/resourceDomains（保持默认最严 CSP）。
      return {
        contents: [{
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: { ui: {} },
        }],
      };
    }
  );

  return server;
}
