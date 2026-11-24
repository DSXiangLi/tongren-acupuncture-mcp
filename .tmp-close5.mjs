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
const info = await f.evaluate(() => {
  const de = document.documentElement, body = document.body;
  return {
    deScrollH: de.scrollHeight, deClientH: de.clientHeight, deScrollTop: de.scrollTop,
    bodyScrollH: body.scrollHeight, bodyScrollTop: body.scrollTop,
    bodyOverflow: getComputedStyle(body).overflow, htmlOverflow: getComputedStyle(de).overflow,
    rootRect: (() => { const r = document.querySelector("#root")?.getBoundingClientRect(); return r && [r.width, r.height]; })(),
    iframeInHost: window.parent === window ? "no-parent" : "in-iframe",
  };
});
console.log(JSON.stringify(info));
// 采样 scrollTop 20 帧，看是否在抖
const scrolls = await f.evaluate(async () => {
  const out = [];
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => requestAnimationFrame(r));
    out.push([document.documentElement.scrollTop, document.body.scrollTop]);
  }
  return [...new Set(out.map((x) => x.join(",")))];
});
console.log("scrollTop variants:", JSON.stringify(scrolls));
await b.close();
