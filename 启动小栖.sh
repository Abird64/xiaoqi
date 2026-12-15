#!/usr/bin/env bash
# 小栖 · 一键启动（后端 + 前端 + 浏览器）
# 用法：
#   ./启动小栖.sh          # 模拟模式（--sim，无摄像头，接口/WS 全通，适合演示）
#   ./启动小栖.sh real     # 真机模式（/dev/video0 + 60s 姿态抽检，需 torch + LW 权重）
#   ./启动小栖.sh stop     # 停止全部
set -u
ROOT="$(cd "$(dirname "$0")" && pwd)"
PY="$ROOT/backend/.venv/bin/python"
LOG_B=/tmp/xiaoqi-backend.log
LOG_F=/tmp/xiaoqi-frontend.log
PID_B=/tmp/xiaoqi-backend.pid
PID_F=/tmp/xiaoqi-frontend.pid

stop_all() {
  for f in "$PID_F" "$PID_B"; do
    [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null && rm -f "$f"
  done
  # 兜底：清掉残留进程（[x] 写法避免 pkill 匹配到自身）
  pkill -f "[p]ython -m xiaoqi" 2>/dev/null
  pkill -f "[v]ite" 2>/dev/null
  echo "已停止。"
}

if [ "${1:-}" = "stop" ]; then stop_all; exit 0; fi

# —— 卡死/占端口的僵尸实例先清掉（vite 8 有 HMR 冻结的已知上游 bug，
#    卡死后 curl 不通但端口仍 LISTEN，会让上面「已在运行」误判）——
if curl -sf -m 3 http://127.0.0.1:8000/api/health >/dev/null 2>&1; then
  BACK_OK=1
else
  BACK_OK=0
  # 端口被占但 /api/health 不通 = 半死实例，杀掉
  fuser -k 8000/tcp 2>/dev/null && sleep 1
fi
if curl -sf -m 3 http://127.0.0.1:5173 >/dev/null 2>&1; then
  FRONT_OK=1
else
  FRONT_OK=0
  fuser -k 5173/tcp 2>/dev/null && sleep 1
fi

[ -x "$PY" ] || { echo "❌ 缺后端虚拟环境：先看 AGENTS.md 建 backend/.venv"; exit 1; }

# —— 已在跑就不重复起 ——
[ "$BACK_OK" = 1 ] \
  && echo "后端已在运行（:8000）" \
  || {
  echo "→ 启动后端（FastAPI :8000）…"
  MODE=""; [ "${1:-}" = "real" ] || MODE="--sim"
  cd "$ROOT/backend"
  # setsid：完全脱离终端会话，关掉终端窗口进程也不会被挂断
  setsid nohup "$PY" -m xiaoqi $MODE --port 8000 >"$LOG_B" 2>&1 &
  echo $! > "$PID_B"
  cd "$ROOT"
  for i in $(seq 1 30); do
    curl -sf http://127.0.0.1:8000/api/health >/dev/null 2>&1 && break
    [ "$i" = 30 ] && { echo "❌ 后端 30s 未就绪，日志：$LOG_B"; exit 1; }
    sleep 1
  done
  echo "  后端就绪 ✓  日志：$LOG_B"
}

[ "$FRONT_OK" = 1 ] \
  && echo "前端已在运行（:5173）" \
  || {
  echo "→ 启动前端（Vite :5173）…"
  (cd "$ROOT/frontend" && setsid nohup npm run dev >"$LOG_F" 2>&1 & echo $! > "$PID_F")
  for i in $(seq 1 30); do
    curl -sf http://127.0.0.1:5173 >/dev/null 2>&1 && break
    [ "$i" = 30 ] && { echo "❌ 前端 30s 未就绪，日志：$LOG_F"; exit 1; }
    sleep 1
  done
  echo "  前端就绪 ✓  日志：$LOG_F"
}

echo "→ 打开浏览器…"
# gio launch 的 ptyxis scope 环境里 Chrome zygote 会 Broken pipe 崩（实测），
# 崩了用户什么都看不到。改 setsid 分离 + 三个入口依次尝试 + 失败可见提示。
open_browser() {
  setsid gio open "$1" >/dev/null 2>&1 && return 0
  setsid xdg-open "$1" >/dev/null 2>&1 && return 0
  setsid google-chrome --no-sandbox-disclaimer "$1" >/dev/null 2>&1 && return 0
  setsid firefox "$1" >/dev/null 2>&1 && return 0
  return 1
}
if open_browser http://localhost:5173; then
  echo "完成：房间在 http://localhost:5173 ，后端接口在 http://127.0.0.1:8000"
else
  echo "⚠ 浏览器自动打开失败——手动复制这个地址到浏览器："
  echo "    http://localhost:5173"
fi
echo "停止：./启动小栖.sh stop（关掉浏览器不影响服务；关终端窗口也不会杀进程）"
echo "（若双击桌面图标无反应：右键图标 →「允许启动」后再双击）"
