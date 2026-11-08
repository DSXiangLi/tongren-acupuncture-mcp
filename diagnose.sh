#!/bin/bash
# diagnose.sh — 启动服务并运行诊断
set -e
cd /home/lixiang/Desktop/tcm-acupuncture-app

pkill -9 -f "server/main" 2>/dev/null || true
pkill -9 -f "serve.ts" 2>/dev/null || true
sleep 2

# 启动 MCP Server
echo "[1] Starting MCP Server..."
npx tsx server/main.ts &
SERVER_PID=$!
sleep 3

# 启动 MCP Host
echo "[2] Starting MCP Host..."
cd /tmp/mcp-ext-apps/examples/basic-host
export SERVERS='["http://localhost:3001/mcp"]'
npx tsx serve.ts &
HOST_PID=$!
cd /home/lixiang/Desktop/tcm-acupuncture-app
sleep 2

echo "[3] Checking services..."
curl -s -o /dev/null -w "MCP Server: %{http_code}\n" http://localhost:3001/data/models/atlas.json || echo "MCP: FAIL"
curl -s -o /dev/null -w "Host: %{http_code}\n" http://localhost:8080/ || echo "Host: FAIL"
curl -s -o /dev/null -w "Sandbox: %{http_code}\n" http://localhost:8081/ || echo "Sandbox: FAIL"

echo ""
echo "[4] Running Playwright diagnostic..."
npx tsx tests/test-diagnose.ts 2>&1 || true

echo ""
echo "[5] Cleanup..."
kill $SERVER_PID $HOST_PID 2>/dev/null || true
wait $SERVER_PID $HOST_PID 2>/dev/null || true
echo "Done."
