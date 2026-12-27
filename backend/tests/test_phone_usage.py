"""手机应用时长：HTTP 校验 → PhoneIngest 快照 → 重启恢复 → WS 快照。

口径：screen_minutes 是手机侧当日累计；screen_hourly 长度 24，索引 i 是
[i 时, i+1 时) 的前台分钟数；top_apps 最多 8 条，hour_apps 是 24 个小时的
应用明细（每小时最多 8 条，可带应用显示名 label）。缺测/没上报保持 null，不补 0。
usage_source 是手机端诊断字段：daily（系统日桶）或 events（事件流兜底）。
"""
import asyncio
import secrets

from fastapi import FastAPI
from fastapi.testclient import TestClient

from xiaoqi.config import Config
from xiaoqi.hub import now_ms
from xiaoqi.ingest.phone import PhoneIngest, build_router
from xiaoqi.main import create_app


class FakeHub:
    def __init__(self):
        self.events = []

    def publish_threadsafe(self, ev, *, persisted=False):
        self.events.append(ev)


def _ingest():
    hub = FakeHub()
    return PhoneIngest(Config(), hub), hub


def _hourly():
    return [0] * 8 + [12, 18, 25, 14, 9, 21] + [0] * 10


def _hour_apps():
    hours = [[] for _ in range(24)]
    hours[9] = [
        {"pkg": "com.a", "label": "微信", "minutes": 8},
        {"pkg": "com.b", "label": "知乎", "minutes": 4},
    ]
    hours[10] = [{"pkg": "com.a", "label": "微信", "minutes": 18}]
    return hours


def test_usage_lands_in_snapshot_and_event():
    ing, hub = _ingest()
    hourly = _hourly()
    ing.accept(900, None, "android-app", "phone-1", "1",
               usage={"screen_minutes": 99, "screen_hourly": hourly,
                      "top_apps": [{"pkg": "com.a", "minutes": 60},
                                   {"pkg": "com.b", "minutes": 39}]})
    snap = ing.snapshot()
    assert snap["screen_minutes"] == 99
    assert snap["screen_hourly"] == hourly
    assert snap["top_apps"] == [{"pkg": "com.a", "minutes": 60},
                                {"pkg": "com.b", "minutes": 39}]
    assert snap["screen_updated_ts"] == snap["updated_ts"]
    assert hub.events[0]["phone"]["screen_minutes"] == 99
    assert hub.events[0]["phone"]["screen_hourly"] == hourly


def test_no_usage_is_null_not_zero():
    ing, _ = _ingest()
    ing.accept(10, None, None, "d", "1")
    snap = ing.snapshot()
    assert snap["screen_minutes"] is None
    assert snap["screen_hourly"] is None
    assert snap["top_apps"] is None
    assert snap["hour_apps"] is None
    assert snap["usage_source"] is None
    assert snap["screen_updated_ts"] is None


def test_step_only_report_keeps_same_day_usage():
    ing, _ = _ingest()
    ing.accept(100, None, "android-app", "d", "1",
               usage={"screen_minutes": 30, "screen_hourly": _hourly(),
                      "top_apps": [], "hour_apps": _hour_apps()})
    ing.accept(200, None, "shortcuts", "d2", "2")
    snap = ing.snapshot()
    assert snap["steps"] == 200
    assert snap["screen_minutes"] == 30
    assert snap["screen_hourly"] == _hourly()
    assert snap["hour_apps"] == _hour_apps()
    assert snap["screen_updated_ts"] is not None


def test_backdated_report_does_not_override_current_usage():
    ing, hub = _ingest()
    now = now_ms()
    ing.accept(5000, now - 86_400_000, "android-app", "d", "1",
               usage={"screen_minutes": 10, "screen_hourly": [0] * 24,
                      "top_apps": []})
    ing.accept(100, now, "android-app", "d", "1",
               usage={"screen_minutes": 40, "screen_hourly": [1] * 24,
                      "top_apps": []})
    ing.accept(5000, now - 86_400_000, "android-app", "d", "1",
               usage={"screen_minutes": 11, "screen_hourly": [2] * 24,
                      "top_apps": []})
    snap = ing.snapshot()
    assert snap["screen_minutes"] == 40
    assert snap["screen_hourly"] == [1] * 24
    assert hub.events[0] == {"type": "state", "phone_history_changed": True}
    assert hub.events[1]["phone"]["screen_minutes"] == 40
    assert hub.events[2] == {"type": "state", "phone_history_changed": True}


def test_day_rollover_clears_usage(monkeypatch):
    from xiaoqi.ingest import phone

    midnight = 20_000 * 86_400_000 - 28_800_000
    clock = midnight - 1
    monkeypatch.setattr(phone, "now_ms", lambda: clock)
    ing, _ = _ingest()
    ing.accept(10, None, None, "a", "1",
               usage={"screen_minutes": 20, "screen_hourly": [0] * 24,
                      "top_apps": []})
    clock = midnight
    assert ing.snapshot()["screen_minutes"] is None
    ing.accept(0, None, None, "a", "1")
    snap = ing.snapshot()
    assert snap["steps"] == 0
    assert snap["screen_minutes"] is None


def test_usage_changes_are_not_deduped_as_same_steps():
    ing, hub = _ingest()
    ing.accept(100, None, "android-app", "d", "1",
               usage={"screen_minutes": 20, "screen_hourly": [0] * 24,
                      "top_apps": []})
    r = ing.accept(100, None, "android-app", "d", "1",
                   usage={"screen_minutes": 25, "screen_hourly": [1] * 24,
                          "top_apps": []})
    assert r == {"ok": True, "deduped": False}
    assert ing.snapshot()["screen_minutes"] == 25
    assert len(hub.events) == 2


# ---------------- HTTP 校验 ----------------

def _client():
    cfg = Config(token="tok-123")
    hub = FakeHub()
    ingest = PhoneIngest(cfg, hub)
    app = FastAPI()
    app.include_router(build_router(cfg, hub, ingest))
    return TestClient(app), ingest


def _post(c, **body):
    return c.post("/api/ingest/health", json=body,
                  headers={"x-xiaoqi-token": "tok-123"})


def test_http_accepts_usage_fields():
    c, ingest = _client()
    ts = now_ms()
    r = _post(c, steps=123, ts=ts, device_id="phone-1",
              screen_minutes=42, screen_hourly=[0] * 23 + [42],
              top_apps=[{"pkg": "com.b", "label": "知乎", "minutes": 20},
                        {"pkg": "com.a", "label": "微信", "minutes": 22}],
              hour_apps=[[{"pkg": "com.a", "label": "微信", "minutes": 12},
                          {"pkg": "com.b", "label": "知乎", "minutes": 6}]]
              + [[]] * 23,
              usage_source="events")
    assert r.status_code == 200
    snap = ingest.snapshot()
    assert snap["usage_source"] == "events"
    assert snap["screen_minutes"] == 42
    assert snap["screen_hourly"] == [0] * 23 + [42]
    # 后端统一排序，前端不依赖客户端传入顺序；应用显示名原样保留
    assert snap["top_apps"] == [
        {"pkg": "com.a", "label": "微信", "minutes": 22},
        {"pkg": "com.b", "label": "知乎", "minutes": 20}]
    assert snap["hour_apps"][0] == [
        {"pkg": "com.a", "label": "微信", "minutes": 12},
        {"pkg": "com.b", "label": "知乎", "minutes": 6}]
    assert len(snap["hour_apps"]) == 24


def test_http_rejects_bad_usage_fields():
    c, ingest = _client()
    base = {"steps": 10}
    cases = [
        ({"screen_minutes": -1}, "screen_minutes"),
        ({"screen_minutes": 1441}, "screen_minutes"),
        ({"screen_minutes": "5"}, "screen_minutes"),
        ({"screen_hourly": [0] * 23}, "screen_hourly"),
        ({"screen_hourly": [0] * 23 + [61]}, "screen_hourly"),
        ({"screen_hourly": [0] * 23 + ["5"]}, "screen_hourly"),
        ({"top_apps": "x"}, "top_apps"),
        ({"top_apps": [{"pkg": "a"}]}, "top_apps"),
        ({"top_apps": [{"pkg": "", "minutes": 1}]}, "top_apps"),
        ({"top_apps": [{"pkg": "a", "minutes": 1}] * 6}, "top_apps"),
        ({"top_apps": [{"pkg": "a", "minutes": 1},
                       {"pkg": "a", "minutes": 2}]}, "top_apps"),
        ({"top_apps": [{"pkg": f"a{i}", "minutes": 1} for i in range(9)]}, "top_apps"),
        ({"top_apps": [{"pkg": "a", "minutes": 1, "label": "x" * 101}]}, "top_apps"),
        ({"top_apps": [{"pkg": "a", "minutes": 1, "label": 5}]}, "top_apps"),
        ({"hour_apps": "x"}, "hour_apps"),
        ({"hour_apps": [[]] * 23}, "hour_apps"),
        ({"hour_apps": [[{"pkg": "a", "minutes": 61}]] + [[]] * 23}, "hour_apps"),
        ({"hour_apps": [[{"pkg": "a", "minutes": 1, "label": 5}]] + [[]] * 23},
         "hour_apps"),
        ({"hour_apps": [[{"pkg": f"a{i}", "minutes": 1} for i in range(9)]]
         + [[]] * 23}, "hour_apps"),
        ({"usage_source": "rolling"}, "usage_source"),
        ({"usage_source": 5}, "usage_source"),
    ]
    for extra, field in cases:
        r = _post(c, **base, **extra)
        assert r.status_code == 400, f"{extra!r} 应拒收"
        assert r.json()["error"] == "INVALID_FIELD"
        assert r.json()["field"] == field
    assert ingest.snapshot()["screen_minutes"] is None


def test_http_null_usage_does_not_create_zero():
    c, ingest = _client()
    r = _post(c, steps=10, screen_minutes=None, screen_hourly=None,
              top_apps=None, hour_apps=None)
    assert r.status_code == 200
    assert ingest.snapshot()["screen_minutes"] is None
    assert ingest.snapshot()["screen_hourly"] is None
    assert ingest.snapshot()["hour_apps"] is None
    assert ingest.snapshot()["usage_source"] is None


def test_restart_restores_usage_and_ws_snapshot(tmp_path):
    cfg = Config(token=secrets.token_urlsafe(8), db_path=tmp_path / "usage.db")
    hourly = _hourly()
    with TestClient(create_app(cfg, sim=True)) as c:
        r = c.post("/api/ingest/health", headers={"X-Xiaoqi-Token": cfg.token},
                   json={"device_id": "phone", "steps": 6320,
                         "screen_minutes": 99, "screen_hourly": hourly,
                         "top_apps": [{"pkg": "com.a", "label": "微信", "minutes": 60}],
                         "hour_apps": _hour_apps(), "usage_source": "events"})
        assert r.is_success
        original = c.get("/api/state").json()["phone"]
        assert original["screen_minutes"] == 99
        assert original["usage_source"] == "events"
        assert original["screen_hourly"] == hourly
        assert original["hour_apps"] == _hour_apps()
    with TestClient(create_app(cfg, sim=True)) as c:
        assert c.get("/api/state").json()["phone"] == original
        with c.websocket_connect("/ws") as ws:
            assert ws.receive_json()["phone"] == original


def test_demo_has_usage_today(tmp_path):
    from xiaoqi.demo import demo_database

    db = demo_database(tmp_path, now_ms())
    cfg = Config(db_path=db)
    with TestClient(create_app(cfg, sim=True)) as c:
        phone = c.get("/api/state").json()["phone"]
        assert phone["screen_minutes"] is not None
        assert phone["screen_hourly"] is not None
        assert len(phone["screen_hourly"]) == 24
        assert phone["screen_minutes"] == sum(phone["screen_hourly"])
        assert phone["hour_apps"] is not None
        assert len(phone["hour_apps"]) == 24
        assert phone["top_apps"] and "label" in phone["top_apps"][0]
        assert phone["usage_source"] == "daily"
