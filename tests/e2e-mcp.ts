/**
 * e2e-mcp.ts — MCP 协议端到端测试（自包含，stdio 传输）
 *
 * 自动 spawn 服务器子进程（stdio），验证：
 *   - 工具/资源注册
 *   - 核心工具调用（query_point / query_by_meridian / get_classic_text）
 *   - UI 资源读取（mcp-app.html + 服务器源注入）
 *   - 古籍内容（奇经八脉考）
 *
 * Usage: npm run test:e2e   或   npx tsx tests/e2e-mcp.ts
 */
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) {
    passed++;
    console.log(`  ✅ ${name}${detail ? " — " + detail : ""}`);
  } else {
    failed++;
    console.log(`  ❌ ${name}${detail ? " — " + detail : ""}`);
  }
}

async function main(): Promise<void> {
  console.log("=== TCM Acupuncture MCP E2E (stdio) ===\n");

  const transport = new StdioClientTransport({
    command: "node",
    args: [
      join(ROOT, "node_modules", "tsx", "dist", "cli.mjs"),
      join(ROOT, "server", "main.ts"),
      "--stdio",
    ],
  });
  const client = new Client({ name: "e2e-test", version: "1.0.0" });
  await client.connect(transport);

  // UI 资源 URI 带构建指纹（?v=<mtime>），宿主据此判断是否换包，不能写死无参 URI
  const UI_URI_RE = /^ui:\/\/tcm-acupuncture\/mcp-app\.html(\?v=\d+)?$/;

  // 1. 工具注册（数据通道已改走 resource，工具数 = 12）
  const tools = await client.listTools();
  const names = new Set(tools.tools.map((t) => t.name));
  check("tools listed (>=12)", tools.tools.length >= 12, `${tools.tools.length} tools`);
  for (const t of ["open_acupuncture_app", "query_point", "query_by_meridian", "get_classic_text", "start_quiz"]) {
    check(`tool ${t}`, names.has(t));
  }
  // 工具定义里也必须带 _meta.ui.resourceUri（宿主在 tools/list 时据此预取 widget HTML）
  const oaaTool = tools.tools.find((t) => t.name === "open_acupuncture_app") as any;
  const toolUri = oaaTool?._meta?.ui?.resourceUri as string | undefined;
  check("open_acupuncture_app tool definition carries _meta.ui.resourceUri",
    !!toolUri && UI_URI_RE.test(toolUri) && toolUri.includes("?v="), toolUri ?? "missing");

  // 展示型工具的 tools/list 声明也必须带（否则宿主不知道它「能」渲染 UI）
  for (const t of ["highlight_points", "show_point", "trace_meridian", "open_book", "answer_question", "start_quiz", "write_analysis_cards"]) {
    const def = tools.tools.find((x) => x.name === t) as any;
    check(`tool ${t} 声明 _meta.ui.resourceUri`, UI_URI_RE.test(String(def?._meta?.ui?.resourceUri ?? "")),
      def?._meta?.ui?.resourceUri ?? "missing");
  }
  // 查询型工具绝不该声明：定义带 meta = 宿主为每一次调用新开一个视图
  // （2026-12-01 事故：query_point 曾带 meta 做「present 可选展示」→ 查一次弹一个窗口）
  for (const t of ["search_points", "query_point", "query_by_meridian", "get_classic_text", "get_combination", "query_guideline", "query_by_category", "query_by_region"]) {
    const def = tools.tools.find((x) => x.name === t) as any;
    check(`tool ${t} 不声明 _meta.ui.resourceUri（查询不该开视图）`, !def?._meta?.ui?.resourceUri,
      def?._meta?.ui?.resourceUri ?? "none");
  }
  // 查询工具不该再有 present 参数（展示走 show_point / trace_meridian）
  for (const t of ["query_point", "query_by_meridian"]) {
    const def = tools.tools.find((x) => x.name === t) as any;
    check(`tool ${t} 不再有 present 参数`, !("present" in (def?.inputSchema?.properties ?? {})),
      Object.keys(def?.inputSchema?.properties ?? {}).join(","));
  }

  // 2. 资源注册
  const resources = await client.listResources();
  check("ui resource registered",
    resources.resources.some((r) => UI_URI_RE.test(r.uri)),
    resources.resources.map((r) => r.uri).filter((u) => u.includes("mcp-app")).join(",") || "missing");

  // 2b. open_acupuncture_app 调用结果必须带 _meta.ui.resourceUri（宿主据此渲染 widget）
  const oaa = await client.callTool({ name: "open_acupuncture_app", arguments: { initial_view: "front" } });
  const oaaMeta = (oaa as any)?._meta as any;
  const callUri = oaaMeta?.ui?.resourceUri as string | undefined;
  check("open_acupuncture_app CallToolResult carries _meta.ui.resourceUri",
    !!callUri && UI_URI_RE.test(callUri), callUri ?? "missing");

  // 2c. 查询 / 展示分工具（2026-12-01 修正）：查询恒不带 meta，展示恒带
  const qpPlain = await client.callTool({ name: "query_point", arguments: { code: "LI4" } }) as any;
  check("query_point 不带 ui meta（查询不该开视图）", !qpPlain?._meta?.ui?.resourceUri,
    qpPlain?._meta?.ui?.resourceUri ?? "none");
  const qpLegacyPresent = await client.callTool({ name: "query_point", arguments: { code: "LI4", present: true } }) as any;
  check("query_point 传 present=true 也不带 ui meta（参数已废，不会偷偷开视图）",
    !qpLegacyPresent?._meta?.ui?.resourceUri, qpLegacyPresent?._meta?.ui?.resourceUri ?? "none");
  const qmPlain = await client.callTool({ name: "query_by_meridian", arguments: { meridian_id: "LU" } }) as any;
  check("query_by_meridian 不带 ui meta", !qmPlain?._meta?.ui?.resourceUri);
  const show = await client.callTool({ name: "show_point", arguments: { point_code: "LI4" } }) as any;
  check("show_point 返回体带 ui meta（展示型恒带）",
    UI_URI_RE.test(String(show?._meta?.ui?.resourceUri ?? "")), show?._meta?.ui?.resourceUri ?? "missing");
  check("show_point LI4 → 合谷",
    (show?.structuredContent as any)?.name === "合谷" && (show?.structuredContent as any)?.found === true,
    (show?.structuredContent as any)?.name ?? "missing");
  const hl = await client.callTool({ name: "highlight_points", arguments: { codes: ["LI4"] } }) as any;
  check("highlight_points 返回体带 ui meta（展示型恒带）",
    UI_URI_RE.test(String(hl?._meta?.ui?.resourceUri ?? "")));
  const sp = await client.callTool({ name: "search_points", arguments: { q: "合谷" } }) as any;
  check("search_points 返回体不带 ui meta（查询型）", !sp?._meta?.ui?.resourceUri);

  // 3. query_point
  const qp = await client.callTool({ name: "query_point", arguments: { code: "LI4" } });
  const qpSc = qp.structuredContent as any;
  check("query_point LI4 → 合谷", qpSc?.name === "合谷" && qpSc?.categories?.includes("原"), qpSc?.name);
  const li4Steps = qpSc?.location?.steps;
  check("query_point LI4 → 取穴步骤 2 步（骨度/解剖参照）",
    Array.isArray(li4Steps) && li4Steps.length === 2 && String(li4Steps[0]?.text).includes("第一掌骨"),
    JSON.stringify(li4Steps));
  const qpLi11 = await client.callTool({ name: "query_point", arguments: { code: "LI11" } });
  const li11Loc = (qpLi11.structuredContent as any)?.location;
  check("query_point LI11 → 体位注记（GB/T 5.2.11 在前）",
    li11Loc?.steps?.[0]?.kind === "posture" && String(li11Loc.steps[0].text).includes("屈肘90°") && String(li11Loc.source).includes("5.2.11"),
    JSON.stringify(li11Loc?.steps?.[0]));

  // 4. query_by_meridian
  const qm = await client.callTool({ name: "query_by_meridian", arguments: { meridian_id: "LU" } });
  const qmSc = qm.structuredContent as any;
  check("query_by_meridian LU → 11 穴", (qmSc?.points?.length ?? 0) >= 11, `${qmSc?.points?.length ?? 0} 穴`);
  // 循行原文：L2 meridian_sections（《灵枢·经脉第十》），必须带段落定位可回溯
  const course = qmSc?.course;
  check("query_by_meridian LU → 循行原文（灵枢）",
    !!course?.text?.includes("起於中焦") && course?.book?.includes("灵枢") && course?.paraStart != null,
    course ? `${String(course.text).length} 字 · 段 ${course.paraStart}-${course.paraEnd}` : "missing");
  check("query_by_meridian LU → 病候原文（是动/所生病）",
    !!qmSc?.channel?.text?.includes("是動則病"), qmSc?.channel ? "ok" : "missing");

  // 5. get_classic_text（古籍内容）
  const gc = await client.callTool({ name: "get_classic_text", arguments: { point_code: "ST36" } });
  const gcSc = gc.structuredContent as any;
  check("get_classic_text ST36", (gcSc?.entries?.length ?? 0) > 0, `${gcSc?.entries?.length ?? 0} 条`);

  // 6. 新增穴位（印堂 EX-HN3）存在
  const qp2 = await client.callTool({ name: "query_point", arguments: { code: "EX-HN3" } });
  check("query_point EX-HN3 → 印堂", (qp2.structuredContent as any)?.name === "印堂");

  // 6c. 临床指南：资源 + 工具
  const cgRes = await client.readResource({ uri: "data://clinical-guidelines" });
  const cg = JSON.parse((cgRes.contents?.[0] as any)?.text ?? "{}");
  check("data://clinical-guidelines 258 条 / 28 部指南",
    cg.count >= 250 && new Set((cg.guides ?? []).map((g: any) => g.guidelineName)).size >= 28,
    `${cg.count} 条 / ${new Set((cg.guides ?? []).map((g: any) => g.guidelineName)).size} 部`);
  const cgOne = (cg.guides ?? []).find((g: any) => g.points?.length > 0);
  check("指南条目带取穴与证据等级", !!cgOne?.grade && Array.isArray(cgOne?.points) && cgOne.points.length > 0,
    `${cgOne?.diseaseModern} ${cgOne?.grade} ${cgOne?.points?.length} 穴`);
  const qg = await client.callTool({ name: "query_guideline", arguments: { disease: "腰痛" } });
  const qgSc = qg.structuredContent as any;
  check("query_guideline 按病名查（腰痛）", (qgSc?.guides?.length ?? 0) > 0, `${qgSc?.guides?.length ?? 0} 条`);
  const qg2 = await client.callTool({ name: "query_guideline", arguments: { point_code: "ST36" } });
  check("query_guideline 按穴位反查（ST36）", ((qg2.structuredContent as any)?.guides?.length ?? 0) > 0,
    `${(qg2.structuredContent as any)?.guides?.length ?? 0} 条`);

  // 6b. data://point-classics 必须带 bookId + vol，卡片「打开原文」才能一次跳对卷
  const pcRes = await client.readResource({ uri: "data://point-classics" });
  const pc = JSON.parse((pcRes.contents?.[0] as any)?.text ?? "{}");
  const st36 = (pc.byPoint?.ST36 ?? [])[0];
  check("data://point-classics 带 bookId", !!st36?.bookId, st36?.bookId ?? "missing");
  check("data://point-classics 带 vol（可精确跳卷）", typeof st36?.vol === "number" && st36.vol > 0, `vol=${st36?.vol}`);
  const allHaveLoc = Object.values(pc.byPoint ?? {}).flat().every((e: any) => e.bookId && typeof e.vol === "number");
  check("全部古籍条目都能定位到书+卷", allHaveLoc);

  // 6c. start_quiz：三种题型 / 题池限定 / 兼类穴排除（协议层回归）
  // 2026-12-01：原来这里只校验「工具存在 + 带 ui meta」，topic 三个分支没有常驻用例，
  // 服务端改坏也不会红；现在逐分支钉住。
  const quizOf = (r: any) => (r?.structuredContent as any)?.quiz;
  const qMer = await client.callTool({ name: "start_quiz", arguments: { topic: "meridian" } }) as any;
  const qMerQ = quizOf(qMer);
  check("start_quiz(meridian) → type=meridian、4 个选项", qMerQ?.type === "meridian" && qMerQ?.options?.length === 4,
    `type=${qMerQ?.type} opts=${qMerQ?.options?.length}`);
  check("start_quiz(meridian) 返回体带 ui meta（展示型）",
    UI_URI_RE.test(String(qMer?._meta?.ui?.resourceUri ?? "")), qMer?._meta?.ui?.resourceUri ?? "missing");
  const qMerPoint = await client.callTool({ name: "query_point", arguments: { code: qMerQ?.point_code } }) as any;
  const trueMerId = (qMerPoint.structuredContent as any)?.meridian?.id;
  check("start_quiz(meridian) 正确归经在选项里（与 query_point 一致）",
    !!trueMerId && (qMerQ?.options ?? []).some((o: any) => o.code === trueMerId) && qMerQ?.correct_answer === trueMerId,
    `point=${qMerQ?.point_code} want=${trueMerId}`);
  check("start_quiz(meridian) 干扰项互不重复", new Set((qMerQ?.options ?? []).map((o: any) => o.code)).size === 4);

  let scopedOk = 0;
  for (let i = 0; i < 6; i++) {
    const r = await client.callTool({ name: "start_quiz", arguments: { topic: "meridian", meridian_id: "LU" } }) as any;
    const q = quizOf(r);
    const p = await client.callTool({ name: "query_point", arguments: { code: q?.point_code } }) as any;
    if ((p.structuredContent as any)?.meridian?.id === "LU") scopedOk++;
  }
  check("start_quiz(meridian, meridian_id=LU) 题池锁定该经（6 次全 LU）", scopedOk === 6, `${scopedOk}/6`);

  const qCodes = ["LI4", "LI11", "ST36"];
  let codesOk = 0;
  for (let i = 0; i < 5; i++) {
    const r = await client.callTool({ name: "start_quiz", arguments: { topic: "location", codes: qCodes } }) as any;
    if (qCodes.includes(quizOf(r)?.point_code)) codesOk++;
  }
  check("start_quiz(codes=[...]) 题池限定在这几个穴（5 次全中）", codesOk === 5, `${codesOk}/5`);

  const qBad = await client.callTool({ name: "start_quiz", arguments: { topic: "location", codes: ["ZZ99"] } }) as any;
  check("start_quiz 传无效 codes → 回退全库仍出题（不返回「无法生成题目」）",
    !!quizOf(qBad)?.point_code && quizOf(qBad)?.point_code !== "ZZ99", quizOf(qBad)?.point_code ?? "missing");

  let catOk = 0;
  let catOptOk = 0;
  for (let i = 0; i < 12; i++) {
    const r = await client.callTool({ name: "start_quiz", arguments: { topic: "category" } }) as any;
    const q = quizOf(r);
    const p = await client.callTool({ name: "query_point", arguments: { code: q?.point_code } }) as any;
    const cats: string[] = (p.structuredContent as any)?.categories ?? [];
    // 兼类穴（如 LR3 同属原/输）会让另一个正确类别被判错 —— 必须只出单穴类穴
    if (cats.length === 1 && q?.correct_answer === cats[0]) catOk++;
    if ((q?.options ?? []).some((o: any) => o.code === q?.correct_answer)) catOptOk++;
  }
  check("start_quiz(category) 只抽单一穴类穴（12 次全中）", catOk === 12, `${catOk}/12`);
  check("start_quiz(category) 正确类别在选项里（12 次全中）", catOptOk === 12, `${catOptOk}/12`);

  const qLoc = await client.callTool({ name: "start_quiz", arguments: { topic: "location", difficulty: "medium" } }) as any;
  check("start_quiz(location) → type=location 且无选项（3D 作答）",
    quizOf(qLoc)?.type === "location" && (quizOf(qLoc)?.options ?? []).length === 0,
    `type=${quizOf(qLoc)?.type} opts=${(quizOf(qLoc)?.options ?? []).length}`);
  check("start_quiz 回传 difficulty", (qLoc.structuredContent as any)?.difficulty === "medium",
    String((qLoc.structuredContent as any)?.difficulty));

  // 7. UI 资源读取（用工具实际下发的带指纹 URI）
  const rr = await client.readResource({ uri: callUri ?? "ui://tcm-acupuncture/mcp-app.html" });
  const content = rr.contents?.[0];
  const html = content && "text" in content ? content.text : "";
  check("resource html loaded (>10KB)", html.length > 10000, `${Math.round(html.length / 1024)}KB`);
  check("no server origin injected (data via resources)", !html.includes("__MCP_SERVER_ORIGIN__"));
  check("three.js inlined", /three|WebGL/i.test(html));

  // 8. 数据资源（经 resources/read 免授权读取）
  const manifestRes = await client.readResource({ uri: "data://manifest" });
  const manifest = JSON.parse(manifestRes.contents?.[0] && "text" in manifestRes.contents[0] ? manifestRes.contents[0].text : "{}");
  check("data://manifest (body totalChunks + classics)", manifest.body?.totalChunks > 0 && Array.isArray(manifest.classics), `totalChunks=${manifest.body?.totalChunks}, classics=${manifest.classics?.length}`);

  const atlasRes = await client.readResource({ uri: "data://atlas" });
  const atlas = JSON.parse(atlasRes.contents?.[0] && "text" in atlasRes.contents[0] ? atlasRes.contents[0].text : "{}");
  check("data://atlas", atlas.parts?.length > 0, `${atlas.parts?.length} parts`);

  let binBytes = 0;
  for (let c = 0; c < (manifest.body?.totalChunks ?? 0); c++) {
    const br = await client.readResource({ uri: `data://body/${c}` });
    const b = br.contents?.[0];
    if (b && "text" in b) {
      const parsed = JSON.parse(b.text);
      binBytes += Math.ceil((parsed.base64 ?? "").length * 0.75);
    }
  }
  check("data://body/* chunks sum to full size", binBytes > 5_000_000, `${manifest.body?.totalChunks} chunks, ~${Math.round(binBytes / 1024 / 1024)}MB`);

  const surfRes = await client.readResource({ uri: "data://meridian-surface" });
  const surf = JSON.parse(surfRes.contents?.[0] && "text" in surfRes.contents[0] ? surfRes.contents[0].text : '{"points":[]}');
  const extraRes = await client.readResource({ uri: "data://extra-surface" });
  const extra = JSON.parse(extraRes.contents?.[0] && "text" in extraRes.contents[0] ? extraRes.contents[0].text : '{"points":[]}');
  check("data://meridian-surface + extra-surface", Array.isArray(surf.points) && Array.isArray(extra.points), `standard=${surf.points?.length} + extra=${extra.points?.length}`);

  const ptsRes = await client.readResource({ uri: "data://points" });
  const pts = JSON.parse(ptsRes.contents?.[0] && "text" in ptsRes.contents[0] ? ptsRes.contents[0].text : '{"points":[]}');
  check("data://points", pts.count > 400, `${pts.count} points`);

  // 原文改为「按卷」读取（data://book/{bookId}/{vol}）；整本不再一次性下发
  const booksRes = await client.readResource({ uri: "data://books" });
  const books = JSON.parse(booksRes.contents?.[0] && "text" in booksRes.contents[0] ? booksRes.contents[0].text : '{"books":[]}');
  check("data://books 书目（6 部）", (books.books?.length ?? 0) === 6, `${books.books?.length} 部`);

  const volRes = await client.readResource({ uri: "data://book/zhenjiu_dajeng/6" });
  const vol = JSON.parse(volRes.contents?.[0] && "text" in volRes.contents[0] ? volRes.contents[0].text : "{}");
  const volChars = (vol.sections ?? []).reduce((n: number, x: any) => n + x.paragraphs.join("").length, 0);
  check("data://book/zhenjiu_dajeng/6 卷六原文", volChars > 10000 && !JSON.stringify(vol).includes("anchor:"), `${volChars} 字`);

  await client.close();

  console.log(`\n=== ${passed} passed, ${failed} failed ===`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error("E2E failed:", e);
  process.exit(1);
});
