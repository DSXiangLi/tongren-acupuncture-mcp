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
const anims = await f.evaluate(() => {
  const list = document.getAnimations();
  return list.slice(0, 8).map((a) => {
    const t = a.effect?.target;
    return { name: a.animationName ?? a.id, state: a.playState, target: t ? (t.tagName + "." + (t.className || "")).slice(0, 40) : null };
  }).concat([{ total: list.length }]);
});
console.log(JSON.stringify(anims, null, 1));
// 尝试把 strip 的 backdropFilter 临时去掉，再 trial click
const ok1 = await f.evaluate(() => {
  const s = document.querySelector("[data-meridian-scroll]");
  s.style.backdropFilter = "none";
  return true;
});
try { await f.locator('[data-close="meridian"]').click({ trial: true, timeout: 1500 }); console.log("去 backdropFilter 后 trial OK"); }
catch { console.log("去 backdropFilter 后仍 FAIL"); }
await b.close();
