/**
 * test-diagnose.ts — 诊断 App 在 Host 环境中的加载问题
 * 用 Playwright 模拟 Host 打开 App，收集所有网络请求和 console 日志
 */
import { chromium } from "playwright";

async function diagnose() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

  // 收集所有 console 消息
  const consoleMsgs: { type: string; text: string }[] = [];
  page.on("console", (msg) => {
    consoleMsgs.push({ type: msg.type(), text: msg.text() });
  });

  // 收集所有网络请求
  const requests: { url: string; status: number; failed: boolean }[] = [];
  page.on("requestfinished", (req) => {
    try {
      const resp = req.response();
      requests.push({ url: req.url(), status: resp ? resp.status() : 0, failed: false });
    } catch {}
  });
  page.on("requestfailed", (req) => {
    requests.push({ url: req.url(), status: 0, failed: true });
  });

  // 收集页面错误
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  console.log("=== 打开 Host 页面 http://localhost:8080 ===\n");
  await page.goto("http://localhost:8080", { waitUntil: "domcontentloaded", timeout: 15000 });

  // 等 Host 加载完
  await page.waitForTimeout(3000);

  console.log("=== Host 页面内容 ===");
  const hostText = await page.textContent("body").catch(() => "");
  console.log("Body text (前200字):", hostText?.substring(0, 200));
  console.log("");

  // 检查是否有 server 连接
  const serverLinks = await page.$$eval("text=TCM", (els) => els.length).catch(() => 0);
  console.log("Server 连接数:", serverLinks);

  // 检查 iframe
  const iframes = await page.$$("iframe");
  console.log("iframe 数量:", iframes.length);
  for (const iframe of iframes) {
    const src = await iframe.getAttribute("src").catch(() => "none");
    const srcdoc = await iframe.getAttribute("srcdoc").catch(() => null);
    console.log("  iframe src:", src?.substring(0, 80));
    console.log("  has srcdoc:", !!srcdoc);
  }

  // 尝试找到并点击 open_acupuncture_app 工具
  console.log("\n=== 尝试调用 open_acupuncture_app ===");
  
  // 查找工具列表中的按钮
  const toolButtons = await page.$$("button, [role='button']").catch(() => []);
  console.log("可点击按钮数:", toolButtons.length);
  
  for (let i = 0; i < toolButtons.length; i++) {
    const text = await toolButtons[i].textContent().catch(() => "");
    if (text && (text.includes("acupuncture") || text.includes("open") || text.includes("App"))) {
      console.log(`  按钮[${i}]: "${text.substring(0, 60)}"`);
    }
  }

  // 尝试点击 call/invoke 按钮
  const callBtn = await page.$("text=Call").catch(() => null)
    ?? await page.$("text=调用").catch(() => null)
    ?? await page.$("text=Run").catch(() => null)
    ?? await page.$("button[type=submit]").catch(() => null);
  
  if (callBtn) {
    console.log("找到 Call 按钮，尝试点击...");
    await callBtn.click().catch(() => {});
    await page.waitForTimeout(5000);
    
    console.log("\n=== 调用后的状态 ===");
    console.log("iframe 数量:", (await page.$$("iframe")).length);
    
    const newIframes = await page.$$("iframe");
    for (const iframe of newIframes) {
      const srcdoc = await iframe.getAttribute("srcdoc").catch(() => null);
      if (srcdoc) {
        console.log("  iframe srcdoc 长度:", srcdoc.length);
        console.log("  iframe srcdoc 前200字:", srcdoc.substring(0, 200));
      }
    }
  } else {
    console.log("未找到 Call 按钮");
    // 尝试列出所有可见文本
    const allText = await page.textContent("body").catch(() => "");
    console.log("页面所有文本:", allText?.substring(0, 500));
  }

  console.log("\n=== Console 日志 ===");
  for (const msg of consoleMsgs) {
    console.log(`  [${msg.type}] ${msg.text.substring(0, 200)}`);
  }

  console.log("\n=== 网络请求 ===");
  for (const req of requests) {
    const status = req.failed ? "FAILED" : req.status;
    console.log(`  ${status} ${req.url.substring(0, 100)}`);
  }

  console.log("\n=== 页面错误 ===");
  for (const err of pageErrors) {
    console.log(`  ❌ ${err.substring(0, 200)}`);
  }

  await browser.close();
}

diagnose().catch((e) => { console.error(e); process.exit(1); });
