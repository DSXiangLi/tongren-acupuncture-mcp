import { chromium } from "playwright";
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 820 } });
p.on("console", (m) => { if (m.text().includes("TEMP-BOOK") || m.type() === "error") console.log("CONSOLE:", m.text().slice(0, 200)); });
await p.goto("http://localhost:8080/", { waitUntil: "domcontentloaded" });
let f = null;
for (let i = 0; i < 90 && !f; i++) { for (const x of p.frames()) { try { if ((await x.evaluate(() => window.__tcm?.snapshot?.()?.total ?? 0)) > 0) { f = x; break; } } catch {} } if (!f) await p.waitForTimeout(900); }
for (let i = 0; i < 60; i++) { if (!(await f.evaluate(() => document.body.innerText)).includes("加载中")) break; await p.waitForTimeout(600); }
await p.waitForTimeout(500);
await f.locator('button', { hasText: "典籍" }).click();
await p.waitForTimeout(2000);
console.log("文本:", (await f.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(-120));
await b.close();
