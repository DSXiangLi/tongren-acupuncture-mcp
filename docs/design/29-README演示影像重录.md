# 29 · README 演示影像失真定位与重录

> 起因：用户反馈「README 里录的视频和写明的交互不太一样，分辨率低到看不清」，
> 并指出「缺少和 agent 的联动：提问 → AI 打开 MCP App → 按用户要求点亮穴位」。
> 本文记录定位过程、真实数据、改动与验收。

## 一、问题清单（5 项，全部有出处）

| # | 现象 | 性质 |
|---|---|---|
| 1 | 分辨率低（800×500 / 600×375），中文小字糊 | 采集链路 |
| 2 | 动作「幻灯片快进」，看不出连续交互 | 帧率 + 时间轴 |
| 3 | README 写「配伍 tab」，界面只有「关系」tab | 文案与实现不符 |
| 4 | README 写「点一下经络线」，3D 经线不可点 | 文案与实现不符 |
| 5 | 完全没有「AI 打开 App 并点亮穴位」的影像 | 缺段 |

## 二、定位（实测数据，不是推断）

### 2.1 分辨率：三处串联降采样 + 低质量编码

```
视口 1440×900 → 采集 960×600 (0.67×) → 合成 800×500 (累计 0.56×) → README width=800
```

- `scripts/record-readme-gifs.ts`：`maxWidth: 960, maxHeight: 600, quality: 72`（采集降采样 + JPEG 72）
- 同一文件 `toGif`：`scale=800:-1`、`palettegen=max_colors=128`、`dither=bayer:bayer_scale=3`
- `README.md`：`width="800"`，2× 屏等于把 800 拉到 1600 设备像素
- 最差的三段（03/05/09）输出 600px = 原视口 0.42×

### 2.2 帧率：根因是 headless 走了 SwiftShader 软件合成

用探针 `.tmp-fps-probe.ts` 在同机测四种启动方式（`rAF` = 页面渲染能力，`castFps` = CDP 推帧能力）：

| 配置 | rAF | 推帧 fps | 中位帧间隔 |
|---|---|---|---|
| 默认 headless | 60.3 | **1.7** | 581 ms |
| headless + `--use-angle=d3d11` 等 | 60.4 | **47.2** | 21 ms |
| headed | 60.1 | 28.0 | 36 ms |
| Chrome headed | 60.2 | 27.5 | 36 ms |

**结论：rAF 一直是 60fps，渲染管线没问题，卡在合成/回读。** 加 4 个参数后同为 headless 却快 28 倍。

再叠加时间轴问题：旧 `toGif` 有 `target = clamp(total, 8, 15)` + `scale = target/total`，
把 23.2s 压成 15s → 「1.5fps 的幻灯片再加速 1.5×」。实测旧片：07-disease 41 帧 / 23.2s（中位 0.63s），
09-quiz 18 帧 / 17.0s（中位 0.80s）。

### 2.3 文案不符（用数据核出来的）

- 标注卡 tab 只有 `详情 / 主治 / 古籍 / 关系`（`src/point-callout.tsx:215`），「配伍」是关系面板里的一节。
- 3D 经线没有点击处理；真实路径是「底栏经络 → 浏览面板选经络」（`src/browse-panel.tsx:441`）。
- 旧 05 段用 `__host.callTool("trace_meridian")` 由宿主下发，画面里没有「用户选经络」。
- 「点原文里的太冲」「点上巨虚」：`data/books/zhenjiu_dajeng/v6.json` 里**根本没有这两个链接**。
  抽屉渲染整卷，可点链接只有 `ST5/ST9/ST12/ST23/ST32`、`BL40`、`LU7` 等 35 个穴——合谷条与足三里条本身都没有别的穴名。
- 「七道题下来」：自测没有固定题数（`src/mcp-app.tsx` 只累加 `asked`）。

### 2.4 缺段：宿主根本演不了 AI 联动

`host/src/index.tsx` 是单 App 渲染器：进页面就 `callTool("open_acupuncture_app")`，只渲染 iframe，
无对话、无工具面板（文件头自述「本 host 没有 AI 对话能力」）。因此 9 段全部从「App 已经开着」开始。

**顺带挖出一个真 bug**：`host/src/implementation.ts` 的 `initializeApp` 没有把 `toolInfo` 写进
hostContext，于是 App 的 `ontoolinput` 拿到的工具名是 `undefined`，`switch` 全不命中 →
`open_acupuncture_app` 的 `initial_points` / `initial_view` **静默失效**。
（`mcp-app.tsx:740` 靠 `hostContext.toolInfo.tool.name` 分辨工具，规范要求宿主播报。）

## 三、改动

### 3.1 新增对话演示宿主（`host/demo.html` + `src/demo.tsx` + `src/demo-script.ts`）

- 两栏：左对话（打字 → AI 气泡流式 → 工具调用 chip，chip 里能看到 `{"initial_points":["LI4"]}`），
  右 App 面板 **在 `open_acupuncture_app` 被调用那一刻才挂载**。
- 一个问句 = 一轮；下一句由录制器真的打字，用户消息不会凭空出现。
- App 未打开时若 AI 先调 `highlight_points`，宿主会先补一次 `open_acupuncture_app`（真 agent 也这么做）。
- 数据分两层，README 已标注：**工具调用走真 MCP、内容来自 `data/tcm.db`；AI 台词按脚本回放**。

### 3.2 修宿主 bug

`initializeApp` 在 `sendToolInput` 之前补 `appBridge.setHostContext({ toolInfo: { tool } })`。
这同时修好了单 App 预览宿主里 `initial_view` / `initial_points` 无效的问题。

### 3.3 录制脚本

| 项 | 旧 | 新 |
|---|---|---|
| 浏览器 | `chromium.launch()` | `+ --use-angle=d3d11 --ignore-gpu-blocklist --enable-gpu-rasterization --enable-zero-copy` |
| 采集 | 960×600 q72 | dsf 2 + maxWidth 2160（1.5× 超采样）+ q90 |
| 输出 | 800 / 600 | 1200 / 960 |
| 调色板 | 128 色 `stats_mode=diff` | 256 色 `stats_mode=full` |
| 时间轴 | 整体缩放到 8–15s | 动作段真实速度；逐字节相同的帧合并；单次静止 ≤0.9s |
| 段数 | 9 | 10（新增 00-agent） |

另外：
- `--only 0` 现在能选中 `00-agent`（前导零归一）。
- 每轮用独立 `runId` 子目录写原始帧（受管环境里 `rmSync` 可能被 safe-delete 拦下）。
- `findAppFrame` 要求同时含「穴位」和「自测」，避免把 demo 页脚那句话当 App。
- 演示段点击要补 iframe 偏移（`clickInApp` / `clickSelInApp`）。
- **每段补终态断言**（原本只有 01 段有）：02 点链接后 `selected` 必须含目标穴、03 收尾必须是展开卡、
  04 `aiSelected` 非空、05 `focusedMeridian=ST` 且 `traceId` 非空、06 整方 ≥2 穴、07 恰好 5 穴、
  08 抽屉开着且点链接后 3D 亮、09 有作答记录。断言先抓出了 2.3 里的造假文案。

## 四、验收（真实数据）

```
00-agent   1200×750  136 帧  13.6s  0.59MB   ← 新段：提问→AI 开 App→点亮→追问
01-main    1200×750   57 帧   5.7s  2.26MB
02-book    1200×750   43 帧   4.3s  0.72MB
03-point    960×600   34 帧   3.4s  0.37MB
04-ask     1200×750   67 帧   6.7s  0.50MB
05-meridian 960×600   56 帧   5.6s  0.36MB
06-combo   1200×750   34 帧   3.4s  0.31MB
07-disease 1200×750   72 帧   7.2s  0.65MB
08-read    1200×750   56 帧   5.6s  0.97MB
09-quiz     960×600   67 帧   6.7s  0.17MB
合计 6.92MB（旧 3.37MB）
```

- 文字有效高度：旧 13px CSS → 7.2px；新 13px CSS → 10.8px（+50%），且源图 2.16× 超采样。
- `npm run test:ui` → **244 passed, 0 failed**。
- `npm run build` 类型检查通过。

## 五、遗留

- 六工具（针/灸/砭石/指压/刮痧/火罐）界面仍无选择器，仍不录。
- 真机宿主（Claude Desktop / WorkBuddy）画面无法自动化，需要人工补录时按本文件 3.1 的同一条协议链路走。
- `01-main` 2.26MB 偏大（3D 旋转高熵）；若要压，可降到 1000px 或 `dither=none`（实测 1200+none = 1.96MB）。
