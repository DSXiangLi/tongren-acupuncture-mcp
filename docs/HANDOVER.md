# Handover 文档：中医针灸穴位 MCP App 开发流程

> 日期：2026-11-06
> 目标：重启对话后，按此文档逐步实施项目。每个 Phase 都有明确的产出和验证标准。

## 一、项目当前状态

### 已完成

- ✅ 调研两个开源项目（tcm-3d + meridian-atlas），已 clone 到 `docs/source/`
- ✅ 深度调研报告 3 份（`docs/research/`）
- ✅ 知识库方案调研（Karpathy LLM Wiki / OpenKB / GraphRAG）
- ✅ 设计文档拆分为 9 份模块文档（`docs/design/00-08`）
- ✅ AGENTS.md 项目结构定义
- ✅ MCP Apps SDK clone 到 `/tmp/mcp-ext-apps`（重启后需重新 clone）

### 未开始

- ❌ 项目代码（server/ src/ wiki/ data/ scripts/）
- ❌ 数据迁移
- ❌ Wiki 构建
- ❌ 任何功能实现

### 关键路径

```
docs/design/00-总览.md     ← 先读，了解全局
docs/design/07-固定数据.md  ← 第一个实施的模块
docs/design/06-知识库.md    ← 第二个实施的模块
docs/design/08-数据编译.md  ← 第三个实施的模块
docs/design/01-MCP-Server.md← 第四个实施的模块
docs/design/02-3D前端.md    ← 第五个实施的模块
...依此推进
```

## 二、环境准备（重启后首先执行）

### 2.1 确认工作目录

```bash
cd /home/lixiang/Desktop/tcm-acupuncture-app
ls AGENTS.md  # 确认项目存在
ls docs/design/00-总览.md  # 确认设计文档存在
ls docs/source/tcm-3d/  # 确认源项目存在
ls docs/source/meridian-atlas/  # 确认源项目存在
```

### 2.2 重新 clone MCP Apps SDK（/tmp 会被清除）

```bash
git clone --depth 1 https://github.com/modelcontextprotocol/ext-apps.git /tmp/mcp-ext-apps
```

参考模板：
- `/tmp/mcp-ext-apps/examples/basic-server-react/` — React App 模板
- `/tmp/mcp-ext-apps/examples/threejs-server/` — Three.js 3D App 模板
- `/tmp/mcp-ext-apps/docs/patterns.md` — 高级模式文档

### 2.3 初始化 package.json

```bash
cd /home/lixiang/Desktop/tcm-acupuncture-app
npm init -y
npm install @modelcontextprotocol/ext-apps @modelcontextprotocol/server@^2.0.0 @modelcontextprotocol/node@^2.0.0 @modelcontextprotocol/express@^2.0.0 better-sqlite3 zod@^4.2.0 express cors glob marked
npm install -D typescript tsx vite vite-plugin-singlefile concurrently cross-env @types/node @types/express @types/cors @types/better-sqlite3
```

### 2.4 创建 tsconfig.json

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "outDir": "./dist",
    "declaration": true
  },
  "include": ["src", "server", "scripts"]
}
```

### 2.5 创建 vite.config.ts

```typescript
import { defineConfig } from "vite";
import singleFile from "vite-plugin-singlefile";

export default defineConfig({
  plugins: [singleFile()],
  build: {
    outDir: ".",
    emptyOutDir: false,
  },
});
```

## 三、实施流程（6 个 Phase）

### Phase 1：数据层（1-2 周）

**目标**：SQLite 数据库 + wiki 骨架 + 数据迁移完成

**参考文档**：`07-固定数据.md` → `06-知识库.md` → `08-数据编译.md`

#### Step 1.1：SQLite Schema + 迁移脚本

参考：`docs/design/07-固定数据.md`

1. 创建 `data/` 目录
2. 编写 `scripts/migrate-points.ts`：
   - 读 `docs/source/tcm-3d/app/teaching-points.json`（362 穴 3D 坐标）
   - 读 `docs/source/meridian-atlas/lib/national-standard.json`（国标编码+条款+页码）
   - 合并写入 SQLite `points` 表
3. 编写 `scripts/migrate-locations.ts`：
   - 读 `docs/source/meridian-atlas/lib/standard-location-facts.json`（6138 行结构化定位）
   - 写入 `location_facts` + `location_relations` 表
4. 编写 `scripts/migrate-meridians.ts`：
   - 读 `docs/source/meridian-atlas/lib/atlas.ts`（14 经种子数据）
   - 读 `docs/source/meridian-atlas/lib/jingmai.ts`（经脉循行分段）
   - 写入 `meridians` + `meridian_sections` + `section_points` 表
5. 编写 `scripts/migrate-categories.ts`：
   - 从 meridian-atlas roles + 《难经》穴类定义
   - 写入 `point_categories` 表
6. 编写 `scripts/migrate-vessels.ts`：
   - 读 `docs/source/meridian-atlas/lib/vessel-points.ts`（奇经八脉）
   - 读 `docs/source/meridian-atlas/lib/luo-data.ts`（十五络脉）
   - 写入 `vessels` + `vessel_confluent` + `vessel_members` + `luo_vessels` 表
7. 编写 `scripts/migrate-anatomy.ts`：
   - 读 `docs/source/tcm-3d/public/models/atlas.json`（2234 part 定义）
   - 写入 `anatomy_systems` + `anatomy_parts` 表
8. 编写 `scripts/migrate-all.ts` 串联执行
9. 编写 `server/db.ts` 查询层

**验证**：
```bash
npx tsx scripts/migrate-all.ts
sqlite3 data/tcm.db "SELECT COUNT(*) FROM points"  # → 419
sqlite3 data/tcm.db "SELECT COUNT(*) FROM location_relations"  # → ~2000
sqlite3 data/tcm.db "SELECT code,name,pos_x,pos_y,pos_z FROM points WHERE code='LI4'"  # → 合谷坐标
sqlite3 data/tcm.db "SELECT COUNT(*) FROM anatomy_parts"  # → 2234
```

#### Step 1.2：复制 3D 模型文件

```bash
mkdir -p data/models
cp docs/source/tcm-3d/public/models/atlas.json data/models/
cp docs/source/tcm-3d/public/models/body-*.bin data/models/
cp docs/source/tcm-3d/public/models/body-*.bin.gz data/models/
cp docs/source/tcm-3d/app/meridian-surface.json data/models/
```

**验证**：`ls data/models/` 应有 atlas.json + body-0~14.bin + .gz + meridian-surface.json

#### Step 1.3：Wiki 骨架

参考：`docs/design/06-知识库.md`

1. 创建目录结构：
```bash
mkdir -p wiki/{points,meridians,categories,principles,symptoms,anatomy,classics,sources,explorations}
```
2. 写 `wiki/AGENTS.md`（LLM 维护规则，模板见 06 文档）
3. 编写 `scripts/init-wiki-skeleton.ts`：
   - 从 SQLite 读取 419 穴
   - 为每穴生成 `wiki/points/{code}-{name}.md` 骨架页面（只有基本信息，无古籍内容）
   - 为 14 经生成 `wiki/meridians/` 骨架
   - 为 9 穴类生成 `wiki/categories/` 骨架
4. 编写 `scripts/build-index.ts`：扫描 wiki/ 生成 INDEX.md

**验证**：
```bash
npx tsx scripts/init-wiki-skeleton.ts
ls wiki/points/ | wc -l  # → 419
cat wiki/points/LI4-合谷.md  # → 有基本信息
cat wiki/INDEX.md  # → 有 419 穴 brief
```

#### Step 1.4：古籍原文获取

参考：`docs/design/08-数据编译.md`

1. 从 meridian-atlas 已有的结构化古籍数据，转换为 Markdown 原文：
   - `docs/source/meridian-atlas/lib/primary-indication-scan.json` → `wiki/sources/zhenjiu_dajeng/vol6.md`
   - `docs/source/meridian-atlas/lib/classics.ts` 歌诀 → 写入对应经络页面
2. 从 Wikisource 获取《灵枢·经脉第十》原文：
   - 编写 `scripts/fetch-classics.ts` 或手工创建
3. 原文格式：带 `<!-- anchor: LI4 -->` 锚点标记

**验证**：
```bash
cat wiki/sources/zhenjiu_dajeng/vol6.md  # → 有 anchor 标记 + 原文引用块
grep "anchor: LI4" wiki/sources/  # → 找到合谷锚点
```

#### Step 1.5：LLM 编译 Wiki

参考：`docs/design/08-数据编译.md`

1. 编写 `scripts/compile-wiki.ts`：
   - 读古籍原文
   - 用 LLM（thai 模型 / qwen3.8-max）编译为穴位页面（追加古籍记载段落）
   - 识别配穴原理 → 创建 `wiki/principles/` 页面
2. 先编译《针灸大成》卷六（穴位主治），再编译《灵枢·经脉》（循行）
3. 编写 `scripts/lint-wiki.ts`：检查 wikilink 死链、页面完整性

**验证**：
```bash
npx tsx scripts/compile-wiki.ts --classic zhenjiu_dajeng --chapter vol6
cat wiki/points/LI4-合谷.md  # → 有古籍记载段落 + [[principles/...]] 链接
cat wiki/principles/四关穴.md  # → 有定义+原理+关联穴位+出处
npx tsx scripts/lint-wiki.ts  # → 无死链
```

### Phase 2：MCP Server（1 周）

**目标**：Server 启动，18 个工具可调用

**参考文档**：`docs/design/01-MCP-Server.md`

#### Step 2.1：Server 骨架

1. 参考 `/tmp/mcp-ext-apps/examples/basic-server-react/server.ts`
2. 创建 `server/server.ts`：
   - `createServer(db, wiki)` 函数
   - 注册 `open_acupuncture_app` 工具 + App HTML 资源
3. 创建 `server/main.ts`：HTTP + stdio 传输
4. 创建 `server/wiki-reader.ts`：读 wiki 文件 + grep 搜索

#### Step 2.2：注册工具

按 `01-MCP-Server.md` 工具清单逐一实现：
- `query_point` — db.ts + wiki-reader.ts
- `query_by_symptom` — wiki-reader.ts grep
- `query_by_meridian` — db.ts + wiki-reader.ts
- `query_by_category` — db.ts
- `get_classic_text` — wiki-reader.ts
- `open_book` — wiki-reader.ts
- `highlight_points` / `trace_meridian` / `write_analysis_cards`
- app-only: `load_body_model` / `load_meridian_surface`

#### Step 2.3：App HTML 占位

1. 创建 `src/mcp-app.tsx` 最小 React 组件（"Connecting..." 文字）
2. 配置 vite singlefile 打包为 `mcp-app.html`
3. Server 注册 `registerAppResource` 返回该 HTML

**验证**：
```bash
npm run dev  # Server 启动
# 用 MCP Inspector 或 basic-host 测试
cd /tmp/mcp-ext-apps/examples/basic-host
npm install
SERVERS='["http://localhost:3001/mcp"]' npm run start
# 打开 http://localhost:8080，调用 open_acupuncture_app → 看到 "Connecting..."
```

### Phase 3：3D 前端（2 周）

**目标**：浏览器中看到 3D 人体，可点击穴位

**参考文档**：`docs/design/02-3D前端.md`

#### Step 3.1：移植 3D 场景

1. 从 `docs/source/tcm-3d/app/scene.tsx` 移植到 `src/body-viewer-3d.tsx`
   - 转为 React 组件，props 化
   - WebGLRenderer + OrbitControls + 灯光 + 地面
2. 从 `docs/source/tcm-3d/app/anatomy.ts` 移植到 `src/anatomy.ts`
3. 从 `docs/source/tcm-3d/app/model-download.ts` 移植到 `src/model-loader.ts`
   - 改为通过 `app.callServerTool("load_body_model")` 加载分块

**验证**：浏览器看到人体 3D 模型，可旋转缩放

#### Step 3.2：穴位标记 + 经络线

1. 从 `docs/source/tcm-3d/app/teaching-overlay.ts` 移植到 `src/teaching-overlay.tsx`
2. 穴位点标记（670 实例，SphereGeometry + MeshStandardMaterial）
3. 经络线（从 `data/models/meridian-surface.json` 加载预计算路径）
4. Raycasting 点击：穴位/经络/解剖结构

**验证**：点击穴位高亮（金色），点击经络高亮彩色连线

#### Step 3.3：六工具交互

1. 从 `docs/source/tcm-3d/app/instruments.ts` 移植到 `src/instruments.tsx`
2. 从 `docs/source/tcm-3d/app/tool-drag.ts` 移植拖动逻辑
3. 六工具几何 + 皮肤形变 shader

**验证**：拖动针/灸/砭/指/刮/罐到穴位，皮肤形变反馈可见

### Phase 4：浮层 + 联动（2 周）

**目标**：标注卡浮出，三栏联动

**参考文档**：`docs/design/03-浮层UI.md` + `04-联动引擎.md`

#### Step 4.1：标注卡

1. 创建 `src/callout-layer.tsx` + `src/point-callout.tsx`
2. compact 模式（名称+归经+穴类+主治关键词）
3. expanded 模式（完整信息 + Tab 切换）
4. 空间跟随：每帧更新屏幕坐标（3D 穴位投影）
5. 引线 SVG 渲染
6. 可拖拽

**验证**：点穴位浮出卡片，旋转人体卡片跟随

#### Step 4.2：底部工具栏 + 对话浮层

1. 创建 `src/bottom-bar.tsx`（六工具按钮 + 功能按钮）
2. 创建 `src/dialog-float.tsx`（提问浮层）

#### Step 4.3：联动引擎

1. 创建 `src/linkage-engine.ts`
2. 六种联动事件 + isPropagating 防循环
3. UI→AI：updateModelContext
4. AI→UI：ontoolinput 分发

**验证**：点 3D 穴位→卡片浮出；点古籍穴位名→3D 点亮；无循环

#### Step 4.4：响应式适配

桌面三栏浮层 / 平板调整 / 手机底部 sheet

### Phase 5：古籍抽屉（1-2 周）

**目标**：古籍阅读器可用

**参考文档**：`docs/design/05-古籍抽屉.md`

1. 创建 `src/book-drawer.tsx`（右边缘滑入，3D 自适应缩小）
2. 创建 `src/markdown-renderer.ts`（marked + 穴位名链接化 + 高亮 + 锚点）
3. AI 注释侧栏（选中原文 → callServerTool("annotate_text")）

**验证**：点「古籍」→抽屉滑入；点文中穴位名→3D 点亮；选中原文→AI 注释

### Phase 6：AI 驱动 + 完善（持续）

1. `write_analysis_cards` + `compare_points` 工具完善
2. 补充古籍（甲乙经/难经/千金要方）
3. 自测模式
4. 穴位坐标专业审校
5. 性能优化

## 四、重启后的第一步

```bash
cd /home/lixiang/Desktop/tcm-acupuncture-app

# 1. 读设计文档确认状态
cat docs/design/00-总览.md

# 2. 重新 clone MCP SDK
git clone --depth 1 https://github.com/modelcontextprotocol/ext-apps.git /tmp/mcp-ext-apps

# 3. 初始化项目依赖
npm init -y
npm install @modelcontextprotocol/ext-apps @modelcontextprotocol/server@^2.0.0 @modelcontextprotocol/node@^2.0.0 @modelcontextprotocol/express@^2.0.0 better-sqlite3 zod@^4.2.0 express cors glob marked
npm install -D typescript tsx vite vite-plugin-singlefile concurrently cross-env @types/node @types/express @types/cors @types/better-sqlite3

# 4. 创建 tsconfig.json + vite.config.ts

# 5. 开始 Phase 1 Step 1.1：SQLite Schema + migrate-points.ts
#    参考 docs/design/07-固定数据.md
```

## 五、注意事项

1. **meridian-atlas 是 AGPL-3.0**：不复制其代码，只从其数据文件读取事实数据写入自己的 SQLite/wiki
2. **tcm-3d 是 MIT**：可以直接移植其代码到 src/，保留版权声明
3. **BodyParts3D 是 CC BY 4.0**：使用时需署名"The Database Center for Life Science"
4. **古籍原文不可变**：wiki/sources/ 写入后不修改
5. **MCP Apps SDK 版本**：用 `@modelcontextprotocol/ext-apps` 2.x，不要用旧的 v1
6. **gh CLI 未安装**：GitHub API 用 curl 访问
7. **每个 Step 完成后验证**：不要跳过验证步骤，确保每步可独立运行
