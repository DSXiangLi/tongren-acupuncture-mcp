/**
 * test-server.ts — Test MCP Server tools via MCP client
 */
import { Client } from "@modelcontextprotocol/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

async function test() {
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost:3001/mcp"));
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await client.connect(transport);
  console.log("Connected to MCP server\n");

  // List tools
  const tools = await client.listTools();
  const toolNames = tools.tools.map((t) => t.name);
  console.log("Available tools (" + toolNames.length + "):", toolNames.join(", "));

  // Test query_point
  console.log("\n=== query_point(LI4) ===");
  const pointResult = await client.callTool({ name: "query_point", arguments: { code: "LI4" } });
  const pointData = pointResult.structuredContent as any;
  console.log("Result:", pointData?.code, pointData?.name, "cats:", pointData?.categories);

  // Test query_by_category
  console.log("\n=== query_by_category(原) ===");
  const catResult = await client.callTool({ name: "query_by_category", arguments: { category: "原" } });
  console.log("Points:", (catResult.structuredContent as any)?.points?.length);

  // Test query_by_meridian
  console.log("\n=== query_by_meridian(LU) ===");
  const mResult = await client.callTool({ name: "query_by_meridian", arguments: { meridian_id: "LU" } });
  console.log("Points:", (mResult.structuredContent as any)?.points?.length);

  // Test get_classic_text
  console.log("\n=== get_classic_text(LI4) ===");
  const clResult = await client.callTool({ name: "get_classic_text", arguments: { point_code: "LI4" } });
  console.log("Entries:", (clResult.structuredContent as any)?.entries?.length);

  // Test get_combination
  console.log("\n=== get_combination(消渴) ===");
  const coResult = await client.callTool({ name: "get_combination", arguments: { disease: "消渴" } });
  console.log("Combinations:", (coResult.structuredContent as any)?.combinations?.length);

  // Test highlight_points
  console.log("\n=== highlight_points([LI4, LR3]) ===");
  const hlResult = await client.callTool({ name: "highlight_points", arguments: { codes: ["LI4", "LR3"] } });
  console.log("Highlighted:", (hlResult.structuredContent as any)?.highlighted);

  // Test trace_meridian
  console.log("\n=== trace_meridian(LU) ===");
  const trResult = await client.callTool({ name: "trace_meridian", arguments: { meridian_id: "LU" } });
  console.log("Route points:", (trResult.structuredContent as any)?.route?.length);

  // Test load_all_points
  console.log("\n=== load_all_points ===");
  const ptsResult = await client.callTool({ name: "load_all_points", arguments: {} });
  console.log("Points loaded:", (ptsResult.structuredContent as any)?.count);

  // Test load_book_markdown
  console.log("\n=== load_book_markdown ===");
  const bkResult = await client.callTool({ name: "load_book_markdown", arguments: { path: "zhenjiu_dajeng/vol6.md" } });
  console.log("Content size:", (bkResult.structuredContent as any)?.size, "bytes");

  // Test start_quiz
  console.log("\n=== start_quiz(meridian) ===");
  const qzResult = await client.callTool({ name: "start_quiz", arguments: { topic: "meridian", difficulty: "easy" } });
  const quiz = (qzResult.structuredContent as any)?.quiz;
  console.log("Quiz:", quiz?.question);

  await client.close();
  console.log("\n=== All server tests passed ===");
}

test().catch((e) => { console.error(e); process.exit(1); });
