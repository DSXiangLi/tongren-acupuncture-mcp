import { createServer } from "../server/server.ts";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";

async function test() {
  const s = createServer() as any;
  await s.connect(new StdioServerTransport());

  // Dig into the internal server
  const inner = s.server;
  console.log("Inner server keys:", Object.keys(inner));
  console.log("Has _requestHandlers:", !!inner?._requestHandlers);
  if (inner?._requestHandlers) {
    console.log("Handler keys:", Object.keys(inner._requestHandlers));
    const handler = inner._requestHandlers["tools/list"];
    if (handler) {
      const result = handler({}, {});
      console.log("Tool count:", result.tools.length);
      console.log("Tools:", result.tools.map((t: any) => t.name));
    }
  }
  process.exit(0);
}

test().catch((e) => { console.error(e); process.exit(1); });
