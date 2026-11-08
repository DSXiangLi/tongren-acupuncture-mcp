import { Client } from "@modelcontextprotocol/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

async function test() {
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost:3001/mcp"));
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(transport);

  const tools = await client.listTools();
  console.log("Tool count:", tools.tools.length);
  console.log("All tools:", tools.tools.map((t) => t.name).join(", "));

  // Try calling start_quiz directly
  try {
    const result = await client.callTool({ name: "start_quiz", arguments: { topic: "meridian" } });
    const sc = result.structuredContent as any;
    console.log("start_quiz:", sc?.quiz?.question);
  } catch (e: any) {
    console.log("start_quiz error:", e.message);
  }

  // Try load_all_points
  try {
    const result = await client.callTool({ name: "load_all_points", arguments: {} });
    const sc = result.structuredContent as any;
    console.log("load_all_points:", sc?.count, "points");
  } catch (e: any) {
    console.log("load_all_points error:", e.message);
  }

  // Try load_book_markdown
  try {
    const result = await client.callTool({ name: "load_book_markdown", arguments: { path: "zhenjiu_dajeng/vol6.md" } });
    const sc = result.structuredContent as any;
    console.log("load_book_markdown:", sc?.size, "bytes");
  } catch (e: any) {
    console.log("load_book_markdown error:", e.message);
  }

  await client.close();
}

test().catch(console.error);
