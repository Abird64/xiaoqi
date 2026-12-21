"""Steps daily rollover: ingest -> state -> restart -> daily history."""

from fastapi.testclient import TestClient

from xiaoqi.config import Config
from xiaoqi.main import create_app
from xiaoqi.hub import now_ms

TOKEN = "rollover-test-token"
DEVICE = "phone-test-01"
HEADERS = {"X-Xiaoqi-Token": TOKEN}


def _ingest(client, steps, ts):
    r = client.post(
        "/api/ingest/health",
        headers=HEADERS,
        json={"device_id": DEVICE, "steps": steps, "ts": ts},
    )
    assert r.status_code == 200, r.text
    assert r.json() == {"ok": True, "deduped": False}


def _state_steps(client):
    r = client.get("/api/state", headers=HEADERS)
    assert r.status_code == 200, r.text
    return r.json()["phone"]["steps"]


def test_steps_rollover_persists_across_restart(tmp_path):
    cfg = Config(token=TOKEN, db_path=tmp_path / "test.db")

    with TestClient(create_app(cfg, sim=True)) as c:
        now = now_ms()
        _ingest(c, 9000, now - 86_400_000)
        assert _state_steps(c) is None
        _ingest(c, 100, now)
        _ingest(c, 8900, now - 86_400_001)
        _ingest(c, 50, now - 1)
        assert _state_steps(c) == 100

    with TestClient(create_app(cfg, sim=True)) as c:  # restart
        r = c.get("/api/history/daily", headers=HEADERS)
        assert r.status_code == 200, r.text
        days = r.json()["days"]
        assert len(days) == 7
        assert [d["steps"] for d in days[:2]] == [100, 9000]
        assert days[0]["day"] > days[1]["day"]
        assert _state_steps(c) == 100
        with c.websocket_connect("/ws") as ws:
            assert ws.receive_json()["phone"]["steps"] == 100
