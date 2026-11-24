import { chromium } from "playwright";
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 820 } });
const errs = [];
p.on("pageerror", (e) => errs.push(String(e).slice(0, 160)));
await p.goto("http://localhost:8080/", { waitUntil: "domcontentloaded" });
let f = null;
for (let i = 0; i < 90 && !f; i++) { for (const x of p.frames()) { try { if ((await x.evaluate(() => window.__tcm?.snapshot?.()?.total ?? 0)) > 0) { f = x; break; } } catch {} } if (!f) await p.waitForTimeout(900); }
for (let i = 0; i < 60; i++) { if (!(await f.evaluate(() => document.body.innerText)).includes("加载中")) break; await p.waitForTimeout(600); }
await p.waitForTimeout(600);

// 1) 从「浏览 → 经络」点一条经
await f.locator('button', { hasText: "浏览" }).first().click();
await p.waitForTimeout(400);
await f.locator('[data-lens="meridian"]').click();
await p.waitForTimeout(400);
const listBtns = await f.evaluate(() =>
  [...document.querySelectorAll("[data-browse-panel] button")].slice(0, 8).map((b) => ({
    t: (b.textContent ?? "").slice(0, 14), m: b.getAttribute("data-meridian"),
  })));
console.log("经络视角按钮:", JSON.stringify(listBtns));
const before = await f.evaluate(() => window.__tcm.snapshot().focusedMeridian);
await f.locator('[data-meridian="LU"]').first().click();
await p.waitForTimeout(900);
const afterClick = await f.evaluate(() => ({
  focused: window.__tcm.snapshot().focusedMeridian,
  strip: !!document.querySelector("[data-meridian-scroll]"),
  panel: !!document.querySelector("[data-browse-panel]"),
}));
console.log("点经络前 focused=", before, " 之后:", JSON.stringify(afterClick));

// 2) 关闭按钮：谁在上面？
const closeInfo = await f.evaluate(() => {
  const btn = document.querySelector('[aria-label="关闭经络"]');
  if (!btn) return { found: false };
  const r = btn.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const top = document.elementFromPoint(cx, cy);
  return {
    found: true, rect: { x: Math.round(cx), y: Math.round(cy), w: Math.round(r.width), h: Math.round(r.height) },
    topTag: top?.tagName, topLabel: top?.getAttribute?.("aria-label"), topText: (top?.textContent ?? "").slice(0, 12),
    btnZ: getComputedStyle(btn).zIndex, stripZ: getComputedStyle(document.querySelector("[data-meridian-scroll]")).zIndex,
  };
});
console.log("关闭按钮命中:", JSON.stringify(closeInfo));

if (closeInfo.found) {
  await f.locator('[aria-label="关闭经络"]').click({ force: true });
  await p.waitForTimeout(600);
  console.log("点关闭后:", JSON.stringify(await f.evaluate(() => ({
    strip: !!document.querySelector("[data-meridian-scroll]"),
    focused: window.__tcm.snapshot().focusedMeridian,
  }))));
}
console.log("errors:", errs);
await b.close();
