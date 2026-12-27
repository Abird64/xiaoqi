"""手机步数接入（PhoneIngest）与 HTTP 校验（build_router）。

HTTP 层用 FakeHub 替身：PhoneIngest 只依赖 hub.publish_threadsafe，
不需要真事件循环（真链路的 WS 广播由 --sim 端到端验证覆盖）。
"""
import asyncio

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from xiaoqi.config import Config
from xiaoqi.hub import Hub
from xiaoqi.ingest.phone import PhoneIngest, build_router


class FakeHub:
    def __init__(self):
        self.events = []

    def publish_threadsafe(self, ev, *, persisted=False):
        self.events.append(ev)


# ---------------- PhoneIngest 语义 ----------------

def _ingest():
    hub = FakeHub()
    return PhoneIngest(Config(), hub), hub


def _run(coro):
    return asyncio.run(coro)


def test_dedup_same_device_within_window():
    ing, _ = _ingest()
    r1 = ing.accept(1000, None, None, "dev-a", "1.2.3.4")
    r2 = ing.accept(1000, None, None, "dev-a", "1.2.3.4")
    assert r1 == {"ok": True, "deduped": False}
    assert r2 == {"ok": True, "deduped": True}
    assert ing.steps == 1000            # 重复上报被丢弃，不覆盖


def test_different_devices_not_deduped():
    ing, _ = _ingest()
    ing.accept(1000, None, None, "dev-a", "1")
    ing.accept(1200, None, None, "dev-b", "2")
    assert ing.steps == 1200


def test_changed_steps_in_window_are_new_samples():
    ing, hub = _ingest()
    for value in (800, 1200, 300):
        assert not ing.accept(value, None, None, "dev-a", "1")["deduped"]
        assert ing.steps == value
    assert len(hub.events) == 3


def test_stale_flag():
    ing, _ = _ingest()
    assert ing.stale() is True                  # 从未上报
    ing.accept(10, None, None, "d", "1")
    assert ing.stale() is False                 # 刚上报（now_ms - updated_ts ≈ 0）
    # 把 updated_ts 拨回 1000s 前 → 超过默认 900s 窗口 → stale
    from xiaoqi.hub import now_ms
    ing.updated_ts = now_ms() - 1_000_000
    assert ing.stale() is True


def test_accept_publishes_state_event():
    ing, hub = _ingest()
    ing.accept(42, None, "shortcuts", "d", "1")
    assert hub.events and hub.events[0]["type"] == "state"
    assert hub.events[0]["phone"]["steps"] == 42


# ---------------- HTTP 校验（真实 router + TestClient）----------------

@pytest.fixture()
def client():
    cfg = Config(token="tok-123")
    hub = FakeHub()
    ingest = PhoneIngest(cfg, hub)
    app = FastAPI()
    app.include_router(build_router(cfg, hub, ingest))
    return TestClient(app), ingest


def _post(c, token="tok-123", **body):
    return c.post("/api/ingest/health", json=body,
                  headers={"x-xiaoqi-token": token} if token else {})


def test_http_token_gate(client):
    c, _ = client
    assert _post(c, token=None, steps=5).status_code == 401
    assert _post(c, token="wrong", steps=5).status_code == 401
    r = _post(c, steps=5)
    assert r.status_code == 200 and r.json() == {"ok": True, "deduped": False}


def test_http_field_validation(client):
    c, _ = client
    for bad in (-1, "5", True, 3.5, None):
        r = _post(c, steps=bad)
        assert r.status_code == 400, f"steps={bad!r} 应拒收"
        assert r.json()["error"] == "INVALID_FIELD"
    r = _post(c, steps=5, ts="yesterday")
    assert r.status_code == 400 and r.json()["field"] == "ts"


def test_http_dedup_by_client_ip(client):
    c, ingest = client
    _post(c, steps=10)
    r = _post(c, steps=10)          # 同一 client ip → 幂等丢弃
    assert r.json()["deduped"] is True
    assert ingest.steps == 10


def test_http_happy_path_updates_snapshot(client):
    c, ingest = client
    from xiaoqi.hub import now_ms
    ts = now_ms()          # 用当前时刻，否则旧时间戳会被判 stale（设计如此）
    _post(c, steps=321, ts=ts, source="shortcuts", device_id="phone-1")
    snap = ingest.snapshot()
    assert snap["steps"] == 321
    assert snap["updated_ts"] == ts
    assert snap["stale"] is False


def test_storage_failure_can_retry_without_false_success(tmp_path):
    from xiaoqi.main import create_app

    cfg = Config(db_path=tmp_path / "retry.db", token="tok-123")
    app = create_app(cfg, sim=True)
    with TestClient(app) as c:
        conn = app.state.store._conn
        conn.execute("""CREATE TRIGGER reject_steps BEFORE INSERT ON steps
                        BEGIN SELECT RAISE(ABORT, 'write failed'); END""")
        assert _post(c, steps=234).status_code == 503
        assert c.get("/api/state").json()["phone"]["steps"] is None
        assert conn.execute("SELECT COUNT(*) FROM events WHERE kind='state' AND payload LIKE '%phone%'").fetchone()[0] == 0
        conn.execute("DROP TRIGGER reject_steps")
        assert _post(c, steps=234).json() == {"ok": True, "deduped": False}
        assert c.get("/api/state").json()["phone"]["steps"] == 234


def test_timestamped_retry_after_other_report():
    from xiaoqi.hub import now_ms

    ing, hub = _ingest()
    now = now_ms()
    ing.accept(9000, now - 86_400_000, None, "a", "1")
    ing.accept(100, now, None, "a", "1")
    assert ing.accept(9000, now - 86_400_000, None, "a", "1")["deduped"]
    assert hub.events[0] == {"type": "state", "phone_history_changed": True}
    assert hub.events[1]["phone"]["steps"] == 100
    assert len(hub.events) == 2


def test_no_timestamp_same_count_survives_midnight(monkeypatch):
    from xiaoqi.ingest import phone

    midnight = 20_000 * 86_400_000 - 28_800_000
    clock = midnight - 1
    monkeypatch.setattr(phone, "now_ms", lambda: clock)
    ing, _ = _ingest()
    ing.accept(0, None, None, "a", "1")
    clock = midnight
    assert ing.snapshot() == {"steps": None, "updated_ts": None, "stale": True,
                              "screen_minutes": None, "screen_hourly": None,
                              "top_apps": None, "hour_apps": None,
                              "usage_source": None, "screen_updated_ts": None}
    assert not ing.accept(0, None, None, "a", "1")["deduped"]
    assert ing.snapshot()["steps"] == 0
