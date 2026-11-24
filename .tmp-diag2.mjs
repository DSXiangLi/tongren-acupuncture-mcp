import { chromium } from "playwright";
const b = await chromium.launch();
for (const vp of [{ width: 1280, height: 820 }, { width: 1000, height: 620 }]) {
  const p = await b.newPage({ viewport: vp });
  await p.goto("http://localhost:8080/", { waitUntil: "domcontentloaded" });
  let f = null;
  for (let i = 0; i < 90 && !f; i++) { for (const x of p.frames()) { try { if ((await x.evaluate(() => window.__tcm?.snapshot?.()?.total ?? 0)) > 0) { f = x; break; } } catch {} } if (!f) await p.waitForTimeout(900); }
  for (let i = 0; i < 60; i++) { if (!(await f.evaluate(() => document.body.innerText)).includes("加载中")) break; await p.waitForTimeout(600); }
  await p.waitForTimeout(500);
  await p.evaluate(() => window.__host.callTool("trace_meridian", { meridian_id: "ST" }));
  await p.waitForTimeout(1000);
  // 打开经卷里的一个穴 → 卡片
  await f.locator('[data-meridian-point="ST36"]').first().click();
  await p.waitForTimeout(1000);
  const geo = await f.evaluate(() => {
    const card = document.querySelector("[data-callout]")?.getBoundingClientRect();
    const strip = document.querySelector("[data-meridian-scroll]")?.getBoundingClientRect();
    const btn = document.querySelector('[aria-label="关闭经络"]');
    const r = btn?.getBoundingClientRect();
    const cx = r ? r.left + r.width / 2 : 0, cy = r ? r.top + r.height / 2 : 0;
    const top = r ? document.elementFromPoint(cx, cy) : null;
    return {
      card: card && { l: Math.round(card.left), t: Math.round(card.top), r: Math.round(card.right), b: Math.round(card.bottom) },
      strip: strip && { l: Math.round(strip.left), t: Math.round(strip.top), r: Math.round(strip.right), b: Math.round(strip.bottom) },
      closeAt: r && { x: Math.round(cx), y: Math.round(cy) },
      topAtClose: top ? (top.getAttribute("aria-label") || top.className || top.tagName) : null,
      overlap: card && strip ? !(card.right < strip.left || card.left > strip.right || card.bottom < strip.top || card.top > strip.bottom) : null,
    };
  });
  console.log(vp.width + "x" + vp.height, JSON.stringify(geo));
  // 真实点击关闭（不用 force）
  let clicked;
  try { await f.locator('[aria-label="关闭经络"]').click({ timeout: 2500 }); clicked = "ok"; }
  catch (e) { clicked = "FAILED: " + String(e).split("\n")[0].slice(0, 90); }
  await p.waitForTimeout(500);
  console.log("  点击关闭:", clicked, "→ 仍在?", await f.locator("[data-meridian-scroll]").count());
  await p.close();
}
await b.close();
