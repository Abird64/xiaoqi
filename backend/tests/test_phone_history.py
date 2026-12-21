"""B1 回归测试（12-15 pi 二轮）：手机上报 → 落库 → 历史可查。

裂缝教训：审核第 14 条的落库过滤第一版把 {"type":"state","phone":...}
（无 pose）也一刀切了——POST /api/ingest/health 返回 200、/api/state 步数
正常，但 /api/history 空、steps 表空、盆栽 7 天历史全丢。"接口绿 ≠ 落库绿"，
必须有 phone→history 的入库断言。
"""
import secrets
from pathlib import Path
import tempfile

from fastapi.testclient import TestClient

from xiaoqi.config import Config
from xiaoqi.main import create_app


def _app():
    db = Path(tempfile.gettempdir()) / "xq-test-b1.db"
    db.unlink(missing_ok=True)   # pi 建议：防跨轮残留借旧数据
    cfg = Config(token=secrets.token_urlsafe(8), db_path=db)
    return create_app(cfg, sim=True), cfg


def test_phone_ingest_lands_in_history_and_steps():
    """POST /api/ingest/health 200 之后：history 有 steps 样本、steps 表有行。"""
    app, cfg = _app()
    with TestClient(app) as c:
        r = c.post("/api/ingest/health",
                   headers={"X-Xiaoqi-Token": cfg.token},
                   json={"device_id": "pi-phone", "steps": 4321})
        assert r.status_code == 200 and r.json()["ok"] is True

        # /api/state 看着正常（第一版回归时它也正常——不能只信它）
        st = c.get("/api/state").json()
        assert st["phone"]["steps"] == 4321

        # 真断言：history 有含 steps 的样本（窗口 ≤ 7 天：RANGE_TOO_WIDE 阀）
        import time as _t
        t_now = int(_t.time() * 1000)
        hist = c.get("/api/history",
                     params={"from": t_now - 3600_000, "to": t_now + 60_000}).json()
        samples = [s for s in hist.get("samples", []) if s.get("steps") is not None]
        assert samples, "phone 上报落库断了：history 里没有 steps 样本"
        assert samples[-1]["steps"] == 4321


def test_reminder_and_drink_frames_not_in_history():
    """第 14 条原意保留：reminder 顶层帧 / drink 的 state 帧（无 pose 无 phone）
    不落 events，history 的 state 样本不被污染。"""
    from xiaoqi.store.db import Store
    db = Path(tempfile.gettempdir()) / "xq-test-b1-filter.db"
    db.unlink(missing_ok=True)        # 上一轮残留数据会让断言翻车
    store = Store(db)
    store.write_event({"type": "reminder", "ts": 1, "kind": "water"})
    store.write_event({"type": "state", "ts": 2, "drink": {"count_today": 1}})
    store.write_event({"type": "state", "ts": 3, "pose": {"state": "upright"}})
    with store._lock:
        rows = store._conn.execute("SELECT kind FROM events").fetchall()
    store.close()
    kinds = [r[0] for r in rows]
    assert kinds == ["state"]             # 只剩带 pose 的那帧


def test_phone_state_frame_still_written():
    """过滤收窄后 phone 帧（无 pose）必须仍落库：events 记 state+phone 两行
    （write_event 对带 steps 的帧另存 kind='phone' 一行供 history?kind=phone）。"""
    from xiaoqi.store.db import Store
    db2 = Path(tempfile.gettempdir()) / "xq-test-b1-phone.db"
    db2.unlink(missing_ok=True)
    store = Store(db2)
    store.write_event({"type": "state", "ts": 5,
                       "phone": {"steps": 100, "state": "synced"}})
    with store._lock:
        kinds = [r[0] for r in store._conn.execute("SELECT kind FROM events").fetchall()]
    store.close()
    assert "state" in kinds and "phone" in kinds   # 两行都在 = B1 修复成立


def test_restart_restores_phone_without_replaying_event(tmp_path):
    cfg = Config(token=secrets.token_urlsafe(8), db_path=tmp_path / "restore.db")
    with TestClient(create_app(cfg, sim=True)) as c:
        r = c.post("/api/ingest/health", headers={"X-Xiaoqi-Token": cfg.token},
                   json={"device_id": "phone", "steps": 6320})
        assert r.is_success
        original = c.get("/api/state").json()["phone"]
    with TestClient(create_app(cfg, sim=True)) as c:
        assert c.get("/api/state").json()["phone"] == original
        with c.websocket_connect("/ws") as ws:
            assert ws.receive_json()["phone"] == original
        assert len(c.get("/api/history?kind=phone").json()["samples"]) == 1
