#!/bin/bash
# start-demo.sh — 本地联调：MCP Server + 预览宿主（仅 dev 分支有）
#
# 使用者不需要这个脚本：把 server 挂进自己的 MCP 宿主即可（见 README）。
# 这里是为开发时快速看界面用的。
#
# 需要 3 个进程：
# 1. MCP Server (port 3001) — 工具 + 静态资源
# 2. MCP Host  (port 8080) — 加载 App iframe 的宿主（tests/preview）
# 3. Sandbox   (port 8081) — App iframe 安全沙箱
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

echo "=== 中医针灸穴位 MCP App 本地联调 ==="
echo ""

# 0. 前端产物不入库（server/dist/ 在 .gitignore 里），缺了界面就是空白
if [ ! -f server/dist/mcp-app.html ]; then
  echo "[0/3] 首次运行，构建前端..."
  npm run build:app
  echo "  ✅ 前端就绪"
else
  echo "[0/3] 前端产物已存在（改了 src/ 请重跑 npm run build:app）"
fi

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

# 2. 启动 MCP Host + Sandbox（仓库自带宿主，不依赖外部路径）
echo "[2/3] 启动 MCP Host (port 8080) + Sandbox (port 8081)..."
( cd "$ROOT/tests/preview" && SERVERS='["http://localhost:3001/mcp"]' npx tsx serve.ts ) &
HOST_PID=$!
echo "  PID: $HOST_PID"

if ! wait_http "http://localhost:8080" 40; then
  echo "  ❌ MCP Host 启动失败（40s 内未监听）"
  kill $SERVER_PID $HOST_PID 2>/dev/null
  exit 1
fi
echo "  ✅ MCP Host 就绪"

echo ""
echo "[3/3] 全部就绪！"
echo ""
echo "  👉 http://localhost:8080"
echo ""
echo "  使用说明："
echo "  1. 页面左侧选择 'TCM Acupuncture MCP App' server"
echo "  2. 在工具列表中找到 'open_acupuncture_app'"
echo "  3. 点击调用 → 3D 人体模型加载"
echo "  4. 加载完成后可点穴、看详情、翻古籍、提问、自测"
echo ""
echo "  按 Ctrl+C 停止所有服务"
echo ""

trap "echo ''; echo '正在停止...'; kill $SERVER_PID $HOST_PID 2>/dev/null; exit 0" INT TERM
wait
