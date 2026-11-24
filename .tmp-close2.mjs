import { chromium } from "playwright";
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 820 } });
await p.goto("http://localhost:8080/", { waitUntil: "domcontentloaded" });
let f = null;
for (let i = 0; i < 90 && !f; i++) { for (const x of p.frames()) { try { if ((await x.evaluate(() => window.__tcm?.snapshot?.()?.total ?? 0)) > 0) { f = x; break; } } catch {} } if (!f) await p.waitForTimeout(900); }
for (let i = 0; i < 60; i++) { if (!(await f.evaluate(() => document.body.innerText)).includes("加载中")) break; await p.waitForTimeout(600); }
await p.waitForTimeout(400);
await f.locator('[data-bar="meridian"]').click({ timeout: 3000 }).then(() => console.log("底栏经络 OK")).catch((e) => console.log("底栏经络 FAIL"));
await p.waitForTimeout(300);
await f.locator('[data-meridian="LU"]').first().click({ timeout: 3000 }).then(() => console.log("列表经络 OK")).catch(() => console.log("列表经络 FAIL"));
await p.waitForTimeout(800);
for (const sel of ['[data-paired]', '[data-meridian-point="LU1"]', '[data-close="meridian"]']) {
  const t0 = Date.now();
  try { await f.locator(sel).first().click({ timeout: 2500, trial: true }); console.log(sel, "trial OK", Date.now() - t0, "ms"); }
  catch { console.log(sel, "trial FAIL", Date.now() - t0, "ms"); }
}
await b.close();
