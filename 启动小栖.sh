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
    # 按进程组杀：pid 文件记的是组长（见下面的启动段），
  # 只 kill 组长的话 npm → sh → node vite 三层里的子进程会留下来占着端口。
  if [ -f "$f" ]; then
    pgid=$(cat "$f" 2>/dev/null)
    [ -n "$pgid" ] && kill -TERM -- "-$pgid" 2>/dev/null
    rm -f "$f"
  fi
  done
  # 兜底：清掉残留进程（[x] 写法避免 pkill 匹配到自身）
  pkill -f "[p]ython -m xiaoqi" 2>/dev/null
  pkill -f "[v]ite" 2>/dev/null
  echo "已停止。"
}

if [ "${1:-}" = "stop" ]; then stop_all; exit 0; fi

# —— 卡死/占端口的僵尸实例先清掉（vite 8 有 HMR 冻结的已知上游 bug，
#    卡死后 curl 不通但端口仍 LISTEN，会让上面「已在运行」误判）——
if health=$(curl -sf -m 3 http://127.0.0.1:8000/api/health); then
  BACK_OK=1
  # 桌面入口请求真机时，只切换本脚本启动的模拟后端。
  if [ "${1:-}" = real ] && [[ "$health" =~ \"sim\":[[:space:]]*true ]]; then
    pid=$(cat "$PID_B" 2>/dev/null)
    if [[ "$pid" =~ ^[1-9][0-9]*$ ]] &&
       [ "$(readlink "/proc/$pid/cwd")" = "$ROOT/backend" ] &&
       [ "$(tr '\0' ' ' < "/proc/$pid/cmdline")" = "$PY -m xiaoqi --sim --port 8000 " ]; then
      echo "→ 正在从模拟模式切换到真机模式…"
      kill -TERM "$pid" || exit 1
      for i in {1..50}; do
        kill -0 "$pid" 2>/dev/null || break
        sleep .2
      done
      if kill -0 "$pid" 2>/dev/null; then echo "模拟后端尚未退出，请稍后重试。"; exit 1; fi
      BACK_OK=0
    else
      echo "8000 端口有独立启动的模拟后端，请先关闭它再打开真机模式。"
      exit 1
    fi
  fi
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
  # setsid 会 fork：外层 $! 拿到的是转瞬即逝的中间进程（实测记下的 pid
  # 早已退出，真正的服务还在跑，stop 命令因此杀不掉它）。
  # 让 setsid 内部记自己的 pid 再 exec，pid 文件里才是真正的进程组长。
  setsid bash -c "echo \$\$ > '$PID_B'; exec '$PY' -m xiaoqi $MODE --port 8000" \
    >"$LOG_B" 2>&1 </dev/null &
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
  # 同后端：npm → sh → node vite 三层，pid 要记最外层的组长，
  # 停的时候按进程组杀，否则父进程退了子进程还在。
  (cd "$ROOT/frontend" && setsid bash -c "echo \$\$ > '$PID_F'; exec npm run dev" \
    >"$LOG_F" 2>&1 </dev/null &)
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
echo "停止：网页里点「电脑设置 → 退出」或工具条的「退出」钮；也可以 ./启动小栖.sh stop"
echo "      （关掉浏览器不影响服务；关终端窗口也不会杀进程）"
echo "（若双击桌面图标无反应：右键图标 →「允许启动」后再双击）"
