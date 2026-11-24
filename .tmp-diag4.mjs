import { chromium } from "playwright";
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 820 } });
await p.goto("http://localhost:8080/", { waitUntil: "domcontentloaded" });
let f = null;
for (let i = 0; i < 90 && !f; i++) { for (const x of p.frames()) { try { if ((await x.evaluate(() => window.__tcm?.snapshot?.()?.total ?? 0)) > 0) { f = x; break; } } catch {} } if (!f) await p.waitForTimeout(900); }
for (let i = 0; i < 60; i++) { if (!(await f.evaluate(() => document.body.innerText)).includes("加载中")) break; await p.waitForTimeout(600); }
await p.waitForTimeout(500);

await p.evaluate(() => window.__host.callTool("trace_meridian", { meridian_id: "ST" }));
await p.waitForTimeout(1200);
const s2 = await f.evaluate(async () => {
  const out = [];
  const btn = document.querySelector('[aria-label="关闭经络"]');
  const strip = document.querySelector("[data-meridian-scroll]");
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => requestAnimationFrame(r));
    const r = btn.getBoundingClientRect();
    out.push({
      btn: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      stripH: Math.round(strip.getBoundingClientRect().height),
      anim: getComputedStyle(btn).animationName,
      trans: getComputedStyle(btn).transition,
      stripTransform: getComputedStyle(strip).transform,
      text: btn.textContent,
    });
  }
  return out;
});
console.log(JSON.stringify(s2, null, 1));
await b.close();
