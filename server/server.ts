/**
 * server.ts — MCP Server 工具/资源注册
 * 注册 15 个 AI 可见工具 + App HTML / data:// 资源
 */
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer, ResourceTemplate, type CallToolResult, type ReadResourceResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { getDB, queryAll, queryOne, closeDB } from "./db.ts";
import { WikiReader } from "./wiki-reader.ts";
import { buildLocationSteps } from "./location-steps.ts";
import { WIKI_DIR, MODELS_DIR, DATA_DIR, REGIONS_PATH } from "./paths.ts";

const SERVER_FILE = fileURLToPath(import.meta.url);
const DIST_DIR = SERVER_FILE.endsWith(".ts")
  ? join(dirname(SERVER_FILE), "dist")
  : dirname(SERVER_FILE);

/**
 * App HTML 的 URI 带构建指纹（文件 mtime）。
 *
 * 原因：宿主（WorkBuddy / Inspector）会按资源 URI 缓存 App HTML，
 * 只用固定 URI 时，重新 `npm run build:app` 后同一个会话里仍然拿到旧包，
 * 表现为「改了 UI 但重新打开还是老的」。指纹变了 → 资源 URI 变了 → 必然重新拉取。
 */
const APP_HTML_PATH = join(
  fileURLToPath(import.meta.url).endsWith(".ts")
    ? join(dirname(fileURLToPath(import.meta.url)), "dist")
    : dirname(fileURLToPath(import.meta.url)),
  "mcp-app.html",
);
const APP_BUILD_ID = existsSync(APP_HTML_PATH) ? String(Math.floor(statSync(APP_HTML_PATH).mtimeMs)) : "dev";
const APP_URI = `ui://tcm-acupuncture/mcp-app.html?v=${APP_BUILD_ID}`;

/**
 * 工具定义里的 `_meta.ui.resourceUri` 是**按调用计费**的：带它 = 每一次调用都新开一个视图。
 *
 * 2026-12-01 实证（用户问「为何弹了两个窗口、合谷没点亮」）：宿主 diag 日志里
 *   - present=true 的调用 → `rpc.openHostApp` → `openHostApp.created`（实例 A）
 *   - present=false 的调用 → 结果 `metaKeys: []`（没有 ui meta）→ **仍然** `openHostApp.created`（实例 B）
 * 即：宿主只看工具定义里的 meta 打 isApp，`openHostApp` 按 (sessionId, toolCallId) 建实例，
 * 与 CallToolResult 有没有 meta **无关**。于是「查询 + present 可选展示」这个设计在真宿主上
 * 必然表现为「查一次弹一个窗口」，而且后弹的那个（present=false）没选中任何穴位，
 * 盖在前面看起来就像「AI 说选中了但其实没点亮」。
 *
 * 结论（唯一可行形态）：
 *   展示型（open_acupuncture_app / highlight_points / show_point / trace_meridian / open_book /
 *          answer_question / start_quiz / write_analysis_cards）→ 定义带 UI_META，返回体也带；
 *   查询型（search_points / query_point / query_by_meridian / get_* / query_by_category /
 *          query_by_region / query_guideline / get_combination）→ 定义只写 `_meta: {}`
 *          （registerAppTool 要求这个字段存在，但里面**不能**有 ui.resourceUri），返回体也不带。
 *   查询型工具**不再有 present 参数**：想让学生看见，就单独调 show_point / trace_meridian。
 *   别再给查询工具挂 meta 做「可选展示」——那等于每次查数据都弹窗。
 */
const UI_META = { ui: { resourceUri: APP_URI } };
const WIKI_ROOT = WIKI_DIR;

// === 数据路径（模块级，供 body/wiki 预读缓存复用，避免每次连接重建 server 时重复读盘） ===
const BODY_BIN_PATH = join(MODELS_DIR, "body-simple.bin");
const ATLAS_PATH = join(MODELS_DIR, "atlas-simple.json");
const SURFACE_PATH = join(MODELS_DIR, "meridian-surface.json");
const EXTRA_PATH = join(MODELS_DIR, "extra-surface.json");
const RELATIONS_PATH = join(DATA_DIR, "relations.json");
const BOOKS_DIR = join(DATA_DIR, "books");

/** bookId → (manifest 里的分卷名 → vol 号)。DB 的 point_classics.volume 存的就是分卷名 */
function volNumberMap(): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  const p = join(BOOKS_DIR, "manifest.json");
  if (!existsSync(p)) return out;
  try {
    const m = JSON.parse(readFileSync(p, "utf-8"));
    for (const b of (Array.isArray(m) ? m : m.books ?? [])) {
      out.set(b.id, new Map((b.volumes ?? []).map((v: any) => [v.title, v.vol])));
    }
  } catch { /* 书目缺失时降级：前端只能按书名跳 */ }
  return out;
}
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

// === 分系统模型（皮肤/骨骼）===
// 默认只渲染皮肤（20k tris）；骨骼 290k tris 只在用户点「骨骼」时加载。
// 旧版一次性加载 7.9MB 全量 body，首屏被 16 个串行 resource 拖慢。
const SYSTEM_IDS = ["integumentary", "skeletal"] as const;
type SystemId = typeof SYSTEM_IDS[number];
let cachedFullAtlas: any = null;
function fullAtlas(): any {
  if (cachedFullAtlas) return cachedFullAtlas;
  cachedFullAtlas = existsSync(ATLAS_PATH) ? JSON.parse(readFileSync(ATLAS_PATH, "utf-8")) : { parts: [] };
  return cachedFullAtlas;
}
const align4 = (n: number) => (n + 3) & ~3;
const systemMetaCache = new Map<SystemId, { totalChunks: number; byteLength: number }>();
function systemMeta(system: SystemId): { totalChunks: number; byteLength: number } {
  const hit = systemMetaCache.get(system);
  if (hit) return hit;
  const parts = (fullAtlas().parts ?? []).filter((p: any) => p.system === system);
  let bytes = 0;
  for (const p of parts) {
    bytes = align4(bytes) + p.vertexCount * 3 * 4;
    bytes = align4(bytes) + p.vertexCount * 3 * 2;
    bytes = align4(bytes) + p.indexCount * 4;
  }
  const meta = { byteLength: bytes, totalChunks: Math.ceil(bytes / CHUNK_SIZE) };
  systemMetaCache.set(system, meta);
  return meta;
}
interface SystemModel { atlas: any; chunks: string[]; byteLength: number }
const systemModelCache = new Map<SystemId, SystemModel>();
function getSystemModel(system: SystemId): SystemModel {
  const hit = systemModelCache.get(system);
  if (hit) return hit;
  const atlas = fullAtlas();
  const parts = (atlas.parts ?? []).filter((p: any) => p.system === system);
  const buf = existsSync(BODY_BIN_PATH) ? readFileSync(BODY_BIN_PATH) : Buffer.alloc(0);
  const segments: Buffer[] = [];
  let bytes = 0;
  const push = (b: Buffer): number => {
    const pad = (4 - (bytes % 4)) % 4;
    if (pad) { segments.push(Buffer.alloc(pad)); bytes += pad; }
    const offset = bytes;
    segments.push(b);
    bytes += b.length;
    return offset;
  };
  const newParts: any[] = [];
  for (const p of parts) {
    const positions = push(buf.subarray(p.positions, p.positions + p.vertexCount * 3 * 4));
    const normals = push(buf.subarray(p.normals, p.normals + p.vertexCount * 3 * 2));
    const indices = push(buf.subarray(p.indices, p.indices + p.indexCount * 4));
    newParts.push({ ...p, positions, normals, indices });
  }
  const out = Buffer.concat(segments, bytes);
  const chunks: string[] = [];
  for (let i = 0; i < out.length; i += CHUNK_SIZE) {
    chunks.push(out.subarray(i, Math.min(i + CHUNK_SIZE, out.length)).toString("base64"));
  }
  const model = { atlas: { ...atlas, parts: newParts }, chunks, byteLength: out.length };
  systemModelCache.set(system, model);
  return model;
}

// 查询词归一：用库内 `char_simp` 表逐字转简体。
// 服务端不引 opencc（繁简规则只允许存在于 scripts/lib/chinese.ts），
// 但必须接得住 AI 输入的「陽陵泉」，所以把转换结果当数据用。
let cachedCharSimp: Map<string, string> | null = null;
function loadCharSimp(db: any): Map<string, string> {
  if (cachedCharSimp) return cachedCharSimp;
  const map = new Map<string, string>();
  for (const r of queryAll(db, "SELECT trad, simp FROM char_simp") as any[]) map.set(r.trad, r.simp);
  cachedCharSimp = map;
  return map;
}
function simpByTable(db: any, text: string): string {
  const map = loadCharSimp(db);
  return [...text].map((ch) => map.get(ch) ?? ch).join("");
}

function safeJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return []; }
}

/** 骨度关系转可读文本（6 种 kind 各有不同字段，见 data/tcm.db location_relations） */
function relationText(r: any): string {
  switch (r.kind) {
    case "distance": return `距${r.reference ?? ""}${r.direction ?? ""}${r.cun ?? ""}寸`;
    case "level": return r.reference ?? "";
    case "anatomical": return r.detail ?? "";
    case "intercostal": return r.space ? `第${r.space}肋间隙` : "";
    case "axis": return r.reference ?? "";
    case "line": return r.line_names ?? "";
    default: return [r.reference, r.detail].filter(Boolean).join(" ");
  }
}

const VIA_LABEL: Record<string, string> = {
  code: "编码", name: "正名", alias: "别名", pinyin: "拼音",
  name_partial: "穴名包含", alias_partial: "别名包含",
  pinyin_partial: "拼音包含", code_partial: "编码前缀",
};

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
    _meta: UI_META,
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
      _meta: UI_META,
    };
  });

  // === query_point ===
  registerAppTool(server, "search_points", {
    title: "查找穴位",
    description:
      "按编码/穴名/别名/拼音查找穴位（繁简自动归一）。这是其它所有穴位工具的前置：拿到 code 再用 query_point 取详情。歧义会全部返回并标注原因。只读查询，不改变界面。",
    inputSchema: z.object({
      q: z.string().describe("查询词：编码(LI4)、穴名(合谷)、别名(虎口)、拼音(hegu)，可为繁体(陽陵泉)"),
      limit: z.number().int().min(1).max(30).optional().describe("最多返回数，默认 8"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const raw = String(args.q ?? "").trim();
    const limit = args.limit ?? 8;
    if (!raw) {
      return { content: [{ type: "text", text: "查询词为空" }], structuredContent: { q: raw, matches: [] } };
    }
    const q = simpByTable(db, raw);
    const qLower = q.toLowerCase().replace(/[\s\-_/]/g, "");
    const rows = queryAll(
      db,
      "SELECT code, name, name_simp, pinyin_key, aliases, aliases_simp, meridian_id, catalog FROM points",
    ) as any[];

    type Hit = { code: string; name: string; meridian: string; catalog: string; via: string; score: number; note?: string };
    const base = (r: any) => ({ code: r.code, name: r.name, meridian: r.meridian_id, catalog: r.catalog ?? "standard" });
    const hits = new Map<string, Hit>();
    const add = (h: Hit) => {
      const prev = hits.get(h.code);
      if (!prev || h.score > prev.score) hits.set(h.code, h);
      else if (prev && h.via !== prev.via) prev.note = `也可由${VIA_LABEL[h.via]}命中`;
    };

    for (const r of rows) {
      const nameSimp: string = r.name_simp ?? r.name ?? "";
      const pinyin: string = r.pinyin_key ?? "";
      let aliasSimp: string[] = [];
      if (r.aliases_simp) { try { aliasSimp = JSON.parse(r.aliases_simp); } catch { aliasSimp = []; } }
      const codeLower = String(r.code).toLowerCase();

      if (codeLower === qLower) add({ ...base(r), via: "code", score: 100 });
      else if (nameSimp === q) add({ ...base(r), via: "name", score: 90 });
      else if (aliasSimp.includes(q)) add({ ...base(r), via: "alias", score: 80 });
      else if (pinyin && pinyin === qLower) add({ ...base(r), via: "pinyin", score: 70 });
      else if (nameSimp.includes(q)) add({ ...base(r), via: "name_partial", score: 60 });
      else if (aliasSimp.some((a) => a.includes(q))) add({ ...base(r), via: "alias_partial", score: 50 });
      else if (pinyin && pinyin.includes(qLower)) add({ ...base(r), via: "pinyin_partial", score: 40 });
      else if (codeLower.startsWith(qLower)) add({ ...base(r), via: "code_partial", score: 30 });
    }

    // 歧义标注：一个「别名」若与另一穴的正名相同，必须说明，否则 AI 会张冠李戴
    const nameOwner = new Map<string, string>();   // 正名 → code
    for (const r of rows) nameOwner.set(r.name_simp ?? r.name, r.code);
    const list = [...hits.values()].sort((a, b) => b.score - a.score).slice(0, limit);
    for (const h of list) {
      const owner = nameOwner.get(q);
      if (owner && owner !== h.code) {
        h.note = `${q} 是 ${owner} 的正名，此处为别名命中（${h.code} 的别名）`;
      }
    }

    const ambiguous = list.length > 1 && new Set(list.map((h) => h.via.replace(/_partial$/, ""))).size > 0
      && list.some((h) => h.via.startsWith("alias") || h.via.endsWith("partial"));

    return {
      content: [{
        type: "text",
        text: list.length
          ? `${raw} → ${list.length} 个候选：${list.map((h) => `${h.name}(${h.code})`).join("、")}${ambiguous ? "（存在歧义，见 structuredContent 的 note）" : ""}`
          : `${raw} 未找到匹配穴位`,
      }],
      structuredContent: { q: raw, qSimp: q, ambiguous, matches: list },
    };
  });

  registerAppTool(server, "query_point", {
    title: "查询穴位",
    description:
      "一次拿全一个穴位：别名/国标条款/定位与取穴步骤（体位注记 + 骨度关系）/穴类/现代主治(WHO)/古籍刺灸/多书古籍条文/八脉交会/络脉/本经病候/配穴。拿不到 code 时先用 search_points。**纯查询，不碰界面**——学生说「指给我看/打开」时另调 show_point。",
    inputSchema: z.object({
      code: z.string().describe("穴位代码，如 LI4、ST36"),
      classic_limit: z.number().int().min(1).max(30).optional().describe("古籍条文最多返回几条，默认 12"),
    }),
    // _meta 必须是空对象：registerAppTool 要读它，但**不能**含 ui.resourceUri
    // —— 含它宿主就会为每一次查询新开一个视图（见文件头注释）
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const point = queryOne(db, "SELECT * FROM points WHERE code = ?", [args.code]);
    if (!point) {
      return { content: [{ type: "text", text: `穴位 ${args.code} 未找到；可先用 search_points 按名字/别名/拼音查找` }] };
    }
    const classicLimit = args.classic_limit ?? 12;

    const cats = queryAll(db, "SELECT category FROM point_categories WHERE point_code = ?", [args.code]);
    const loc = queryOne(db, "SELECT * FROM location_facts WHERE point_code = ?", [args.code]);
    const locRels = queryAll(db, "SELECT * FROM location_relations WHERE point_code = ? ORDER BY ordinal", [args.code]);
    const wikiPage = wiki.readPointPage(args.code);
    const meridian = queryOne(db, "SELECT id, name, hour, branch, paired_id FROM meridians WHERE id = ?", [point.meridian_id]);
    const technique = queryOne(db, "SELECT * FROM point_technique WHERE point_code = ? ORDER BY id LIMIT 1", [args.code]);
    const modern = queryOne(db, "SELECT * FROM point_indications_modern WHERE point_code = ?", [args.code]);
    const conf = queryOne(
      db,
      `SELECT c.vessel_id, v.name AS vessel_name, m.name AS meridian_name, c.pair_point_code, p.name AS pair_name
       FROM vessel_confluent c
       LEFT JOIN vessels v ON v.id = c.vessel_id
       LEFT JOIN meridians m ON m.id = c.vessel_id
       LEFT JOIN points p ON p.code = c.pair_point_code
       WHERE c.point_code = ?`,
      [args.code],
    );
    const luo = queryOne(db, "SELECT * FROM luo_vessels WHERE point_code = ?", [args.code]);
    const channel = queryOne(db, "SELECT * FROM meridian_channel WHERE meridian_id = ?", [point.meridian_id]);
    const classics = queryAll(
      db,
      "SELECT book_name, volume, chapter, excerpt FROM point_classics WHERE point_code = ? ORDER BY book_name, id",
      [args.code],
    ) as any[];
    const combos = queryAll(
      db,
      `SELECT c.id, c.name, c.disease, c.source_name FROM combination_points cp
       JOIN combinations c ON c.id = cp.combination_id WHERE cp.point_code = ? LIMIT 20`,
      [args.code],
    ) as any[];
    const comboTotal = Number(
      queryOne(db, "SELECT COUNT(*) AS n FROM combination_points WHERE point_code = ?", [args.code])?.n ?? 0,
    );

    // 古籍按书分组（AI 需要「谁说的」，不是一锅条文）
    const grouped: Record<string, Array<{ volume: string; chapter: string; excerpt: string }>> = {};
    for (const c of classics.slice(0, classicLimit)) {
      (grouped[c.book_name] ??= []).push({ volume: c.volume ?? "", chapter: c.chapter ?? "", excerpt: c.excerpt ?? "" });
    }

    const result = {
      code: point.code,
      name: point.name,
      pinyin: point.pinyin ?? "",
      aliases: point.aliases ? (safeJson(point.aliases) as string[]) : [],
      catalog: point.catalog ?? "standard",
      bilateral: point.bilateral === 1,
      standardClause: point.standard_clause ?? "",
      standardPage: point.standard_page ?? null,
      meridian: { id: point.meridian_id, name: meridian?.name ?? point.meridian_id, hour: meridian?.hour ?? null, branch: meridian?.branch ?? "" },
      categories: cats.map((c: any) => c.category),
      position: { x: point.pos_x, y: point.pos_y, z: point.pos_z },
      location: {
        region: loc?.region ?? "",
        clause: loc?.clause ?? "",
        source: loc?.clause ? `GB/T 12346-2021 §${loc.clause}` : "",
        pdfPage: loc?.pdf_page ?? null,
        postureNote: loc?.posture_note ?? "",
        // 体位注记 + ordinal 顺序的定位关系 = 取穴步骤（确定性拼接，可逐步回源）
        steps: buildLocationSteps(loc, locRels as any[]),
        // 结构化骨度：kind 决定该看哪个字段，直接给可读文本，省得 AI 自己拼
        relations: locRels.map((r: any) => ({
          kind: r.kind,
          text: relationText(r),
          reference: r.reference ?? "", direction: r.direction ?? "",
          cun: r.cun ?? null, space: r.space ?? null, lineNames: r.line_names ?? "",
          detail: r.detail ?? "",
        })).filter((r: any) => r.text),
      },
      indicationsModern: modern
        ? { text: modern.indications, page: modern.page ?? null, source: modern.reference ?? "WHO 2008" }
        : null,
      technique: technique
        ? {
            needle: technique.needle ?? "", moxa: technique.moxa ?? "",
            source: `针灸甲乙经·${technique.volume ?? "卷三"}·${technique.chapter ?? "诸穴"}`,
            forbidden: /禁|不可/.test(`${technique.needle ?? ""}${technique.moxa ?? ""}`),
          }
        : null,
      classics: {
        total: classics.length,
        returned: Math.min(classics.length, classicLimit),
        byBook: grouped,
        note: classics.length > classicLimit ? `仅返回前 ${classicLimit} 条；全文用 data://point-classics` : "",
      },
      confluent: conf
        ? {
            vesselId: conf.vessel_id,
            vesselName: conf.vessel_name ?? conf.meridian_name ?? conf.vessel_id,
            // 配对穴尚无原文入库（原表为手写且与经典相反），接口留位但当前为空
            pairCode: conf.pair_point_code ?? "",
            pairName: conf.pair_name ?? "",
          }
        : null,
      luo: luo ? { name: luo.name, connection: luo.connection ?? "", excerpt: luo.excerpt ?? "" } : null,
      meridianChannel: channel
        ? { meridianId: point.meridian_id, book: channel.book, chapter: channel.chapter, text: channel.text, note: "本经病候（是动/所生病），不是本穴主治" }
        : null,
      combinations: { total: comboTotal, sample: combos.map((c: any) => ({ id: c.id, name: c.name, disease: c.disease, source: c.source_name })) },
      wiki: wikiPage ? wikiPage.substring(0, 600) : null,
    };

    const bits = [
      `${point.code} ${point.name}`,
      result.aliases.length ? `别名 ${result.aliases.join("/")}` : "",
      result.technique ? `刺灸 ${result.technique.needle || "—"}·${result.technique.moxa || "—"}` : "",
      result.classics.total ? `古籍 ${result.classics.total} 条` : "",
    ].filter(Boolean);

    return {
      content: [{ type: "text", text: bits.join("；") }],
      structuredContent: result,
      // 纯查询：不挂视图（带 ui meta 会让宿主为这次调用新开一个窗口）
    };
  });

  // === query_by_meridian ===
  registerAppTool(server, "query_by_meridian", {
    title: "按经络查询",
    description: "查询某经的全部穴位 + 经络信息 + 循行原文（《灵枢·经脉》）+ 病候（是动/所生病）。**纯查询，不碰界面**——学生说「打开/走一遍这条经」时另调 trace_meridian（播放循行并切到该经）。",
    inputSchema: z.object({
      meridian_id: z.string().describe("经络代码，如 LU、LI、ST"),
    }),
    // 同 query_point：_meta 空对象，只查询不开视图；展示走 trace_meridian
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const meridian = queryOne(db, "SELECT * FROM meridians WHERE id = ?", [args.meridian_id]);
    const points = queryAll(db,
      "SELECT code, name, pos_x, pos_y, pos_z, region FROM points WHERE meridian_id = ? AND catalog = 'standard' ORDER BY point_index",
      [args.meridian_id]);
    // 循行（L2 meridian_sections，来源《灵枢·经脉第十》，带段落定位可回溯）
    const course = queryOne(db,
      "SELECT * FROM meridian_sections WHERE meridian_id = ? AND section_type = 'course' ORDER BY ordinal LIMIT 1",
      [args.meridian_id]);
    const channel = queryOne(db, "SELECT * FROM meridian_channel WHERE meridian_id = ?", [args.meridian_id]);

    return {
      content: [{
        type: "text",
        text: `${meridian?.name ?? args.meridian_id}：${points.length}穴${course ? ` · 循行 ${String(course.text ?? "").length} 字` : " · 无循行原文"}`,
      }],
      structuredContent: {
        meridian, points,
        course: course
          ? { text: course.text, book: `${course.book_id === "lingshu" ? "黄帝内经·灵枢" : course.book_id}`, volume: course.volume, chapter: course.chapter, paraStart: course.para_start, paraEnd: course.para_end }
          : null,
        channel: channel ? { text: channel.text, book: channel.book, chapter: channel.chapter } : null,
      },
      // 纯查询：不挂视图
    };
  });

  // === query_by_category ===
  registerAppTool(server, "query_by_category", {
    title: "按穴类查询",
    description: "查询某穴类（井/荥/输/经/合/原/络）的所有穴位。只读查询，不改变界面（要看请用 highlight_points）。",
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
    description:
      "查询某身体区域的穴位（用手背/前胸/腰骶这类分区名，不是 arm/chest 这类脏值）。返回该区穴位与归经。只读查询，不改变界面（要看请用 highlight_points）。",
    inputSchema: z.object({
      region: z.string().describe("区域名称，如 手背、前胸、腰骶、头面"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const q = simpByTable(db, String(args.region).trim());

    // location_facts.region 是归一后的分区（74 个值）；points.region 只有 38 个且混了英文脏值
    let rows = queryAll(
      db,
      `SELECT p.code, p.name, p.meridian_id, lf.region FROM points p
       JOIN location_facts lf ON lf.point_code = p.code
       WHERE lf.region = ? OR lf.region LIKE ? ORDER BY p.meridian_id, p.point_index`,
      [q, `%${q}%`],
    ) as any[];
    let usedSource = "location_facts.region";

    if (rows.length === 0) {
      rows = queryAll(
        db,
        "SELECT code, name, meridian_id, region FROM points WHERE region = ? OR region LIKE ? ORDER BY meridian_id, point_index",
        [q, `%${q}%`],
      ) as any[];
      usedSource = "points.region(fallback)";
    }

    // 区域名列表：AI 说"上半身"这类模糊词时，告诉它有哪些可用分区
    const available = (queryAll(db, "SELECT region, COUNT(*) AS n FROM location_facts GROUP BY region ORDER BY n DESC") as any[])
      .map((r) => `${r.region}(${r.n})`);

    return {
      content: [{
        type: "text",
        text: rows.length
          ? `区域「${q}」：${rows.length} 穴（来源 ${usedSource}）`
          : `区域「${q}」无匹配。可用分区：${available.slice(0, 30).join("、")}`,
      }],
      structuredContent: {
        region: q,
        source: usedSource,
        count: rows.length,
        points: rows.map((r) => ({ code: r.code, name: r.name, meridian: r.meridian_id, region: r.region })),
        availableRegions: rows.length ? undefined : available,
      },
    };
  });

  // === get_classic_text ===
  registerAppTool(server, "get_classic_text", {
    title: "查询古籍记载",
    description:
      "获取某穴位在多部古籍中的记载（书/卷/篇/原文）。数据源为 point_classics（大成·甲乙经·资生经·聚英），不再只认《大成》锚点。只读查询，不改变界面（要读整卷用 open_book）。",
    inputSchema: z.object({
      point_code: z.string().describe("穴位代码，如 LI4"),
      classic_id: z.string().optional().describe("书名或 ID 过滤，如 针灸甲乙经"),
      limit: z.number().int().min(1).max(40).optional().describe("最多条数，默认 20"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const limit = args.limit ?? 20;
    const filter = args.classic_id ? String(args.classic_id) : "";
    let rows = queryAll(
      db,
      "SELECT book_id, book_name, volume, chapter, excerpt FROM point_classics WHERE point_code = ? ORDER BY book_name, id",
      [args.point_code],
    ) as any[];
    if (filter) {
      rows = rows.filter((r) => r.book_id === filter || String(r.book_name).includes(filter));
    }

    if (rows.length > 0) {
      const entries = rows.slice(0, limit).map((r) => ({
        book: r.book_name, bookId: r.book_id, volume: r.volume ?? "", chapter: r.chapter ?? "", excerpt: r.excerpt,
      }));
      const byBook = entries.reduce((acc: Record<string, number>, e) => {
        acc[e.book] = (acc[e.book] ?? 0) + 1;
        return acc;
      }, {});
      return {
        content: [{
          type: "text",
          text: `${args.point_code} 古籍记载 ${rows.length} 条（${Object.entries(byBook).map(([b, c]) => `${b}${c}`).join("、")}）${rows.length > limit ? `，仅列前 ${limit} 条` : ""}`,
        }],
        structuredContent: {
          point_code: args.point_code, source: "point_classics",
          total: rows.length, returned: entries.length, entries,
        },
      };
    }

    // 不再有「wiki 摘录页」兜底：point_classics 覆盖 360 穴，未覆盖的多为奇穴；
    // 需要整本原文时用 data://book/{bookId}/{vol} 或 open_book。
    const bookHint = "可改用 data://books 查书目，再读 data://book/{bookId}/{vol} 原文";
    return {
      content: [{ type: "text", text: `未找到 ${args.point_code} 的按穴条文；${bookHint}` }],
      structuredContent: { point_code: args.point_code, source: "point_classics", total: 0, entries: [], hint: bookHint },
    };
  });

  // === open_book ===
  registerAppTool(server, "open_book", {
    title: "打开古籍",
    description:
      "打开古籍阅读器：可指定书目与卷（原文，繁体原样）。书目与卷目先读 data://books。这是展示型工具：会挂载 3D App 视图并拉出古籍抽屉，不只是返回数据。",
    inputSchema: z.object({
      book_id: z.string().optional().describe("书目 ID，如 zhenjiu_dajeng / zhenjiu_jiaji / lingshu"),
      classic_id: z.string().optional().describe("兼容旧参数，等同 book_id"),
      volume: z.number().int().min(1).optional().describe("卷号，从 1 开始；不给则保持当前卷"),
      anchor: z.string().optional().describe("穴位锚点，如 LI4"),
      highlight_terms: z.array(z.string()).optional().describe("要在正文里标黄的词"),
    }),
    _meta: UI_META,
  }, async (args: any): Promise<CallToolResult> => {
    const bookId = args.book_id ?? args.classic_id ?? "";
    // 新阅读器只认 data/books/manifest.json 里的书；其余旧 id 退回 wiki 摘录页
    const manifestPath = join(BOOKS_DIR, "manifest.json");
    const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf-8")) : { books: [] };
    const book = (manifest.books as any[]).find((b) => b.id === bookId);

    if (book) {
      const volume = args.volume ?? 1;
      const volMeta = book.volumes.find((v: any) => v.vol === volume) ?? book.volumes[0];
      return {
        content: [{ type: "text", text: `打开《${book.name}》${volMeta.title}` }],
        structuredContent: {
          book_id: book.id, book_name: book.name, volume: volMeta.vol, volume_title: volMeta.title,
          source: "data://book/{bookId}/{vol}", anchor: args.anchor,
          highlight_terms: args.highlight_terms ?? [],
        },
        _meta: UI_META,
      };
    }

    const ids = (manifest.books as any[]).map((b) => b.id).join("、");
    return {
      content: [{ type: "text", text: `未找到书目 ${bookId}；可用：${ids}` }],
      structuredContent: { book_id: bookId, error: "book_not_found", available: manifest.books.map((b: any) => ({ id: b.id, name: b.name })) },
      _meta: UI_META,
    };
  });

  // === show_point ===
  // 「查询」与「展示」分成两个工具，是宿主机制决定的，不是风格问题：
  // 工具定义带 ui meta 就代表「每次调用开一个视图」，所以展示必须是独立工具，
  // 不能塞成 query_point 的一个 present 参数（那样查一次弹一个窗口）。
  registerAppTool(server, "show_point", {
    title: "指认穴位",
    description:
      "把某个穴位指给学生看：挂载/切到 3D 视图并选中该穴，打开它的详情卡（展示型）。只做展示，不返回定位/主治等数据——要这些先调 query_point。",
    inputSchema: z.object({
      point_code: z.string().describe("穴位代码，如 LI4、ST36"),
      mode: z.enum(["compact", "expanded"]).optional().describe("详情卡初始形态：compact 小卡（默认）/ expanded 全展开"),
    }),
    _meta: UI_META,
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const p = queryOne(db, "SELECT code, name FROM points WHERE code = ?", [args.point_code]);
    const name = p?.name ?? String(args.point_code);
    return {
      content: [{
        type: "text",
        text: p ? `已在 3D 模型上选中 ${p.code} ${p.name}` : `已请求选中 ${args.point_code}（库内无此代码，界面可能无反应）`,
      }],
      structuredContent: { code: args.point_code, name, mode: args.mode ?? "compact", found: !!p },
      _meta: UI_META,
    };
  });

  // === highlight_points ===
  registerAppTool(server, "highlight_points", {
    title: "批量点亮穴位",
    description: "在 3D 模型上批量点亮指定穴位（展示型：会挂载/驱动 App 视图）。主穴与配穴可用 colors 分组上色。",
    inputSchema: z.object({
      codes: z.array(z.string()).describe("穴位代码列表"),
      colors: z.record(z.string(), z.string()).optional().describe("穴位代码到颜色的映射"),
    }),
    _meta: UI_META,
  }, async (args: any): Promise<CallToolResult> => {
    return {
      content: [{ type: "text", text: `点亮 ${args.codes.length} 个穴位` }],
      structuredContent: { highlighted: args.codes, colors: args.colors ?? {} },
      _meta: UI_META,
    };
  });

  // === trace_meridian ===
  registerAppTool(server, "trace_meridian", {
    title: "经络循行动画",
    description: "在 3D 模型上播放经络循行动画（展示型：会挂载/驱动 App 视图）。",
    inputSchema: z.object({
      meridian_id: z.string().describe("经络代码"),
    }),
    _meta: UI_META,
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const meridian = queryOne(db, "SELECT * FROM meridians WHERE id = ?", [args.meridian_id]);
    const points = queryAll(db,
      "SELECT code, name, pos_x, pos_y, pos_z FROM points WHERE meridian_id = ? AND catalog = 'standard' ORDER BY point_index",
      [args.meridian_id]);
    return {
      content: [{ type: "text", text: `播放 ${meridian?.name ?? args.meridian_id} 循行动画` }],
      structuredContent: { meridian_id: args.meridian_id, route: points },
      _meta: UI_META,
    };
  });

  // === get_combination ===
  // === query_guideline：现代循证指南（Acu-EBG → clinical_guidelines） ===
  registerAppTool(server, "query_guideline", {
    title: "查询临床指南",
    description:
      "按病名或穴位查现代循证针灸临床指南（28 部 / 258 条）：推荐取穴、操作方法（含灸法/针法细节）、疗程、注意事项、GRADE 推荐等级与证据说明。与古籍配穴（get_combination）互补：那个是古代病名，这个是现代病名 + 证据分级。只读查询，不改变界面。",
    inputSchema: z.object({
      disease: z.string().optional().describe("病名关键词，如 腰痛、膝骨关节炎、过敏性鼻炎"),
      point_code: z.string().optional().describe("穴位代码，如 ST36（查该穴出现在哪些指南）"),
      limit: z.number().int().min(1).max(40).optional().describe("最多返回几条，默认 12"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const limit = args.limit ?? 12;
    let rows: any[] = [];
    if (args.point_code) {
      rows = queryAll(db,
        `SELECT g.* FROM clinical_guidelines g
         JOIN guideline_points gp ON gp.guideline_id = g.id
         WHERE gp.point_code = ? ORDER BY g.disease_modern, g.id LIMIT ?`,
        [args.point_code, limit]);
    } else if (args.disease) {
      const kw = `%${args.disease}%`;
      rows = queryAll(db,
        `SELECT * FROM clinical_guidelines
         WHERE disease_modern LIKE ? OR disease_tcm LIKE ?
         ORDER BY disease_modern, id LIMIT ?`, [kw, kw, limit]);
    } else {
      rows = queryAll(db, "SELECT * FROM clinical_guidelines ORDER BY disease_modern, id LIMIT ?", [limit]);
    }

    const links = queryAll(db, "SELECT guideline_id, point_code, role FROM guideline_points");
    const byGuide = new Map<string, Array<{ code: string; role: string }>>();
    for (const l of links) {
      const g = byGuide.get(l.guideline_id) ?? [];
      g.push({ code: l.point_code, role: l.role ?? "main" });
      byGuide.set(l.guideline_id, g);
    }
    const nameOf = new Map<string, string>();
    for (const r of queryAll(db, "SELECT code, name FROM points")) nameOf.set(String(r[0]), String(r[1]));

    const guides = rows.map((r: any) => ({
      id: r.id, guidelineName: r.guideline_name,
      diseaseModern: r.disease_modern, diseaseTcm: r.disease_tcm ?? "", symptomsSigns: r.symptoms_signs ?? "",
      intervention: r.intervention ?? "",
      points: (byGuide.get(r.id) ?? []).map((p) => ({ ...p, name: nameOf.get(p.code) ?? p.code })),
      manipulation: r.manipulation ?? "", course: r.course ?? "", precautions: r.precautions ?? "",
      recommendation: r.recommendation ?? "", grade: r.grade ?? "", evidence: r.evidence_note ?? "",
      source: r.source_name ?? "",
    }));

    if (!guides.length) {
      return {
        content: [{ type: "text", text: "未找到匹配的临床指南；可用病名关键词（如 腰痛）或穴位代码（如 ST36）查询" }],
        structuredContent: { count: 0, guides: [] },
      };
    }
    const brief = guides.slice(0, 5).map((g) =>
      `${g.diseaseModern} · ${g.intervention || "—"} · ${g.points.slice(0, 6).map((p) => p.name).join("、") || "无取穴"}${g.grade ? ` [${g.grade}]` : ""}`,
    );
    return {
      content: [{ type: "text", text: `找到 ${guides.length} 条指南：\n` + brief.join("\n") }],
      structuredContent: { count: guides.length, guides },
    };
  });

  registerAppTool(server, "get_combination", {
    title: "查询配穴方案",
    description:
      "按病名（繁简皆可，如 中风/中風）或按穴位编码反查配穴方案。返回病名、证型、出处（书·卷·篇·条目号）与穴位角色。只读查询，不改变界面（要看请用 highlight_points）。",
    inputSchema: z.object({
      disease: z.string().optional().describe("病名，如 中风、消渴；与 point_code 至少给一个"),
      point_code: z.string().optional().describe("按穴位反查：该穴出现在哪些配穴方案里，如 LI4"),
      limit: z.number().int().min(1).max(50).optional().describe("最多方案数，默认 10"),
    }),
    _meta: {},
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const limit = args.limit ?? 10;
    if (!args.disease && !args.point_code) {
      return { content: [{ type: "text", text: "请给 disease 或 point_code" }] };
    }

    let combos: any[] = [];
    if (args.point_code) {
      combos = queryAll(
        db,
        `SELECT DISTINCT c.* FROM combinations c
         JOIN combination_points cp ON cp.combination_id = c.id
         WHERE cp.point_code = ? LIMIT ?`,
        [args.point_code, limit],
      ) as any[];
    }
    if (args.disease) {
      const q = simpByTable(db, String(args.disease).trim());
      // disease_simp 是简体检索列，disease 是原文（繁体）——两列都查，避免"中风"查不到"中風"
      const byName = queryAll(
        db,
        `SELECT * FROM combinations WHERE disease_simp LIKE ? OR disease LIKE ? LIMIT ?`,
        [`%${q}%`, `%${args.disease.trim()}%`, limit],
      ) as any[];
      const seen = new Set(combos.map((c) => c.id));
      for (const c of byName) if (!seen.has(c.id)) { combos.push(c); seen.add(c.id); }
    }

    const result = combos.slice(0, limit).map((c: any) => {
      const points = queryAll(
        db,
        `SELECT cp.point_code AS code, p.name, cp.role FROM combination_points cp
         LEFT JOIN points p ON p.code = cp.point_code WHERE cp.combination_id = ?`,
        [c.id],
      );
      return {
        id: c.id, name: c.name, disease: c.disease, diseaseSimp: c.disease_simp ?? "",
        pattern: c.pattern ?? "", sourceName: c.source_name ?? "", note: c.note ?? "",
        points,
      };
    });

    return {
      content: [{
        type: "text",
        text: result.length
          ? `配穴方案 ${result.length} 条：${result.map((r) => `${r.diseaseSimp || r.disease}(${r.points.length}穴)`).join("、")}`
          : "未找到配穴方案",
      }],
      structuredContent: { disease: args.disease ?? null, point_code: args.point_code ?? null, combinations: result },
    };
  });

  // === write_analysis_cards ===
  registerAppTool(server, "write_analysis_cards", {
    title: "写入分析卡片",
    description: "AI 分析结果写入卡片（展示型：会挂载/驱动 App 视图）。",
    inputSchema: z.object({
      analysis_type: z.string(),
      cards: z.array(z.object({
        title: z.string(),
        content: z.string(),
      })),
    }),
    _meta: UI_META,
  }, async (args: any): Promise<CallToolResult> => {
    return {
      content: [{ type: "text", text: `写入 ${args.cards.length} 张分析卡片` }],
      // cards / analysis_type 必须回传：宿主若只推 tool-result，App 只能靠这份 structuredContent
      // 反推参数补一次落地（见 src/mcp-app.tsx 的 RESULT_REPLAY）。只回 count 等于无法回放。
      structuredContent: { written: true, count: args.cards.length, analysis_type: args.analysis_type, cards: args.cards },
      _meta: UI_META,
    };
  });

  // === 数据资源（readServerResource 免授权，替代 callServerTool 数据通道） ===
  // WorkBuddy 安全模型：App 反向 tools/call 会弹授权，反向 resources/read 免授权。
  // 因此 3D 模型/表面投影/穴位/古籍等 App 只读数据统一走 resource。
  // body 分块 base64 已模块级预编码缓存，这里直接取。
  // 全量 body 仍保留给协议测试/兼容；App 已改为按系统加载皮肤，不再触发这里的预编码
  const bodyByteLength = existsSync(BODY_BIN_PATH) ? statSync(BODY_BIN_PATH).size : 0;
  const bodyTotalChunks = Math.ceil(bodyByteLength / CHUNK_SIZE);

  // manifest：数据元信息（body 分块数 + 古籍列表）
  server.registerResource(
    "data-manifest", "data://manifest",
    { mimeType: "application/json", description: "3D 模型与古籍数据元信息" },
    async () => ({
      contents: [{
        uri: "data://manifest", mimeType: "application/json",
        text: JSON.stringify({
          body: { totalChunks: bodyTotalChunks, chunkSize: CHUNK_SIZE, byteLength: bodyByteLength },
          skin: systemMeta("integumentary"),
          skeleton: systemMeta("skeletal"),
          classics: JSON.parse(existsSync(join(BOOKS_DIR, "manifest.json")) ? readFileSync(join(BOOKS_DIR, "manifest.json"), "utf-8") : "{\"books\":[]}").books ?? [],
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
      async () => {
        const { chunks } = getBodyChunks();
        return {
          contents: [{
            uri: `data://body/${chunk}`, mimeType: "application/json",
            text: JSON.stringify({ chunk, base64: chunks[chunk] }),
          }],
        };
      },
    );
  }

  // 分系统模型资源：皮肤先加载；骨骼按需（用户点「骨骼」时）
  for (const system of SYSTEM_IDS) {
    const meta = systemMeta(system);
    server.registerResource(
      `data-model-${system}-atlas`, `data://model/${system}/atlas`,
      { mimeType: "application/json", description: `3D 模型 ${system} atlas` },
      async () => ({
        contents: [{ uri: `data://model/${system}/atlas`, mimeType: "application/json", text: JSON.stringify(getSystemModel(system).atlas) }],
      }),
    );
    for (let i = 0; i < meta.totalChunks; i++) {
      server.registerResource(
        `data-model-${system}-${i}`, `data://model/${system}/${i}`,
        { mimeType: "application/json", description: `3D 模型 ${system} 分块 ${i + 1}/${meta.totalChunks}` },
        async () => {
          const { chunks } = getSystemModel(system);
          return {
            contents: [{ uri: `data://model/${system}/${i}`, mimeType: "application/json", text: JSON.stringify({ chunk: i, base64: chunks[i] }) }],
          };
        },
      );
    }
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

      // 定位区域 + 体位注记（GB/T 12346-2021 注记，50 穴有）
      const locRows = queryAll(
        db,
        "SELECT point_code, region, clause, pdf_page, posture_note FROM location_facts",
      );
      const locMap = new Map<string, {
        region: string; clause: string | null; pdf_page: number | null; posture_note: string | null;
      }>();
      for (const l of locRows) {
        locMap.set(l.point_code, {
          region: l.region, clause: l.clause,
          pdf_page: l.pdf_page ?? null, posture_note: l.posture_note ?? null,
        });
      }

      // 骨度关系（"距前正中线旁开 6 寸" 这类可读事实）
      const relRows = queryAll(
        db,
        "SELECT * FROM location_relations ORDER BY point_code, ordinal",
      );
      // 原始行按穴归组，供「取穴步骤」按 ordinal 顺序拼接
      const rawRelMap = new Map<string, any[]>();
      for (const r of relRows) {
        const list = rawRelMap.get(r.point_code) ?? [];
        list.push(r);
        rawRelMap.set(r.point_code, list);
      }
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
      const modernRows = queryAll(db, "SELECT point_code, indications, page, reference FROM point_indications_modern");
      const modernMap = new Map<string, { text: string; page: number | null; source: string }>();
      for (const m of modernRows) modernMap.set(m.point_code, { text: m.indications, page: m.page, source: m.reference ?? "" });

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

      // wiki 页：只取「定位」一行（wiki 是 L4 派生物，主治/古籍不再内嵌原文）
      const wikiMap = getPointWikiMap();

      // 古籍主治摘录：真源 point_classics（每穴取首条，最多 240 字，供卡片摘要）
      const classicFirst = new Map<string, string>();
      for (const r of queryAll(db, "SELECT point_code, excerpt FROM point_classics ORDER BY point_code, book_name, id")) {
        if (!classicFirst.has(r.point_code)) classicFirst.set(r.point_code, String(r.excerpt ?? "").slice(0, 240));
      }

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
          postureNote: loc?.posture_note ?? "",
          locationSteps: loc ? buildLocationSteps(loc, rawRelMap.get(p.code) ?? []) : [],
          locationSource: loc?.clause ? `GB/T 12346-2021 §${loc.clause}` : "",
          locationPdfPage: loc?.pdf_page ?? null,
          indicationsModern: modernMap.get(p.code)?.text ?? "",
          indicationsModernPage: modernMap.get(p.code)?.page ?? null,
          indicationsModernSource: modernMap.get(p.code)?.source ?? "",
          technique: techMap.get(p.code) ?? null,
          confluent: confMap.get(p.code) ?? null,
          luo: luoMap.get(p.code) ?? null,
          duplicateOf: dupMap.get(p.code) ?? null,
          keyIndications: classicFirst.get(p.code) ?? "",
        };
      });
      return {
        contents: [{ uri: "data://points", mimeType: "application/json", text: JSON.stringify({ count: mapped.length, points: mapped }) }],
      };
    },
  );

  // 经络信息（14 正经 + 6 奇经）：辰时/表里/属络/病候/本经穴序/络脉/奇经成员
  server.registerResource(
    "data-meridian-info", "data://meridian-info",
    { mimeType: "application/json", description: "经络属性、循行原文、病候原文、本经穴位序列、络脉、奇经成员" },
    async () => {
      const db = await getDB();
      const ms = queryAll(db, "SELECT * FROM meridians ORDER BY id");
      const channels = queryAll(db, "SELECT * FROM meridian_channel");
      const channelMap = new Map<string, { text: string; book: string; chapter: string }>();
      for (const c of channels) {
        channelMap.set(c.meridian_id, { text: c.text ?? "", book: c.book ?? "", chapter: c.chapter ?? "" });
      }
      // 循行（《灵枢·经脉第十》按经切分，带段落定位）
      const sections = queryAll(db, "SELECT * FROM meridian_sections WHERE section_type = 'course' ORDER BY meridian_id, ordinal");
      const courseMap = new Map<string, { text: string; book: string; chapter: string; paraStart: number | null; paraEnd: number | null }>();
      for (const s of sections) {
        if (courseMap.has(s.meridian_id)) continue;
        courseMap.set(s.meridian_id, {
          text: s.text ?? "",
          book: s.book_id === "lingshu" ? "黄帝内经·灵枢" : s.book_id ?? "",
          chapter: s.chapter ?? "",
          paraStart: s.para_start ?? null,
          paraEnd: s.para_end ?? null,
        });
      }
      const luo = queryAll(db, "SELECT * FROM luo_vessels ORDER BY id");
      const luoMap = new Map<string, { name: string; pointCode: string; connection: string; excerpt: string }>();
      for (const l of luo) {
        const entry = { name: l.name ?? "", pointCode: l.point_code ?? "", connection: l.connection ?? "", excerpt: l.excerpt ?? "" };
        const prev = luoMap.get(l.parent_meridian);
        // SP 有两条：足太阴络脉（公孙 SP4）与脾之大络（大包 SP21）。
        // 原来后者覆盖前者 → 经络卡上足太阴的络穴显示成大包。这里让「本经络脉」优先。
        if (prev && String(l.id).includes("-MAJOR")) continue;
        luoMap.set(l.parent_meridian, entry);
      }
      const pts = queryAll(db, "SELECT code, name, meridian_id, point_index FROM points ORDER BY meridian_id, point_index");
      const byMeridian = new Map<string, Array<{ code: string; name: string; index: number | null }>>();
      for (const p of pts) {
        const list = byMeridian.get(p.meridian_id);
        const item = { code: p.code, name: p.name, index: p.point_index ?? null };
        if (list) list.push(item);
        else byMeridian.set(p.meridian_id, [item]);
      }
      // 奇经成员（vessel_members 存的是该脉所辖穴位）
      const vm = queryAll(
        db,
        `SELECT m.vessel_id, m.point_code, p.name FROM vessel_members m
         LEFT JOIN points p ON p.code = m.point_code ORDER BY m.vessel_id, m.ordinal`,
      );
      const vesselMembers = new Map<string, Array<{ code: string; name: string }>>();
      for (const m of vm) {
        const list = vesselMembers.get(m.vessel_id);
        const item = { code: m.point_code, name: m.name ?? m.point_code };
        if (list) list.push(item);
        else vesselMembers.set(m.vessel_id, [item]);
      }
      const vessels = queryAll(db, "SELECT id, name, chapter FROM vessels ORDER BY id");

      // 十五络脉全量（浏览「十五络脉」分类用）：15 条，含 SP4 公孙与 SP21 大包两条独立条目
      const pointNameById = new Map<string, string>();
      for (const p of pts) pointNameById.set(p.code, p.name);
      const luoVessels = luo.map((l: any) => ({
        id: l.id,
        name: l.name ?? "",
        parentMeridian: l.parent_meridian ?? "",
        pointCode: l.point_code ?? "",
        pointName: pointNameById.get(l.point_code) ?? "",
        connection: l.connection ?? "",
      }));

      const nameById = new Map<string, string>(ms.map((m: any) => [m.id, m.name]));
      return {
        contents: [{
          uri: "data://meridian-info", mimeType: "application/json",
          text: JSON.stringify({
            meridians: ms.map((m: any) => ({
              id: m.id, name: m.name, shortName: m.short_name ?? "",
              hour: m.hour ?? null, branch: m.branch ?? "",
              pairedId: m.paired_id ?? "", pairedName: nameById.get(m.paired_id) ?? "",
              origin: m.origin ?? "", belonging: m.belonging ?? "",
              connection: m.connection ?? "", junction: m.junction ?? "",
              points: byMeridian.get(m.id) ?? [],
              course: courseMap.get(m.id) ?? null,
              channel: channelMap.get(m.id) ?? null,
              luo: luoMap.get(m.id) ?? null,
            })),
            vessels: vessels.map((v: any) => ({
              id: v.id, name: v.name, chapter: v.chapter ?? "",
              members: vesselMembers.get(v.id) ?? [],
            })),
            luoVessels,
          }),
        }],
      };
    },
  );

  // 阅读层索引（INDEX）：告诉 AI「哪类数据在哪、用什么方式读」——只写路径与体量，不写结论
  server.registerResource(
    "data-index", "data://index",
    { mimeType: "text/markdown", description: "数据底图索引：实体 → 可用数据 → 访问方式" },
    async () => {
      const db = await getDB();
      const n = (sql: string) => Number(queryOne(db, sql)?.n ?? 0);
      const points = n("SELECT COUNT(*) AS n FROM points");
      const classics = n("SELECT COUNT(*) AS n FROM point_classics");
      const classicPoints = n("SELECT COUNT(DISTINCT point_code) AS n FROM point_classics");
      const books = (queryAll(db, "SELECT book_name, COUNT(*) AS n FROM point_classics GROUP BY book_name ORDER BY n DESC") as any[])
        .map((b) => `${b.book_name} ${b.n}`).join("、");
      const combos = n("SELECT COUNT(*) AS n FROM combinations");
      const diseases = n("SELECT COUNT(DISTINCT disease_simp) AS n FROM combinations");
      const modern = n("SELECT COUNT(*) AS n FROM point_indications_modern");
      const technique = n("SELECT COUNT(*) AS n FROM point_technique");
      const channel = n("SELECT COUNT(*) AS n FROM meridian_channel");
      const luo = n("SELECT COUNT(*) AS n FROM luo_vessels");
      const conf = n("SELECT COUNT(*) AS n FROM vessel_confluent");
      const vessels = n("SELECT COUNT(*) AS n FROM vessels");
      const members = n("SELECT COUNT(*) AS n FROM vessel_members");
      const aliases = n("SELECT COUNT(*) AS n FROM points WHERE aliases IS NOT NULL AND aliases <> ''");
      const md = `# 数据底图（AI 阅读入口）

> 本文件只回答三件事：**有什么数据、体量多少、该用哪个工具/资源拿**。
> 规则：需要精确过滤/计数/跨表 → 用工具；需要通读原文/上下文 → 读资源。
> 工具只给定位符（书/卷/篇/行），原文永远从资源取，避免二次转述。

## 1. 穴位（实体主表）
- 量：${points} 个（361 标准穴 + 奇穴），别名 ${aliases} 穴
- 查询：\`search_points\`（名/别名/拼音/编码，繁简自动归一，返回歧义提示）
- 详情：\`query_point\`（定位、取穴步骤、骨度、穴类、国标条款、现代主治、刺灸、多书古籍、八脉、络脉、本经病候）
- 取穴步骤：体位注记（50 穴）+ 骨度/解剖关系按源序拼接，来源 GB/T 12346-2021 条款
- 全集：\`data://points\`（${points} 条，~200KB，**只在需要全量遍历时读**）

## 2. 古籍条文
- 量：${classics} 条 / ${classicPoints} 穴 / 书：${books}
- 阅读：\`data://point-classics\`（按穴聚合，带书名+卷+篇）
- 书目：\`data://books\`（6 部 / 52 卷 / 100 万字，含作者与卷目）
- 全文：\`data://book/{bookId}/{vol}\`（**按卷读原文**，繁体原样，无摘录与校注）
- 打开阅读器：\`open_book\`（book_id + volume）
- 工具：\`get_classic_text\`（按穴返回分组条文，含出处；不含整本）

## 3. 病名与配穴
- 量：${combos} 方 / ${diseases} 个病名（简体检索列 disease_simp）
- 工具：\`get_combination\`（按病名繁简皆可，或按 point_code 反查该穴出现在哪些方）

## 4. 主治与取穴
- 取穴步骤：362 标准穴（体位注记 50 条 + 656 条定位关系，来源 GB/T 12346-2021 条款）
- 现代主治：${modern} 条（关键词级摘录；来源以 reference 列为准，WHO 2008 只提供定位，页码为 source_id 对应页）
- 古籍刺灸：${technique} 条（刺入/灸壮/禁忌，来源《针灸甲乙经》卷三）
- 阅读：\`query_point\` 已包含；无需单独资源

## 5. 经络
- 属性：14 正经（时辰/地支/表里/属络）；病候 ${channel} 条（灵枢·经脉 是动/所生病）；络脉 ${luo} 条；八脉交会 ${conf} 穴
- 奇经：${vessels} 条 / ${members} 个成员穴
- 阅读：\`data://meridian-info\`（一次拿全 20 条的能力集）
- 工具：\`query_by_meridian\`（某经穴位）、\`trace_meridian\`（3D 动画）

## 6. 症状与原理
- 常见症状 7 个、原理 6 条：\`data://relations\`（含 pointRelations，前端同源）
- 古籍病名见第 3 节，不要与「常见症状」混用

## 7. 检索键（已落库，不必自行转换繁简）
- \`points.name_simp / aliases_simp / pinyin_key\`
- \`combinations.disease_simp\`
- 奇穴无拼音（源数据缺），按名字或编码查
`;
      return { contents: [{ uri: "data://index", mimeType: "text/markdown", text: md }] };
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
        "SELECT point_code, book_id, book_name, volume, chapter, excerpt FROM point_classics ORDER BY point_code, book_name, id",
      );
      const volMap = volNumberMap();
      const byPoint: Record<string, Array<{ book: string; bookId: string; vol: number | null; volume: string; chapter: string; excerpt: string }>> = {};
      for (const r of rows) {
        (byPoint[r.point_code] ??= []).push({
          book: r.book_name ?? "",
          bookId: r.book_id ?? "",
          // 卡片「打开原文」要一次跳对卷，不能靠前端猜分卷名
          vol: volMap.get(r.book_id ?? "")?.get(r.volume ?? "") ?? null,
          volume: r.volume ?? "",
          chapter: r.chapter ?? "",
          excerpt: r.excerpt ?? "",
        });
      }
      return {
        contents: [{ uri: "data://point-classics", mimeType: "application/json", text: JSON.stringify({ count: rows.length, byPoint }) }],
      };
    },
  );

  // 现代循证临床指南（Acu-EBG → clinical_guidelines）：病名 / 取穴 / 操作 / 疗程 / GRADE
  server.registerResource(
    "data-clinical-guidelines", "data://clinical-guidelines",
    { mimeType: "application/json", description: "现代循证针灸临床指南（28 部 / 258 条）：病名、证型、取穴、操作方法、疗程、注意事项、推荐等级与证据说明" },
    async () => {
      const db = await getDB();
      const rows = queryAll(db, `SELECT * FROM clinical_guidelines ORDER BY disease_modern, id`);
      const links = queryAll(db, "SELECT guideline_id, point_code, role FROM guideline_points");
      const pointsByGuide = new Map<string, Array<{ code: string; role: string }>>();
      const byPoint = new Map<string, string[]>();
      for (const l of links) {
        const g = pointsByGuide.get(l.guideline_id) ?? [];
        g.push({ code: l.point_code, role: l.role ?? "main" });
        pointsByGuide.set(l.guideline_id, g);
        const p = byPoint.get(l.point_code) ?? [];
        p.push(l.guideline_id);
        byPoint.set(l.point_code, p);
      }
      const guides = rows.map((r: any) => ({
        id: r.id,
        guidelineName: r.guideline_name,
        diseaseModern: r.disease_modern,
        diseaseTcm: r.disease_tcm ?? "",
        symptomsSigns: r.symptoms_signs ?? "",
        population: r.population ?? "",
        intervention: r.intervention ?? "",
        pointsRaw: r.points_raw ?? "",
        points: pointsByGuide.get(r.id) ?? [],
        unmapped: r.points_unmapped ? JSON.parse(r.points_unmapped) : [],
        manipulation: r.manipulation ?? "",
        course: r.course ?? "",
        precautions: r.precautions ?? "",
        outcome: r.outcome_measures ?? "",
        recommendation: r.recommendation ?? "",
        grade: r.grade ?? "",
        evidence: r.evidence_note ?? "",
        source: r.source_name ?? "",
        license: r.source_license ?? "",
      }));
      const diseases = [...new Set(guides.map((g) => g.diseaseModern))].sort();
      return {
        contents: [{
          uri: "data://clinical-guidelines", mimeType: "application/json",
          text: JSON.stringify({ count: guides.length, diseases, guides, byPoint: Object.fromEntries(byPoint) }),
        }],
      };
    },
  );

  // 古籍书目（6 部 / 52 卷）：阅读器用它做「书 → 卷」导航
  server.registerResource(
    "data-books", "data://books",
    { mimeType: "application/json", description: "古籍书目与卷目（书名/作者/卷数/字数）" },
    async () => {
      const p = join(BOOKS_DIR, "manifest.json");
      const text = existsSync(p) ? readFileSync(p, "utf-8") : JSON.stringify({ books: [] });
      return { contents: [{ uri: "data://books", mimeType: "application/json", text }] };
    },
  );

  // 某部书某一卷的完整原文（繁体原样，已去扫描件图占位与元数据块）
  server.registerResource(
    "data-book-vol", new ResourceTemplate("data://book/{bookId}/{vol}", { list: undefined }),
    { mimeType: "application/json", description: "某部古籍某一卷的完整原文（按卷/篇切分）" },
    async (uri, variables) => {
      const bookId = String(variables.bookId ?? "");
      const vol = Number(variables.vol ?? 0);
      const p = join(BOOKS_DIR, bookId, `v${vol}.json`);
      if (!bookId || !vol || !existsSync(p)) {
        return { contents: [{ uri: uri.href, mimeType: "text/plain", text: `未找到 ${bookId} 第 ${vol} 卷；先读 data://books 取卷目` }] };
      }
      return { contents: [{ uri: uri.href, mimeType: "application/json", text: readFileSync(p, "utf-8") }] };
    },
  );


  registerAppTool(server, "answer_question", {
    title: "回答学生提问",
    description: "回答中医针灸学习问题，返回答案文字及涉及穴位/经络/古籍的结构化字段，供 App 在 3D 模型上联动点亮（展示型：会挂载/驱动 App 视图）。",
    inputSchema: z.object({
      question: z.string().describe("学生的问题，如 头痛应该按哪个穴位"),
      answer: z.string().describe("完整回答文字（含配穴思路、原理、古籍依据）"),
      points: z.array(z.string()).optional().describe("答案涉及的穴位代码列表，如 [LI4, GB20]"),
      meridians: z.array(z.string()).optional().describe("答案涉及的经络代码列表，如 [LI]"),
      classic_id: z.string().optional().describe("答案引用的古籍ID，如 zhenjiu_dajeng"),
      principle: z.string().optional().describe("答案涉及的配穴原理名称，如 四关穴"),
    }),
    _meta: UI_META,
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
      _meta: UI_META,
    };
  });

  registerAppTool(server, "start_quiz", {
    title: "自测模式",
    description:
      "出一题针灸自测（一次只出一题：学生点「下一题」由 App 保持题型、沿题目穴所属经络继续，不必逐题调用）。topic 选题型：location=在 3D 模型上点穴位位置、meridian=选该穴所属经络、category=选该穴所属穴类。可用刚学的经络（meridian_id）或刚看过的穴位（codes）限定题池，实现「学完哪条经就测哪条经」。（展示型：会挂载/驱动 App 视图）",
    inputSchema: z.object({
      topic: z.string().describe("主题：meridian（归经）/ category（穴类）/ location（3D 定位）"),
      difficulty: z.enum(["easy", "medium", "hard"]).default("easy"),
      meridian_id: z.string().optional().describe("限定经络代码（如 LU）：只从该经出题，用于「测这条经」"),
      codes: z.array(z.string()).optional().describe("限定穴位池（如刚看过的几个穴）；优先级高于 meridian_id"),
    }),
    _meta: UI_META,
  }, async (args: any): Promise<CallToolResult> => {
    const db = await getDB();
    const topic = args.topic || "meridian";
    const difficulty = args.difficulty || "easy";

    // 题池限定：codes > meridian_id > 全库；限定了却取不到时回退全库，
    // 避免 AI 传了过期 code 就完全出不了题。
    const codes: string[] = Array.isArray(args.codes)
      ? args.codes.filter((c: unknown): c is string => typeof c === "string" && c.length > 0)
      : [];
    const meridianId = typeof args.meridian_id === "string" ? args.meridian_id : "";
    const scoped = codes.length > 0 || !!meridianId;
    const scope = codes.length
      ? { sql: ` AND p.code IN (${codes.map(() => "?").join(",")})`, params: codes as any[] }
      : meridianId
        ? { sql: " AND p.meridian_id = ?", params: [meridianId] as any[] }
        : { sql: "", params: [] as any[] };
    const pick = (base: string): any[] => {
      const attempt = (s: { sql: string; params: any[] }) =>
        queryAll(db, `${base}${s.sql} ORDER BY RANDOM() LIMIT 1`, s.params);
      const first = attempt(scope);
      return first.length || !scoped ? first : attempt({ sql: "", params: [] });
    };

    let question: any = null;
    if (topic === "meridian") {
      const points = pick(
        "SELECT p.code, p.name, p.meridian_id FROM points p WHERE p.catalog = 'standard'");
      if (points.length > 0) {
        const p = points[0];
        const m = queryOne(db, "SELECT id, name FROM meridians WHERE id = ?", [p.meridian_id]);
        // 3 个干扰项取自其它经络
        const wrongOptions = queryAll(db,
          "SELECT id as code, name FROM meridians WHERE id != ? ORDER BY RANDOM() LIMIT 3", [p.meridian_id]);
        const options = [p.meridian_id, ...wrongOptions.map((w: any) => w.code)];
        options.sort(() => Math.random() - 0.5);
        question = {
          type: "meridian",
          question: `穴位「${p.name}（${p.code}）」属于哪条经络？`,
          point_code: p.code,
          point_name: p.name,
          correct_answer: p.meridian_id,
          correct_name: m?.name ?? p.meridian_id,
          options: options.map((code: string) => {
            const mer = queryOne(db, "SELECT name FROM meridians WHERE id = ?", [code]);
            return { code, name: mer?.name ?? code };
          }),
        };
      }
    } else if (topic === "category") {
      // 只选「单一穴类」的穴位：兼类穴（如 LR3 同属原/输）会让另一个正确类别被判错
      const points = pick(
        `SELECT p.code, p.name, c.category FROM points p
         JOIN point_categories c ON p.code = c.point_code
         WHERE p.catalog = 'standard'
           AND (SELECT COUNT(*) FROM point_categories c2 WHERE c2.point_code = p.code) = 1`);
      if (points.length > 0) {
        const p = points[0];
        question = {
          type: "category",
          question: `穴位「${p.name}（${p.code}）」属于哪个穴类？`,
          point_code: p.code,
          point_name: p.name,
          correct_answer: p.category,
          correct_name: p.category,
          // 选项必须来自库内实际存在过的类（不能写死，否则新增「郄/募/俞」时答案不在选项里）
          options: (queryAll(db, "SELECT DISTINCT category FROM point_categories").map((r: any) => String(r.category)) as string[])
            .sort(() => Math.random() - 0.5)
            .map((c) => ({ code: c, name: c })),
        };
      }
    } else if (topic === "location") {
      // location 题不给选项：前端让用户在 3D 模型上点位置（QuizState 的默认题型）
      const points = pick(
        "SELECT p.code, p.name FROM points p WHERE p.catalog = 'standard'");
      if (points.length > 0) {
        const p = points[0];
        question = {
          type: "location",
          question: `请在 3D 模型上点出「${p.name}（${p.code}）」的位置`,
          point_code: p.code,
          point_name: p.name,
          correct_answer: p.code,
          correct_name: p.name,
          options: [],
        };
      }
    }

    if (!question) {
      return { content: [{ type: "text", text: "无法生成题目" }] };
    }
    return {
      content: [{ type: "text", text: question.question }],
      structuredContent: { quiz: question, difficulty },
      _meta: UI_META,
    };
  });

  // === Register App HTML resource ===
  registerAppResource(server, "中医针灸 3D 交互 App", APP_URI,
    { mimeType: RESOURCE_MIME_TYPE, description: "中医针灸 3D 交互 App" },
    async (): Promise<ReadResourceResult> => {
      let html = "<html><body><h1>TCM Acupuncture App</h1><p>Connecting...</p></body></html>";
      if (existsSync(APP_HTML_PATH)) {
        html = readFileSync(APP_HTML_PATH, "utf-8");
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
