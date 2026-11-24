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
const data = await f.evaluate(async () => {
  const btn = document.querySelector('[data-close="meridian"]');
  const rows = [];
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => requestAnimationFrame(r));
    const r = btn.getBoundingClientRect();
    const cs = getComputedStyle(btn);
    rows.push([r.x, r.y, r.width, r.height, cs.transform, cs.opacity, cs.visibility]);
  }
  const uniq = new Map();
  for (const r of rows) uniq.set(r.slice(0, 4).join(","), (uniq.get(r.slice(0, 4).join(",")) ?? 0) + 1);
  return {
    variants: [...uniq.entries()].slice(0, 6),
    transform: rows[0][4], opacity: rows[0][5], visibility: rows[0][6],
    dpr: devicePixelRatio, innerH: innerHeight,
    parentPE: getComputedStyle(btn.parentElement).pointerEvents,
    rootPE: getComputedStyle(document.body).pointerEvents,
  };
});
console.log(JSON.stringify(data, null, 1));
await b.close();
