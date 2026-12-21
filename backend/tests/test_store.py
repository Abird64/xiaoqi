"""存储口径（Store）：事件落库 / steps 每天一行 / phone 事件补行。"""
import threading

from xiaoqi.store.db import Store


def _state_event(ts, steps=None):
    ev = {"v": 1, "type": "state", "ts": ts,
          "pose": {"state": "upright", "confidence": 0.9, "since_ts": ts,
                   "sustained_sec": 0.0, "metrics": {"neck_angle_deg": 12.0}}}
    if steps is not None:
        ev["phone"] = {"steps": steps, "updated_ts": ts, "stale": False}
    return ev


def test_state_event_persisted(tmp_path):
    st = Store(tmp_path / "t.db")
    st.write_event(_state_event(1000))
    rows = st.query(0, 2000)
    assert len(rows) == 1
    assert rows[0]["kind"] == "state"
    assert rows[0]["state"] == "upright"
    assert rows[0]["metrics"]["neck_angle_deg"] == 12.0
    st.close()


def test_phone_steps_upsert_and_extra_phone_row(tmp_path):
    st = Store(tmp_path / "t.db")
    st.write_event(_state_event(1000, steps=1234))
    # steps 表每天一行（query_snapshots 是 samples 映射，不直接读 steps 表）
    rows = st._conn.execute("SELECT day, steps FROM steps").fetchall()
    assert len(rows) == 1 and rows[0][1] == 1234
    # 另补一行 kind=phone（否则 GET /api/history?kind=phone 查不到）
    assert len(st.query(0, 2000, kind="phone")) == 1
    st.close()


def test_same_day_update_keeps_one_row(tmp_path):
    st = Store(tmp_path / "t.db")
    st.write_event(_state_event(1000, steps=1000))
    st.write_event(_state_event(2000, steps=1500))
    rows = st._conn.execute("SELECT day, steps FROM steps").fetchall()
    assert len(rows) == 1 and rows[0][1] == 1500
    st.close()


def test_time_range_and_kind_filter(tmp_path):
    st = Store(tmp_path / "t.db")
    st.write_event(_state_event(1000))
    st.write_event(_state_event(3000))
    assert len(st.query(1500, 4000)) == 1
    assert len(st.query(0, 4000, kind="sitting")) == 0
    st.close()


def test_concurrent_writes_all_persisted(tmp_path):
    # 抽检线程 / sim 线程 / 事件循环三方并发写 → 锁内串行化，一条不丢
    st = Store(tmp_path / "t.db")
    def worker(base):
        for i in range(20):
            st.write_event(_state_event(base + i))
    ts = [threading.Thread(target=worker, args=(b,)) for b in (0, 10_000, 20_000)]
    [t.start() for t in ts]; [t.join() for t in ts]
    assert len(st.query(0, 30_000)) == 60
    st.close()


def test_daily_history_utc8_and_missing_samples(tmp_path):
    store = Store(tmp_path / "week.db")
    midnight = 20000 * 86400000 - 8 * 3600000
    try:
        store.write_event(_state_event(midnight - 1, 7200))
        store.write_event(_state_event(midnight, 0))
        store.write_event(_state_event(midnight + 5, 42))
        store.write_event({"type": "sitting", "ts": midnight + 4})
        days = store.daily_history(midnight + 10)
        assert len(days) == 7
        assert days[0]["steps"] == 42 and days[0]["checks"] == 1
        assert days[1]["steps"] == 7200 and days[1]["checks"] is None
        assert days[2]["steps"] is None
        assert store.daily_history(midnight)[0]["steps"] == 0
    finally:
        store.close()


def test_steps_day_uses_event_time_in_utc8(tmp_path):
    store = Store(tmp_path / "midnight.db")
    try:
        store.write_event(_state_event(57599999, steps=8000))
        store.write_event(_state_event(57600000, steps=0))
        rows = store._conn.execute("SELECT day,steps FROM steps ORDER BY day")
        assert [tuple(r) for r in rows] == [("1970-01-01", 8000), ("1970-01-02", 0)]
    finally:
        store.close()
