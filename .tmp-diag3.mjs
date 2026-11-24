import { chromium } from "playwright";
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 820 } });
await p.goto("http://localhost:8080/", { waitUntil: "domcontentloaded" });
let f = null;
for (let i = 0; i < 90 && !f; i++) { for (const x of p.frames()) { try { if ((await x.evaluate(() => window.__tcm?.snapshot?.()?.total ?? 0)) > 0) { f = x; break; } } catch {} } if (!f) await p.waitForTimeout(900); }
for (let i = 0; i < 60; i++) { if (!(await f.evaluate(() => document.body.innerText)).includes("加载中")) break; await p.waitForTimeout(600); }
await p.waitForTimeout(500);
await p.evaluate(() => window.__host.callTool("trace_meridian", { meridian_id: "ST" }));
await p.waitForTimeout(1000);
console.log("关闭按钮个数:", await f.locator('[aria-label="关闭经络"]').count());
console.log("经卷个数:", await f.locator("[data-meridian-scroll]").count());
try {
  await f.locator('[aria-label="关闭经络"]').click({ timeout: 3000 });
} catch (e) {
  console.log("完整错误:\n" + String(e).slice(0, 900));
}
// 直接派发点击，看 handler 是否工作
const res = await f.evaluate(() => {
  const btn = document.querySelector('[aria-label="关闭经络"]');
  btn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  return new Promise((r) => setTimeout(() => r(!!document.querySelector("[data-meridian-scroll]")), 400));
});
console.log("dispatchEvent 之后还有经卷?", res);
await b.close();
