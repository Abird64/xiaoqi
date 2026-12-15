"""提醒帧契约测试（12-15 pi 审核第 1 条）。

裂缝教训：后端 publish type:"state"+kind:"drink"，前端 live.js 只分发
type:"reminder"、REMINDER_TEXT 只有 water——两侧各测各的假设，帧到了界面
不认。这里用真 create_app + WebSocket 连接断言**帧形状**，不是测实现：

- 引擎触发后浏览器收到的是冻结协议 §3.3 形状 {"type":"reminder","kind":"water|standup"}；
- quiet_hours 生效时 quiet:true；
- hello 全量快照里没有 reminder 键（帧级字段不进快照）。
"""
import secrets
import time
from pathlib import Path
import tempfile

from fastapi.testclient import TestClient

from xiaoqi.config import Config
from xiaoqi.main import create_app


def _app():
    cfg = Config(token=secrets.token_urlsafe(8),
                 db_path=Path(tempfile.gettempdir()) / "xq-test-contract.db")
    app = create_app(cfg, sim=True)
    eng = app.state.reminders
    eng.poll_sec = 0.2                       # 快轮询，测试别等 5s
    return app, cfg, eng


def _arm_engine(eng):
    """把引擎隐式喝水基准推早 61 分钟：下个轮询周期必触发 water 提醒。

    必须在 WS 连上**之后**调：引擎 poll 0.2s，先触发的话第一帧发出去时
    客户端还没 connect，water_reminded 已置位永远等不到第二帧（首版就挂
    止于此——receive_json 无帧可读）。
    """
    eng._started_ms = time.time() * 1000 - 61 * 60 * 1000


def _next_reminder(ws):
    """读帧直到 type=='reminder'（心跳/pose 帧跳过）。"""
    for _ in range(200):
        msg = ws.receive_json()
        if msg.get("type") == "reminder":
            return msg
    return None


def test_reminder_frame_over_real_ws():
    app, cfg, eng = _app()
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as ws:
            ws.receive_json()                # 先吃 hello
            _arm_engine(eng)                 # 连上之后再武装：无竞态
            frame = _next_reminder(ws)
            assert frame is not None, "提醒引擎触发了但 WS 上没有 reminder 帧"
            assert frame["kind"] == "water"          # 冻结协议 §3.3 枚举（不是 drink）
            assert frame["quiet"] is False           # v0.2 新增字段
            assert isinstance(frame["interval_min"], int)


def test_reminder_quiet_flag_over_ws():
    app, cfg, eng = _app()
    cfg.quiet_hours = {"from": "00:00", "to": "23:59"}   # 全天静默
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as ws:
            ws.receive_json()
            _arm_engine(eng)
            frame = _next_reminder(ws)
            assert frame is not None and frame["quiet"] is True   # BR-06 标记


def test_hello_has_no_reminder_key_after_trigger():
    """12-15 pi 二轮 M2：假阳性修正——旧版在触发前连，只证明「没提醒时
    没有」。真断言：先触发一次提醒 → 再开**新**连接，hello 里没有 reminder
    （帧级瞬时事件不进快照，hub._merge_snapshot 键表已删 reminder）。"""
    app, _, eng = _app()
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as ws:
            ws.receive_json()                # hello
            _arm_engine(eng)
            frame = _next_reminder(ws)
            assert frame is not None         # 确认真的触发过
        # 新连接（同 client，服务端快照此刻已含历史状态）
        with client.websocket_connect("/ws") as ws2:
            hello = ws2.receive_json()
            assert hello["type"] == "hello"
            assert "reminder" not in hello, f"hello 带了 reminder: {hello.get('reminder')}"
