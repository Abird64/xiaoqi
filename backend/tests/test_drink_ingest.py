"""喝水计数链路（协议 v0.2 增 1/增 2，UC-03）。

幂等 / 计数 / 日切 / state 下发 / HTTP 校验，替换体范式同 test_phone_ingest。
"""
import asyncio

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from xiaoqi.config import Config
from xiaoqi.ingest.drink import DrinkIngest, _today
from xiaoqi.ingest.phone import build_router


class FakeHub:
    def __init__(self):
        self.events = []

    def publish_threadsafe(self, ev):
        self.events.append(ev)


def _drinks():
    hub = FakeHub()
    return DrinkIngest(hub, dedup_window_sec=60), hub


def test_first_accept_counts():
    d, _ = _drinks()
    r = d.accept(None, "frontend-mug", "1.2.3.4")
    assert r == {"ok": True, "deduped": False, "count_today": 1,
                 "reset_reminder": True}


def test_dedup_same_device_within_window():
    d, _ = _drinks()
    d.accept(None, "frontend-mug", "1")
    r = d.accept(None, "frontend-mug", "1")
    assert r["deduped"] is True
    assert r["count_today"] == 1          # 重复点击不加次数
    assert d.snapshot()["count_today"] == 1


def test_different_devices_both_count():
    d, _ = _drinks()
    d.accept(None, "frontend-mug", "1")
    d.accept(None, "phone-app", "2")
    assert d.snapshot()["count_today"] == 2


def test_snapshot_shape_matches_v02():
    d, _ = _drinks()
    snap = d.snapshot()
    assert set(snap.keys()) == {"count_today", "last_ts"}
    assert snap["count_today"] == 0 and snap["last_ts"] is None


def test_accept_publishes_state_event():
    d, hub = _drinks()
    d.accept(1789529600000, "frontend-mug", "1")
    assert hub.events and hub.events[0]["type"] == "state"
    assert hub.events[0]["drink"]["count_today"] == 1
    assert hub.events[0]["drink"]["last_ts"] == 1789529600000


def test_roll_day_resets(monkeypatch):
    d, _ = _drinks()
    d.accept(None, "d", "1")
    assert d.snapshot()["count_today"] == 1
    # 拨到「明天」→ 下一次快照/接收前先日切清零
    monkeypatch.setattr("xiaoqi.ingest.drink._today", lambda: "2000-01-02")
    assert d.snapshot()["count_today"] == 0
    d.accept(None, "d", "1")
    assert d.snapshot()["count_today"] == 1   # 新账本第一杯
    assert d._day == "2000-01-02"


def test_roll_day_on_accept_boundary(monkeypatch):
    d, _ = _drinks()
    d.accept(None, "d", "1")
    monkeypatch.setattr("xiaoqi.ingest.drink._today", lambda: "2000-01-02")
    r = d.accept(None, "d", "1")   # 跨零点第一笔不算幂等重复（新账本）
    assert r["deduped"] is False and r["count_today"] == 1


# ---------------- HTTP 校验（真 router + TestClient）----------------

@pytest.fixture()
def client():
    cfg = Config(token="tok-123")
    hub = FakeHub()
    drinks = DrinkIngest(cfg and hub, dedup_window_sec=cfg.dedup_window_sec)
    app = FastAPI()
    app.include_router(build_router(cfg, hub, None, drinks))
    return TestClient(app), drinks


def _post(c, token="tok-123", **body):
    return c.post("/api/ingest/drink", json=body,
                  headers={"X-Xiaoqi-Token": token})


def test_http_201_first_then_dedup(client):
    c, _ = client
    r1 = _post(c, device_id="frontend-mug")
    assert r1.status_code == 200 and r1.json()["count_today"] == 1
    r2 = _post(c, device_id="frontend-mug")
    assert r2.json()["deduped"] is True


def test_http_bad_token_401(client):
    c, _ = client
    assert _post(c, token="wrong").status_code == 401


def test_http_bad_ts_400(client):
    c, _ = client
    r = _post(c, ts="not-a-number")
    assert r.status_code == 400
    assert r.json()["error"] == "INVALID_FIELD"


def test_state_endpoint_includes_drink(tmp_path):
    """增 2：GET /api/state 带 drink 块（在 main.create_app 上验装配）。

    create_app 默认 Config：token 为空会在构造时随机生成 → 从 app.state
    里把真令牌拿出来打。db_path 落 tmp_path，不碰开发机真库。
    """
    import secrets
    from xiaoqi.main import create_app
    real_cfg = Config(token=secrets.token_urlsafe(8),
                      db_path=tmp_path / "drink.db")
    app = create_app(real_cfg, sim=True)
    c = TestClient(app)
    with c:   # 触发 lifespan：source 才挂到 app.state
        st = c.get("/api/state").json()
        assert set(st["drink"].keys()) == {"count_today", "last_ts"}
        with c.websocket_connect("/ws") as ws:
            assert ws.receive_json()["drink"] == {"count_today": 0, "last_ts": None}
        # 点一杯 → 计数随 state 出来（走真令牌）
        r = c.post("/api/ingest/drink", json={"device_id": "t"},
                   headers={"X-Xiaoqi-Token": real_cfg.token})
        assert r.json()["count_today"] == 1
        st2 = c.get("/api/state").json()
        assert st2["drink"]["count_today"] == 1
        with c.websocket_connect("/ws") as ws:
            assert ws.receive_json()["drink"] == st2["drink"]
    with TestClient(create_app(real_cfg, sim=True)) as restarted:
        assert restarted.get("/api/state").json()["drink"] == st2["drink"]
        days = restarted.get("/api/history/daily").json()["days"]
        assert len(days) == 7
        assert days[0]["cups"] == 1
        assert days[1]["cups"] is None


def test_cup_sizes_undo_conflict_and_restart(tmp_path):
    from xiaoqi.main import create_app

    cfg = Config(token="tok-123", db_path=tmp_path / "cups.db")
    url = "/api/ingest/drink/undo"
    headers = {"X-Xiaoqi-Token": cfg.token}
    with TestClient(create_app(cfg, sim=True)) as c:
        for bad in (49, 1501, True, 200.5, "250"):
            assert _post(c, ml=bad).status_code == 400
        a = _post(c, device_id="a", ml=250).json()["drink"]
        assert _post(c, device_id="a", ml=350).json()["deduped"]
        b = _post(c, device_id="b", ml=350).json()["drink"]
        assert b["total_ml"] == 600 and b["known_cups"] == 2
        assert c.post(url, json={"undo_id": b["undo_id"]}).status_code == 401
        assert c.post(url, headers=headers, json={"undo_id": a["undo_id"]}).status_code == 409
        assert c.post(url, headers=headers, json={"undo_id": b["undo_id"]}).json()["drink"] == a
        assert c.post(url, headers=headers, json={"undo_id": b["undo_id"]}).status_code == 409
        corrected = _post(c, device_id="b", ml=150).json()["drink"]
        assert corrected["total_ml"] == 400
    with TestClient(create_app(cfg, sim=True)) as c:
        assert c.get("/api/state").json()["drink"] == corrected
        assert c.post(url, headers=headers, json={"undo_id": corrected["undo_id"]}).json()["drink"] == a
        assert c.post(url, headers=headers, json={"undo_id": a["undo_id"]}).json()["drink"]["count_today"] == 0
        assert c.get("/api/history/daily").json()["days"][0]["cups"] is None


def test_old_daily_totals_are_preserved(tmp_path):
    from xiaoqi.store.db import Store

    store = Store(tmp_path / "legacy.db")
    day = "2026-12-18"
    with store._conn:
        store._conn.execute("INSERT INTO daily_drinks VALUES(?,?,?)", (day, 3, 123))
    result = store.record_drink(day, 200, 350)
    assert result["known_cups"] == 1 and result["total_ml"] == 350
    assert result["count_today"] == 4
    assert store.undo_drink("2026-12-19", result["undo_id"]) is None
    assert store.undo_drink(day, result["undo_id"])["undo_id"] is None
    assert store.drink_snapshot(day) == (3, 123)
    store.close()
