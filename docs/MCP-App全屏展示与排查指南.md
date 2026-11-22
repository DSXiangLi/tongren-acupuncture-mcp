# MCP App 全屏展示与排查指南

> 一份经验文档：讲清 MCP App 里「全屏」到底由谁决定、怎么写才能真的全屏、以及点了没反应时怎么一层层查下去。
> 结论全部来自本项目的真实踩坑（WorkBuddy 桌面版 + `@modelcontextprotocol/ext-apps` 2.x）。

## TL;DR

1. **`app.requestDisplayMode()` 只是「请求」，不是「命令」**。宿主可以拒绝、可以忽略、甚至可以「回声式」假装成功。
2. **WorkBuddy 桌面版对 `ui/request-display-mode` 是回声实现**：只把当前 `hostContext.displayMode` 原样返回（恒为 `inline`），不会切换布局。所以纯靠协议永远全屏不了。
3. **能真正全屏的是浏览器 Fullscreen API**：`document.documentElement.requestFullscreen()`。宿主的 sandbox iframe 默认放行了 `fullscreen` 权限，这条路是可用的。
4. 正确姿势是**四级降级**：协议 → DOM Fullscreen → App 内沉浸模式 → 提示用户用宿主 UI。
5. 排查时先回答三个问题：**新代码加载了吗？宿主是实现还是桩？iframe 有 fullscreen 权限吗？**

---

## 一、协议层：显示模式是什么

MCP Apps（`@modelcontextprotocol/ext-apps`）用一组字段和消息描述「widget 应该以多大尺寸显示」：

| 字段 / 消息 | 方向 | 含义 |
|---|---|---|
| `hostContext.displayMode` | Host → App | 当前模式：`inline` / `fullscreen` / `pip` |
| `hostContext.availableDisplayModes` | Host → App | 宿主声称支持的模式（文档上多数宿主恒为三者全给） |
| `app.requestDisplayMode({mode})` | App → Host | **请求**切换，返回 `{ mode }` = 宿主**实际**设置成的模式 |
| `ui/notifications/host-context-changed` | Host → App | 模式/主题变化时推送，App 用 `app.onhostcontextchanged` 接 |

关键语义：**返回值可能 ≠ 请求值**。规范原文是 "may differ from requested if not supported"。所以判断成功必须看返回值，而不是「没抛错就算成功」。

```tsx
// 最小正确写法
const res = await app.requestDisplayMode({ mode: "fullscreen" });
if (res.mode === "fullscreen") { /* 真的全屏了 */ }
else { /* 宿主没照做，走兜底 */ }
```

---

## 二、三种宿主实现档次（决定你能不能靠协议全屏）

| 档次 | 行为 | 现象 | 典型宿主 |
|---|---|---|---|
| **A. 真实现** | 收到请求后真的改容器布局，返回新模式 | 面板变大，`displayMode` 变 `fullscreen` | 文档齐全的对话客户端（如 Claude Desktop 系） |
| **B. 回声桩** | 不报错，把当前模式原样返回 | **点了完全没反应**，甚至连错误都没有 | WorkBuddy 桌面版（本项目实测） |
| **C. 不支持** | 方法未实现 → 请求 reject / 超时 | catch 到错误，或 Promise 永不 settle | 老版本宿主、自研壳 |

### B 档的实证（本项目）

反编译 `C:\Users\lixiang\AppData\Local\Programs\WorkBuddy\resources\app.asar` 可以读到：

```js
// 沙箱代理里的请求分发
case 'ui/request-display-mode':
  e = { mode: this.options.hostContext.displayMode ?? 'inline' };
  break;

// 另一处兜底服务
requestDisplayMode: async () => ({ mode: 'inline' })

// hostContext 里 displayMode 是硬编码的
({ theme, platform: 'desktop', displayMode: 'inline', availableDisplayModes: Lg, ... })
```

也就是说：

- 无论 App 请求 `fullscreen` 还是 `inline`，宿主都返回**它自己的** `displayMode`（`inline`）。
- 真正的全屏切换只走宿主自己的 UI：`notifyDisplayModeChanged` 只暴露给宿主自身的 React 树，widget 拿不到。
- 唯一例外：App 被打开在「面板 surface」时，宿主初始 `displayMode` 会被映射成 `fullscreen`（`t === 'panel' ? 'fullscreen' : 'inline'`）。

**教训**：文档里的「✅ 支持 `ui/request-display-mode`」只能证明「协议方法存在」，不能证明「请求会被执行」。

---

## 三、能真正生效的方案：四级降级

宿主的 iframe 权限白名单放行了 `fullscreen`（下一节会验证），所以**App 自己就能进全屏**，不必求宿主。

```
点「全屏」
  ├─① 协议请求 requestDisplayMode('fullscreen')  → 返回 fullscreen？→ 结束（宿主 A 档）
  ├─② document.documentElement.requestFullscreen() 成功？→ 结束（绝大多数宿主，含 WorkBuddy）
  ├─③ 仍失败 → 切「沉浸模式」：收起底部工具栏/侧边控件，最大视野，toast 说明原因
  └─④ 连沉浸都不需要 → toast 提示「用宿主面板右上角展开按钮」
```

对应实现（`src/mcp-app.tsx`，可直接抄）：

```tsx
const [isDomFullscreen, setIsDomFullscreen] = useState(false);
const [immersive, setImmersive] = useState(false);

// Esc 退出、宿主收回全屏都要能同步状态
useEffect(() => {
  const sync = () => setIsDomFullscreen(!!document.fullscreenElement);
  document.addEventListener("fullscreenchange", sync);
  return () => document.removeEventListener("fullscreenchange", sync);
}, []);

const toggleDisplayMode = async () => {
  const isFull = isDomFullscreen || displayMode === "fullscreen";

  // ---- 退出 ----
  if (isFull) {
    let exited = false;
    if (document.fullscreenElement) {
      try { await document.exitFullscreen(); exited = true; } catch {}
    }
    if (displayMode === "fullscreen" && app) {
      try {
        const res = await app.requestDisplayMode({ mode: "inline" }, { timeout: 1500 });
        setDisplayMode(res.mode);
        if (res.mode === "inline") exited = true;
      } catch {}
    }
    showToast(exited ? "已退出全屏" : "退出全屏失败，请按 Esc 重试");
    return;
  }
  if (immersive) { setImmersive(false); showToast("已退出沉浸模式"); return; }

  // ---- 进入：① 宿主协议 ----
  let hostMode: string | undefined;
  const available = app?.getHostContext()?.availableDisplayModes ?? [];
  if (app && (available.length === 0 || available.includes("fullscreen"))) {
    try {
      const res = await app.requestDisplayMode({ mode: "fullscreen" }, { timeout: 1500 });
      hostMode = res?.mode;
      if (res?.mode === "fullscreen") { setDisplayMode("fullscreen"); showToast("已进入全屏"); return; }
      // 回声 = 不支持，继续
    } catch { hostMode = "err"; }
  }

  // ---- 进入：② 浏览器原生全屏 ----
  let fsError = "";
  if (document.fullscreenEnabled) {
    try {
      await (document.documentElement as any).requestFullscreen({ navigationUI: "hide" });
      if (document.fullscreenElement) { showToast("已进入全屏（按 Esc 退出）"); return; }
      fsError = "noElement";
    } catch (e: any) { fsError = e?.name ?? "Error"; }
  } else {
    fsError = "disabled";
  }

  // ---- 进入：③ 沉浸模式兜底 ----
  setImmersive(true);
  showToast(`窗口全屏不可用（fs=${document.fullscreenEnabled ? 1 : 0} host=${hostMode ?? "-"} ${fsError}），已切换沉浸模式`);
};
```

几个必须注意的点：

- **一定要加 `timeout`**。C 档宿主可能永不回包，`await` 会挂死，用户看到的就是「点了没反应」。
- **一定要查返回值**，不能靠 try/catch 判断成功（回声桩不会抛错）。
- **一定要监听 `fullscreenchange`**。用户按 Esc、宿主收回全屏都不会走你的按钮逻辑，按钮文案会脱节。
- **全屏元素选 `document.documentElement`**（或 `document.body`），别选 canvas 容器——否则布局约束还在，看着不全屏。
- 根容器用 `100vw / 100vh`，进全屏后自动铺满；`resize` 监听照常触发，3D 相机会自己适配。

---

## 四、权限链条：为什么很多人在 iframe 里 requestFullscreen 会失败

`requestFullscreen()` 在宿主里能否成功，取决于**整条链**：

```
宿主窗口 (Electron)
  └─ iframe #1  ── sandbox proxy（跨源）
       必须 allow="... fullscreen"          ← 少了这层，内层永远拿不到权限
       权限不会自动继承给子 iframe，必须显式再下发
       └─ iframe #2 ── App 本体
             allow="clipboard-write; fullscreen"   ← 内层也要
             点击必须来自用户手势（click 里同步/微任务链内发起）
```

各要素逐个确认：

| 检查点 | 怎么查 | 失败表现 |
|---|---|---|
| iframe `allow` 含 `fullscreen` | DevTools 选中 iframe 看 `allow` 属性 | `NotAllowedError: Disabled by permissions policy` |
| `sandbox` 属性 | `allow-scripts allow-same-origin allow-forms`（不需要额外加什么） | 直接拒绝 |
| `document.fullscreenEnabled` | App 内打印 | `false` = 策略已禁用，别再试 |
| 用户手势 | `requestFullscreen` 必须在 click 处理器调用链里 | `NotAllowedError: API can only be initiated by a user gesture` |
| 多层嵌套 | 每层都要 `allow`，不能靠继承 | 顶层能全屏，嵌一层就失败 |

本项目实测的宿主侧代码（说明权限是**故意放行**的）：

```js
// app.asar —— sandbox proxy 给内层 iframe 下发权限
function permissionAllow(permissions) {
  // 默认下放 clipboard-write / fullscreen；fullscreen 专供 App 内
  // 放映、全屏播放调 Element.requestFullscreen()
  var values = ['clipboard-write', 'fullscreen'];
  ...
}

// 外层（agent-ui）同样放行
function buildSandboxAllowAttribute(e) {
  let t = new Set(AZ(e).split(/;\s*/)...);
  t.add('clipboard-write'); t.add('fullscreen');
  return [...t].join('; ');
}
```

---

## 五、排查手册（按顺序走，四步定位）

### Step 1：新代码真的加载了吗？（80% 的「没变化」在这里）

前端产物是 `server/dist/mcp-app.html`（vite-plugin-singlefile 单文件）。服务端 `registerAppResource` 是**每次 `resources/read` 现读磁盘**，所以：

- 改完前端 → `npm run build:app` → **关掉旧面板重新打开**即可，不用重启 MCP 进程。
- 但**已打开的 widget 不会热更**，它跑的还是加载时的 JS。

**怎么验证**：在界面角落放一个构建标记（本项目 `src/mcp-app.tsx` 里的 `BUILD_TAG`）：

```tsx
const BUILD_TAG = "2026-11-20T16:30";   // 每次改完顺手改时间
<div style={{ position:"absolute", right:8, bottom:4, fontSize:10, opacity:.75 }}>
  build {BUILD_TAG} · fs{document.fullscreenEnabled ? 1 : 0} · {displayMode}
</div>
```

看到标记 = 新代码在这；看不到 = 宿主还在用旧 HTML，先解决缓存/重开问题，别急着查全屏逻辑。

### Step 2：宿主是「真实现」还是「回声桩」？

怀疑宿主行为时，**直接看宿主代码**，别猜。桌面客户端（Electron）都在 `app.asar`：

```bash
cd "<安装目录>/resources"
# 统计协议方法出现次数（二进制里直接 grep 即可，含明文 JS）
python -c "d=open('app.asar','rb').read(); print(d.count(b'ui/request-display-mode'), d.count(b'requestDisplayMode'))"

# 打印某方法附近的实现代码
python -c "
d=open('app.asar','rb').read()
i=d.find(b'requestDisplayMode')
print(d[i-600:i+800].decode('utf-8','replace'))
"
```

判读方法：

- 出现 `async () => ({ mode: 'inline' })`、`{ mode: hostContext.displayMode }` 之类 → **回声桩**，协议全屏没戏。
- 出现 `sendHostContextChange({displayMode})` + 真实布局 setState → 真实现。
- 一次都搜不到 → 未实现，会 reject/超时。

### Step 3：iframe 有 fullscreen 权限吗？

做一个与宿主**同构**的最小复现页（双层嵌套 + sandbox + allow），用 Playwright 点一下就知道权限链通不通：

```html
<!-- host.html：外层 -->
<iframe sandbox="allow-scripts allow-same-origin allow-forms"
        allow="clipboard-write; fullscreen" src=":8124/proxy.html"></iframe>

<!-- proxy.html：中间层（模拟 sandbox proxy） -->
<iframe sandbox="allow-scripts allow-same-origin allow-forms"
        allow="clipboard-write; fullscreen" src=":8125/guest.html"></iframe>

<!-- guest.html：App 本体 -->
<button id="b">fs</button>
<script>
document.getElementById('b').onclick = async () => {
  try { await document.documentElement.requestFullscreen(); window.__r = 'ok:' + !!document.fullscreenElement; }
  catch (e) { window.__r = 'err:' + e.name + ':' + e.message; }
};
</script>
```

```js
// run.mjs —— 注意：本机没装 playwright 的 chromium 时用 channel 复用 Edge/Chrome
import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'msedge', headless: true });
const p = await b.newPage();
await p.goto('http://127.0.0.1:8124/host.html');
const guest = p.frames().find(f => f.url().includes('guest.html'));
await guest.click('#b');
console.log(await guest.evaluate(() => ({
  enabled: document.fullscreenEnabled, fs: !!document.fullscreenElement, r: window.__r,
})));
await b.close();
```

预期输出：`{"enabled":true,"fs":true,"r":"ok:true"}`。若这里就失败 → 问题在权限，不在业务代码。

> 本项目实测：双层嵌套 + 上述 allow 组合下，`fullscreenEnabled=true`、`fullscreenElement` 正常置上，说明宿主链路是通的。

### Step 4：看错误名对症下药

| 现象 / 错误 | 含义 | 处理 |
|---|---|---|
| 点击**完全无反应**，也无 toast | ① 旧代码在跑；② `await` 挂死 | 先加 build 标记，再加 `timeout` |
| toast 显示「已退出全屏」但没变化 | 回声桩把 `fullscreen` 回成 `inline` | 改看返回值判断，走 DOM 全屏 |
| `NotAllowedError: permissions policy` | iframe `allow` 缺 `fullscreen` | 逐层补 `allow` |
| `NotAllowedError: user gesture` | 请求不在点击调用链里（如 `setTimeout` 后调用） | 直接放在 onClick 里发起 |
| `fullscreenEnabled === false` | 策略层禁用 | 无解，走沉浸模式兜底 |
| 全屏了但内容没铺满 | 全屏的元素不是根节点 / 容器有固定宽高 | 全屏 `documentElement`，容器用 `100vw/100vh` |
| 全屏后点不了按钮 | `z-index` 或 `pointerEvents` 问题 | 检查浮层是否覆盖 |

### 附：宿主缓存排查

宿主一般不缓存 HTML（本项目在 asar 里未发现 html 缓存逻辑），但 **widget 实例本身是常驻的**。改完代码后：

1. `npm run build:app`
2. 关闭旧面板（不是最小化）
3. 重新调用打开工具

仍不行时，换一个 resource URI（`ui://xxx/mcp-app.html?v=2`）做 cache-busting 是最保险的手段。

---

## 六、上手检查清单（接入新宿主时照着打勾）

- [ ] `app.getHostContext()?.displayMode` 初值合理，且已注册 `onhostcontextchanged` 同步
- [ ] 调 `requestDisplayMode` 带 `timeout`（建议 1.5s）
- [ ] 用返回值判断成功，不靠异常
- [ ] 有 DOM Fullscreen 兜底，并监听 `fullscreenchange`
- [ ] 有 UI 层兜底（沉浸模式 / 提示宿主按钮），确保点击**一定**有可见反馈
- [ ] 界面角落有 build 标记，能在 3 秒内判断「代码是否最新」
- [ ] 根容器 `100vw/100vh`，全屏后不改布局也能铺满
- [ ] 失败时 toast 里带上诊断信息（`fs`、`host`、错误名），别只说「失败」

---

## 七、本项目相关文件

| 文件 | 作用 |
|---|---|
| `src/mcp-app.tsx` | `toggleDisplayMode` 四级降级、`isDomFullscreen`/`immersive` 状态、`BUILD_TAG` 标记 |
| `server/server.ts` | `registerAppResource` 每次现读 `server/dist/mcp-app.html`（无需重启 MCP） |
| `vite.config.ts` | `viteSingleFile` 打包成单 HTML，输出 `server/dist/` |
| `tests/preview/` | 本地预览宿主（`newAppBridge` 里有 `onrequestdisplaymode` 的参考实现） |

> 备注：`BUILD_TAG` 是排查用的临时标记，功能稳定后可以删掉那行 JSX 和常量。
