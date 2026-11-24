import { chromium } from "playwright";
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 820 } });
const errs = []; p.on("pageerror", e => errs.push(String(e).slice(0,120)));
await p.goto("http://localhost:8080/", { waitUntil: "domcontentloaded" });
let f = null;
for (let i = 0; i < 90 && !f; i++) { for (const x of p.frames()) { try { if ((await x.evaluate(() => window.__tcm?.snapshot?.()?.total ?? 0)) > 0) { f = x; break; } } catch {} } if (!f) await p.waitForTimeout(900); }
for (let i = 0; i < 60; i++) { if (!(await f.evaluate(() => document.body.innerText)).includes("加载中")) break; await p.waitForTimeout(600); }
await p.waitForTimeout(700);

// 1) 底栏「经络」是新入口吗
await f.locator('[data-bar="meridian"]').click();
await p.waitForTimeout(500);
console.log("点底栏经络 → 抽屉:", await f.locator("[data-browse-panel]").count(), "视角:", await f.evaluate(() => document.querySelector("[data-lens].active")?.textContent ?? [...document.querySelectorAll("[data-lens]")].map(e => e.getAttribute("data-lens")).join(",")));
await f.locator('[data-meridian="LU"]').first().click();
await p.waitForTimeout(1000);
const g = await f.evaluate(() => {
  const s = document.querySelector("[data-meridian-scroll]");
  const btn = s?.querySelector('[data-close="meridian"]');
  const r = btn?.getBoundingClientRect();
  return { strip: !!s, closeBox: r && [Math.round(r.width), Math.round(r.height)], text: (s?.textContent ?? "").replace(/\s+/g, " ").slice(0, 80) };
});
console.log("经卷:", JSON.stringify(g));
// 2) 用 locator 点关闭（之前会超时）
let ok = "ok";
try { await f.locator('[data-close="meridian"]').click({ timeout: 3000 }); } catch (e) { ok = "FAILED"; }
await p.waitForTimeout(500);
console.log("locator 关闭:", ok, "→ 还剩", await f.locator("[data-meridian-scroll]").count());
// 3) 典籍：书卷导航
await f.locator('button', { hasText: "典籍" }).click();
await p.waitForTimeout(1500);
const bk = await f.evaluate(() => {
  const sel = document.querySelector("[data-book-select]");
  const vol = document.querySelector("[data-vol-select]");
  return {
    books: sel ? [...sel.options].map(o => o.textContent) : null,
    vols: vol ? [...vol.options].slice(0, 4).map(o => o.textContent) : null,
    text: (document.body.innerText.match(/针灸大成[\s\S]{0,120}/) ?? [""])[0].replace(/\s+/g, " ").slice(0, 120),
    hasAnchorComment: document.body.innerHTML.includes("anchor:"),
    hasExcerptNote: document.body.innerText.includes("本页为"),
  };
});
console.log("典籍:", JSON.stringify(bk, null, 1));
console.log("errors:", errs);
await b.close();
