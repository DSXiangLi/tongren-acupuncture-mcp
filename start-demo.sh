#!/bin/bash
# start-demo.sh — 本机预览（仅当你的客户端不支持 MCP App 时用）
#
# 正常用法：把 server 挂进支持 MCP App 的客户端（Claude Desktop / WorkBuddy 等），
#           AI 调用 open_acupuncture_app 后，3D 界面直接出现在对话里。
# 这个脚本：本机起「预览宿主 + MCP 服务端」，用浏览器打开同一份界面。
#           界面与协议完全一致，只是宿主从 AI 客户端换成了浏览器。
#
# 三个进程：
#   3001 MCP Server — 工具 + 静态资源
#   8080 Host       — 加载 App iframe 的宿主（host/）
#   8081 Sandbox    — App iframe 安全沙箱
#
# 启动后浏览器打开 http://localhost:8080

set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

# 等端口起来：tsx 冷启动可能 5-10s，固定 sleep 会误判成失败
wait_http() {  # $1=url  $2=最多等几秒
  local i=0
  while [ $i -lt "$2" ]; do
    code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 "$1" 2>/dev/null || echo 000)
    [ "$code" != "000" ] && return 0
    sleep 1
    i=$((i + 1))
  done
  return 1
}

echo "=== 中医针灸穴位 MCP App · 本机预览 ==="
echo ""

# 0. 两份产物都不入库（server/dist/ 与 host/dist/ 在 .gitignore 里），缺了就是空白页。
#    构建用根目录的 vite，不需要在 host/ 里再 npm install 一次。
echo "[0/3] 检查构建产物..."
if [ ! -f server/dist/mcp-app.html ]; then
  echo "  构建 App bundle..."
  npm run build:app
else
  echo "  App bundle 已存在（改了 src/ 请重跑 npm run build:app）"
fi
if [ ! -f host/dist/index.html ] || [ ! -f host/dist/sandbox.html ]; then
  echo "  构建预览宿主..."
  ( cd "$ROOT/host" \
    && INPUT=index.html "$ROOT/node_modules/.bin/vite" build \
    && INPUT=sandbox.html "$ROOT/node_modules/.bin/vite" build )
else
  echo "  预览宿主已构建"
fi
echo "  ✅ 产物就绪"

# 1. 启动 MCP Server
echo "[1/3] 启动 MCP Server (port 3001)..."
npx tsx "$ROOT/server/main.ts" &
SERVER_PID=$!
echo "  PID: $SERVER_PID"

if ! wait_http "http://localhost:3001/mcp" 40; then
  echo "  ❌ MCP Server 启动失败（40s 内未监听）"
  kill $SERVER_PID 2>/dev/null
  exit 1
fi
echo "  ✅ MCP Server 就绪"

# 2. 启动预览宿主 + 沙箱
echo "[2/3] 启动预览宿主 (8080) + 沙箱 (8081)..."
( cd "$ROOT/host" && SERVERS='["http://localhost:3001/mcp"]' npx tsx serve.ts ) &
HOST_PID=$!
echo "  PID: $HOST_PID"

if ! wait_http "http://localhost:8080" 40; then
  echo "  ❌ 预览宿主启动失败（40s 内未监听）"
  kill $SERVER_PID $HOST_PID 2>/dev/null
  exit 1
fi
echo "  ✅ 预览宿主就绪"

echo ""
echo "[3/3] 全部就绪：http://localhost:8080"
echo ""
echo "  页面左侧选 'TCM Acupuncture MCP App'，调用 open_acupuncture_app → 3D 人体加载"
echo "  之后可点穴、看详情、翻古籍、提问、自测"
echo ""
echo "  按 Ctrl+C 停止所有服务"
echo ""

trap "echo ''; echo '正在停止...'; kill $SERVER_PID $HOST_PID 2>/dev/null; exit 0" INT TERM
wait
