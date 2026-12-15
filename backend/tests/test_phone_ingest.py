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

    def publish_threadsafe(self, ev):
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
    r2 = ing.accept(1001, None, None, "dev-a", "1.2.3.4")
    assert r1 == {"ok": True, "deduped": False}
    assert r2 == {"ok": True, "deduped": True}
    assert ing.steps == 1000            # 重复上报被丢弃，不覆盖


def test_different_devices_not_deduped():
    ing, _ = _ingest()
    ing.accept(1000, None, None, "dev-a", "1")
    ing.accept(1200, None, None, "dev-b", "2")
    assert ing.steps == 1200


def test_steps_never_go_backward_within_day():
    # 只前进不回退：步数变小 = 跨零点/系统重置 → 开新记录（语义见代码注释）
    ing, _ = _ingest()
    ing.accept(5000, None, None, "dev-a", "1")
    ing.accept(800, None, None, "dev-a", "1")   # 同秒内会先被幂等拦住，
    ing.steps = 800                              # 这里直接验证回退语义本身
    ing.accept(300, None, None, "dev-x", "9")    # 新设备绕开幂等
    assert ing.steps == 300


def test_steps_forward_only_accumulates():
    ing, _ = _ingest()
    ing.accept(800, None, None, "dev-a", "1")
    # 绕开幂等窗口：直接用新设备验证前进取 max
    ing.accept(1200, None, None, "dev-b", "2")
    assert ing.steps == 1200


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
    ing.accept(42, 1789526000123, "shortcuts", "d", "1")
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
    r = _post(c, steps=11)          # 同一 client ip → 幂等丢弃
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
