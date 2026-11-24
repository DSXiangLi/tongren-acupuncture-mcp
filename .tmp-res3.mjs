import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
const c = new Client({ name: "probe", version: "1" });
await c.connect(new StreamableHTTPClientTransport(new URL("http://localhost:3001/mcp")));
for (const uri of ["data://books", "data://book/zhenjiu_dajeng/6", "data://book/zhenjiu_jiayi/3"]) {
  try {
    const r = await c.readResource({ uri });
    const t = r.contents?.[0]?.text ?? "";
    console.log(uri, "→", t.length, "字符 |", t.slice(0, 90).replace(/\n/g, " "));
  } catch (e) {
    console.log(uri, "→ 失败:", String(e).slice(0, 140));
  }
}
await c.close();
