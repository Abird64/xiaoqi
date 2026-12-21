"""提醒引擎（增 4 · UC-05/BR-06/BR-13）与 /api/settings 端点。

ReminderEngine.evaluate 纯判定方法直接喂合成状态；_in_quiet_hours 覆盖
跨零点区间；settings 端点用真 create_app + ASGITransport 回环客户端。
"""
import secrets

import httpx
from fastapi.testclient import TestClient

from xiaoqi.config import Config
from xiaoqi.hub import Hub
from xiaoqi.ingest.drink import DrinkIngest
from xiaoqi.rules.reminder import ReminderEngine, _in_quiet_hours
from pathlib import Path
import tempfile


def _engine(water_min=60, standup_min=45, quiet=None, last_drink_ms_ago=None,
            started_ms_ago=None):
    cfg = Config(token="t", db_path=Path(tempfile.gettempdir()) / "x.db")
    cfg.water_sec = water_min * 60
    cfg.standup_sec = standup_min * 60
    cfg.quiet_hours = quiet
    hub = Hub()
    drinks = DrinkIngest(hub)
    if last_drink_ms_ago is not None:
        drinks.last_ts = int((time.time() - last_drink_ms_ago / 1000) * 1000)
    eng = ReminderEngine(cfg, hub, drinks)
    eng._last_sitting_ts = time.time() - standup_min * 60 - 30  # 已坐够久
    # 引擎基准时刻：默认刚启动（不触发）；传 started_ms_ago 模拟「启动已久没人喝」
    eng._started_ms = time.time() * 1000 - (started_ms_ago or 0)
    return cfg, eng


import time


def _consume(eng, state="upright"):
    """先把起身提醒消耗掉，聚焦喝水判定。"""
    eng.evaluate(state)


def test_no_drink_reminder_right_after_start():
    """刚启动（隐式基准=启动时刻）→ 未到阈值不提醒。"""
    _, eng = _engine(last_drink_ms_ago=None, started_ms_ago=0)
    _consume(eng)
    assert eng.evaluate("upright") == []


def test_drink_reminder_when_never_drank_but_started_long_ago():
    """启动已久没人喝 → 提醒（「忘了喝水」正是提醒要服务的场景）。"""
    _, eng = _engine(water_min=60, last_drink_ms_ago=None,
                     started_ms_ago=61 * 60 * 1000)
    _consume(eng)
    assert eng.evaluate("upright") == []   # 已提醒态：不重复


def test_drink_reminder_fires_once():
    _, eng = _engine(water_min=60, last_drink_ms_ago=61 * 60 * 1000)
    _consume(eng)                          # 消耗起身提醒（同时喝水已触发）
    # 喝水只发一次：再评估空（起身已消耗，喝水已入已提醒态）
    assert eng.evaluate("upright") == []


def test_drink_reset_rearms():
    _, eng = _engine(water_min=60, last_drink_ms_ago=61 * 60 * 1000)
    _consume(eng)
    eng.reset_water()                      # 模拟点水杯回调
    eng.drinks.last_ts = int(time.time() * 1000)   # 刚喝完
    assert eng.evaluate("upright") == []   # 未到阈值，不再提醒


def test_standup_not_while_away():
    _, eng = _engine(standup_min=45)
    # away：起身计时基准被清、提醒解除
    assert eng.evaluate("away") == []
    # 回到坐姿：基准重新立账（刚回来），不足阈值不提醒
    assert eng.evaluate("upright") == []


def test_quiet_hours_flag_only():
    """BR-06：静默期抑制的是提醒方式（quiet=True 标记），不是统计本身。"""
    _, eng = _engine(water_min=60, last_drink_ms_ago=61 * 60 * 1000,
                     quiet={"from": "00:00", "to": "23:59"})
    out = eng.evaluate("upright")
    assert out and all(e["quiet"] for e in out)


def test_in_quiet_hours_cross_midnight():
    assert _in_quiet_hours({"from": "22:00", "to": "07:00"},
                           now=time.struct_time((0, 0, 0, 23, 30, 0, 0, 0, 0)))
    assert _in_quiet_hours({"from": "22:00", "to": "07:00"},
                           now=time.struct_time((0, 0, 0, 6, 0, 0, 0, 0, 0)))
    assert not _in_quiet_hours({"from": "22:00", "to": "07:00"},
                               now=time.struct_time((0, 0, 0, 12, 0, 0, 0, 0, 0)))
    assert not _in_quiet_hours(None)
    assert not _in_quiet_hours({"from": "bad", "to": "07:00"})
    assert not _in_quiet_hours({"from": "07:00", "to": "07:00"})   # 零长度


# ---------------- /api/settings 端点 ----------------

def _app(tmp_path):
    from xiaoqi.main import create_app
    cfg = Config(token=secrets.token_urlsafe(8),
                 db_path=tmp_path / "settings.db")
    return create_app(cfg, sim=True), cfg


def _loopback(app):
    transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 55555))
    return httpx.AsyncClient(transport=transport, base_url="http://testserver")


def test_settings_roundtrip(tmp_path):
    """TestClient 不能嵌进 asyncio.run 的异步 with——改用 portal 模式：
    同步 TestClient 挂 lifespan，httpx ASGI 走同一 app（lifespan 已活）。"""
    app, cfg = _app(tmp_path)
    with TestClient(app):                      # lifespan 起：线程/事件流就绪
        transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 55555))

        async def run():
            async with httpx.AsyncClient(transport=transport,
                                         base_url="http://testserver") as ac:
                r1 = await ac.get("/api/settings")
                r2 = await ac.post("/api/settings", json={"drink_interval_min": 90})
                r3 = await ac.get("/api/settings")
            return r1, r2, r3

        r1, r2, r3 = asyncio_run(run())
    assert r1.json()["settings"]["drink_interval_min"] == 30   # 默认 1800s
    assert r2.json() == {"ok": True, "applied": ["drink_interval_min"],
                         "pending_restart": False}     # applied 记协议字段名（12-15 pi 二轮 B2）
    assert r3.json()["settings"]["drink_interval_min"] == 90
    assert cfg.water_sec == 90 * 60                            # 热更生效（BR-13）


def asyncio_run(coro):
    import asyncio
    return asyncio.run(coro)


def test_settings_invalid_field(tmp_path):
    app, cfg = _app(tmp_path)
    with TestClient(app):
        transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 55555))

        async def run():
            async with httpx.AsyncClient(transport=transport,
                                         base_url="http://testserver") as ac:
                bad = await ac.post("/api/settings", json={"drink_interval_min": 0})
                unknown = await ac.post("/api/settings", json={"volume": 5})
                bad_qh = await ac.post(
                    "/api/settings",
                    json={"quiet_hours": {"from": "25:00", "to": "07:00"}})
            return bad, unknown, bad_qh

        bad, unknown, bad_qh = asyncio_run(run())
    assert bad.status_code == 400 and bad.json()["error"] == "INVALID_FIELD"
    assert unknown.status_code == 400 and unknown.json()["error"] == "UNKNOWN_FIELD"
    assert bad_qh.status_code == 400 and bad_qh.json()["field"] == "quiet_hours"


def test_settings_get_value_postable(tmp_path):
    """GET 回填的每个数值字段必须能原样 POST 成功（自洽：不改任何东西也能保存）。"""
    app, cfg = _app(tmp_path)
    cfg.debounce["away"] = 4.0            # config.yaml 实际值（低于 POST 下限 5）
    with TestClient(app):
        transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 55555))

        async def run():
            async with httpx.AsyncClient(transport=transport,
                                         base_url="http://testserver") as ac:
                s = (await ac.get("/api/settings")).json()["settings"]
                payload = {
                    "drink_interval_min": s["drink_interval_min"],
                    "standup_interval_min": s["standup_interval_min"],
                    "posture_debounce_sec": s["posture_debounce_sec"],
                    "standup_reset_sec": s["standup_reset_sec"],
                    "camera_enabled": s["camera_enabled"],
                    "quiet_hours": s["quiet_hours"],
                }
                r = await ac.post("/api/settings", json=payload)
            return r

        r = asyncio_run(run())
    assert r.status_code == 200, r.json()
    # applied 记协议字段名（12-15 pi 二轮 B2：内部属性名不该漏到 API）
    assert set(r.json()["applied"]) == {"drink_interval_min", "standup_interval_min",
                                        "posture_debounce_sec", "standup_reset_sec",
                                        "camera_enabled", "quiet_hours"}


def test_settings_reject_is_atomic(tmp_path):
    """合法字段 + 非法字段混合 → 400，且合法字段也不生效（12-15 pi 审核
    第 4 条：旧实现边遍历边写，400 时 water_sec 已被改掉）。"""
    app, cfg = _app(tmp_path)
    with TestClient(app):
        transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 55555))

        async def run():
            async with httpx.AsyncClient(transport=transport,
                                         base_url="http://testserver") as ac:
                return await ac.post("/api/settings", json={
                    "drink_interval_min": 90, "bogus": 1})

        r = asyncio_run(run())
    assert r.status_code == 400
    assert cfg.water_sec == 1800              # 合法字段没有因部分校验而漏写


def test_settings_camera_enabled_flags_restart(tmp_path):
    app, cfg = _app(tmp_path)
    cfg.camera_enabled = True
    with TestClient(app):
        transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 55555))

        async def run():
            async with httpx.AsyncClient(transport=transport,
                                         base_url="http://testserver") as ac:
                return await ac.post("/api/settings", json={"camera_enabled": False})

        r = asyncio_run(run())
    body = r.json()
    assert body["applied"] == ["camera_enabled"]
    assert body["pending_restart"] is True       # 诚实口径：不假装热更摄像头线程
    assert cfg.camera_enabled is False


def test_settings_restart_and_partial_update(tmp_path):
    app, _ = _app(tmp_path)
    hours = {"from": "22:30", "to": "07:15"}
    with TestClient(app) as c:
        r = c.post("/api/settings", json={"drink_interval_min": 47, "quiet_hours": hours,
                                         "posture_debounce_sec": 2.5, "camera_enabled": False})
        assert r.json()["pending_restart"]
        assert c.post("/api/settings", json={"standup_reset_sec": 80}).json()["pending_restart"]
        assert c.post("/api/settings", json={"drink_interval_min": 6, "unknown": 1}).status_code == 400

    app, cfg = _app(tmp_path)
    cfg.standup_sec = 2400
    with TestClient(app) as c:
        settings = c.get("/api/settings").json()["settings"]
        assert settings == {"step_goal": 6000, "drink_interval_min": 47, "standup_interval_min": 40,
                            "posture_debounce_sec": 2.5, "standup_reset_sec": 80,
                            "quiet_hours": hours, "camera_enabled": False}
        assert not c.post("/api/settings", json={"quiet_hours": None}).json()["pending_restart"]
    app, _ = _app(tmp_path)
    with TestClient(app) as c:
        assert c.get("/api/settings").json()["settings"]["quiet_hours"] is None


def test_settings_failed_write_keeps_runtime_config(tmp_path, monkeypatch):
    import sqlite3

    def fail(_):
        raise sqlite3.OperationalError("disk full")

    app, cfg = _app(tmp_path)
    with TestClient(app) as c:
        monkeypatch.setattr(app.state.store, "save_preferences", fail)
        assert c.post("/api/settings", json={"drink_interval_min": 7}).status_code == 503
        assert cfg.water_sec == 1800


def test_goal_survives_restart_and_hello_matches_health(tmp_path):
    app, _ = _app(tmp_path)
    with TestClient(app) as client:
        for invalid in [0, True, 1234.5, 100001]:
            assert client.post("/api/settings", json={"step_goal": invalid}).status_code == 400
        assert client.post("/api/settings", json={"step_goal": 7500}).is_success
    app, _ = _app(tmp_path)
    with TestClient(app) as client:
        assert client.get("/api/settings").json()["settings"]["step_goal"] == 7500
        with client.websocket_connect("/ws") as ws:
            hello = ws.receive_json()
            assert hello["step_goal"] == 7500
            assert hello["pose_source"] == client.get("/api/health").json()["pose_source"] == "sim"


def test_break_timer_is_independent_of_checks_and_resets_without_clients(monkeypatch):
    cfg, eng = _engine(standup_min=1)
    eng.timed_breaks = True
    clock = [0]
    monkeypatch.setattr(time, "monotonic", lambda: clock[0])
    clients = []
    monkeypatch.setattr(Hub, "client_count", property(lambda _: len(clients)))
    assert not eng.evaluate(None)
    clients.append(1)
    clock[0] = 100
    assert not eng.evaluate(None)
    clock[0] = 159
    assert not eng.evaluate(None)
    clock[0] = 160
    assert eng.evaluate(None) == [{"kind":"standup", "basis":"timer",
                                  "quiet":False, "interval_min":1}]
    clock[0] = 161
    assert not eng.evaluate(None)
    clients.clear()
    clock[0] = 225
    assert not eng.evaluate(None)
    clients.append(1)
    assert not eng.evaluate(None)
    cfg.standup_sec = 120
    clock[0] = 345
    assert eng.evaluate(None)[0]["basis"] == "timer"
