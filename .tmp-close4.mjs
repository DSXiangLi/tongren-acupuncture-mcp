import { chromium } from "playwright";
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 820 } });
await p.goto("http://localhost:8080/", { waitUntil: "domcontentloaded" });
let f = null;
for (let i = 0; i < 90 && !f; i++) { for (const x of p.frames()) { try { if ((await x.evaluate(() => window.__tcm?.snapshot?.()?.total ?? 0)) > 0) { f = x; break; } } catch {} } if (!f) await p.waitForTimeout(900); }
for (let i = 0; i < 60; i++) { if (!(await f.evaluate(() => document.body.innerText)).includes("加载中")) break; await p.waitForTimeout(600); }
await p.waitForTimeout(400);
await f.locator('[data-bar="meridian"]').click();
await p.waitForTimeout(300);
await f.locator('[data-meridian="LU"]').first().click();
await p.waitForTimeout(800);

// 先量，再 hover，再量
const before = await f.evaluate(() => { const r = document.querySelector('[data-close="meridian"]').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; });
await p.mouse.move(1242, 525);
await p.waitForTimeout(400);
const after = await f.evaluate(() => {
  const el = document.querySelector('[data-close="meridian"]');
  const r = el.getBoundingClientRect();
  const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return { box: [r.x, r.y, r.width, r.height], top: top?.outerHTML?.slice(0, 80) };
});
console.log("before:", JSON.stringify(before));
console.log("after hover:", JSON.stringify(after));
// 检查 hover 时是否有祖先尺寸变化
const dims = await f.evaluate(() => {
  const s = document.querySelector("[data-meridian-scroll]");
  const r = s.getBoundingClientRect();
  return [r.x, r.y, r.width, r.height, s.scrollHeight, s.clientHeight];
});
console.log("strip:", JSON.stringify(dims));
await b.close();
