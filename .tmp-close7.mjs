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

const tryTrial = async (label) => {
  try { await f.locator('[data-close="meridian"]').click({ trial: true, timeout: 1200 }); console.log(label, "OK"); }
  catch { console.log(label, "FAIL"); }
};
await tryTrial("原样");
await f.evaluate(() => { document.querySelector("[data-meridian-scroll]").style.height = "216px"; });
await p.waitForTimeout(300); await tryTrial("高度 216px 固定");
await f.evaluate(() => { const s = document.querySelector("[data-meridian-scroll]"); s.style.backdropFilter = "none"; s.style.boxShadow = "none"; s.style.borderRadius = "0"; s.style.background = "#222"; });
await p.waitForTimeout(300); await tryTrial("去阴影/圆角/渐变");
await f.evaluate(() => { document.querySelector("[data-meridian-scroll]").style.position = "fixed"; });
await p.waitForTimeout(300); await tryTrial("position fixed");
await b.close();
