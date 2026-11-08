#!/bin/bash
# start-demo.sh — 一键启动中医针灸 MCP App 体验环境
#
# 需要 3 个进程：
# 1. MCP Server (port 3001) — 提供工具 + 静态文件
# 2. MCP Host (port 8080) — 加载 App iframe 的宿主
# 3. Sandbox (port 8081) — App iframe 安全沙箱
#
# 启动后浏览器打开 http://localhost:8080

set -e
cd "$(dirname "$0")"

echo "=== 中医针灸穴位 MCP App 体验环境 ==="
echo ""

# 1. 启动 MCP Server
echo "[1/3] 启动 MCP Server (port 3001)..."
npx tsx server/main.ts &
SERVER_PID=$!
echo "  PID: $SERVER_PID"

# 等待 server 就绪
sleep 3
if ! curl -s http://localhost:3001/mcp > /dev/null 2>&1; then
  echo "  ❌ MCP Server 启动失败"
  kill $SERVER_PID 2>/dev/null
  exit 1
fi
echo "  ✅ MCP Server 就绪"

# 2. 启动 MCP Host (basic-host from ext-apps)
echo "[2/3] 启动 MCP Host (port 8080) + Sandbox (port 8081)..."
cd /tmp/mcp-ext-apps/examples/basic-host
SERVERS='["http://localhost:3001/mcp"]' npx tsx serve.ts &
HOST_PID=$!
echo "  PID: $HOST_PID"
cd - > /dev/null

sleep 2
if ! curl -s http://localhost:8080 > /dev/null 2>&1; then
  echo "  ❌ MCP Host 启动失败"
  kill $SERVER_PID $HOST_PID 2>/dev/null
  exit 1
fi
echo "  ✅ MCP Host 就绪"

# 3. 完成
echo ""
echo "[3/3] 全部就绪！"
echo ""
echo "=== 体验地址 ==="
echo ""
echo "  👉 http://localhost:8080"
echo ""
echo "  使用说明："
echo "  1. 页面左侧选择 'TCM Acupuncture MCP App' server"
echo "  2. 在工具列表中找到 'open_acupuncture_app'"
echo "  3. 点击调用 → 3D 人体模型加载"
echo "  4. 加载完成后可："
echo "     • 点击穴位标记 → 标注卡浮出"
echo "     • 点「详情」→ 展开穴位信息"
echo "     • 点「古籍」→ 古籍抽屉滑入"
echo "     • 点「提问」→ 对话浮层"
echo "     • 调用 query_point(LI4) → 高亮合谷穴"
echo "     • 调用 highlight_points → 批量点亮"
echo "     • 调用 trace_meridian(LU) → 经络循行"
echo "     • 调用 start_quiz → 自测模式"
echo ""
echo "  按 Ctrl+C 停止所有服务"
echo ""

# 等待退出
trap "echo ''; echo '正在停止...'; kill $SERVER_PID $HOST_PID 2>/dev/null; exit 0" INT TERM
wait
