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
await p.waitForTimeout(900);

const btn = f.locator('[data-close="meridian"]');
console.log("count:", await btn.count());
console.log("box1:", JSON.stringify(await btn.boundingBox()));
await p.waitForTimeout(300);
console.log("box2:", JSON.stringify(await btn.boundingBox()));
console.log("visible:", await btn.isVisible(), "enabled:", await btn.isEnabled());
// trial click 看它到底卡在哪
try { await btn.click({ trial: true, timeout: 2500 }); console.log("trial OK"); }
catch (e) { console.log("trial FAIL:", String(e).split("\n").slice(0, 8).join(" | ")); }
await b.close();
