/**
 * main.ts — MCP Server 启动入口
 * 支持 HTTP (默认) 和 stdio (--stdio) 两种传输
 *
 * Usage:
 *   npx tsx server/main.ts              # HTTP on port 3001
 *   npx tsx server/main.ts --stdio      # stdio for Claude Desktop
 *   PORT=4000 npx tsx server/main.ts    # custom port
 */
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import type { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import cors from "cors";
import express from "express";
import { join } from "node:path";
import type { Request, Response } from "express";
import { createServer } from "./server.ts";

async function startStreamableHTTPServer(): Promise<void> {
  const port = parseInt(process.env.PORT ?? "3001", 10);
  const app = express();
  app.use(cors());
  app.use(express.json());

  // Serve static files: data/models/* and wiki/sources/* for App iframe
  app.use("/data", express.static(join(process.cwd(), "data")));
  app.use("/wiki", express.static(join(process.cwd(), "wiki")));

  app.all("/mcp", async (req: Request, res: Response) => {
    const server = createServer();
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("MCP error:", error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }
  });

  const httpServer = app.listen(port, () => {
    console.log(`TCM Acupuncture MCP server listening on http://localhost:${port}/mcp`);
  });

  const shutdown = () => {
    console.log("\nShutting down...");
    httpServer.close(() => process.exit(0));
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function startStdioServer(): Promise<void> {
  const server = createServer();
  await server.connect(new StdioServerTransport());
  console.error("TCM Acupuncture MCP server running on stdio");
}

async function main() {
  if (process.argv.includes("--stdio")) {
    await startStdioServer();
  } else {
    await startStreamableHTTPServer();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
