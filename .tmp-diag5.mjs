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

// 1) 真鼠标点关闭按钮中心
const r = await f.evaluate(() => {
  const btn = document.querySelector('[aria-label="关闭经络"]');
  const rr = btn.getBoundingClientRect();
  return { x: rr.left + rr.width / 2, y: rr.top + rr.height / 2 };
});
await p.mouse.click(r.x, r.y);
await p.waitForTimeout(700);
console.log("真实鼠标点 ×：经卷还剩", await f.locator("[data-meridian-scroll]").count());
await p.waitForTimeout(1500);
console.log("1.5s 后：", await f.locator("[data-meridian-scroll]").count());

// 2) 复现：先点穴位开卡，再点 ×
await p.evaluate(() => window.__host.callTool("trace_meridian", { meridian_id: "ST" }));
await p.waitForTimeout(900);
await f.locator('[data-meridian-point="ST36"]').first().click();
await p.waitForTimeout(900);
const r2 = await f.evaluate(() => {
  const btn = document.querySelector('[aria-label="关闭经络"]');
  if (!btn) return null;
  const rr = btn.getBoundingClientRect();
  return { x: rr.left + rr.width / 2, y: rr.top + rr.height / 2, card: !!document.querySelector("[data-callout]") };
});
console.log("开卡后 × 坐标:", JSON.stringify(r2));
if (r2) {
  await p.mouse.click(r2.x, r2.y);
  await p.waitForTimeout(800);
  console.log("开卡后点 ×：经卷还剩", await f.locator("[data-meridian-scroll]").count());
}

// 3) Esc 能关吗
await p.keyboard.press("Escape");
await p.waitForTimeout(400);
console.log("Esc 后经卷:", await f.locator("[data-meridian-scroll]").count(), "卡片:", await f.locator("[data-callout]").count());
await b.close();
