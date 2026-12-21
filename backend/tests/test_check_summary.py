from datetime import datetime, timedelta, timezone

from xiaoqi.store.check_summary import summarize_checks

UTC8 = timezone(timedelta(hours=8))


def ts_at(hour: int, minute: int = 0) -> int:
    """2026-12-18（UTC+8）某时某分的毫秒时间戳。"""
    moment = datetime(2026, 12, 18, hour, minute, tzinfo=UTC8)
    return int(moment.timestamp() * 1000)


def sample(ts: int, state: str, ok: bool = True, error: str | None = None) -> dict:
    return {"ts": ts, "state": state, "ok": ok, "error": error}


def test_empty_samples():
    assert summarize_checks([]) == {
        "valid": 0,
        "normal": 0,
        "normal_pct": None,
        "streak": 0,
        "last_ts": None,
        "hours": [],
    }


def test_none_samples():
    result = summarize_checks(None)
    assert result["valid"] == 0
    assert result["normal"] == 0
    assert result["normal_pct"] is None
    assert result["streak"] == 0
    assert result["last_ts"] is None
    assert result["hours"] == []


def test_eight_normal_out_of_ten():
    samples = [sample(ts_at(9, i), "normal") for i in range(8)]
    samples.append(sample(ts_at(9, 10), "abnormal"))
    samples.append(sample(ts_at(9, 20), "abnormal"))

    result = summarize_checks(samples)

    assert result["valid"] == 10
    assert result["normal"] == 8
    assert result["normal_pct"] == 80
    assert result["streak"] == 2
    assert result["last_ts"] == ts_at(9, 20)
    assert result["hours"] == [{"hour": 9, "valid": 10, "normal": 8, "normal_pct": 80}]


def test_all_normal_single_hour():
    samples = [sample(ts_at(14, i), "normal") for i in range(10)]

    result = summarize_checks(samples)

    assert result["valid"] == 10
    assert result["normal"] == 10
    assert result["normal_pct"] == 100
    assert result["streak"] == 0
    assert result["last_ts"] == ts_at(14, 9)
    assert result["hours"] == [
        {"hour": 14, "valid": 10, "normal": 10, "normal_pct": 100}
    ]


def test_unknown_not_counted_and_breaks_streak():
    samples = [
        sample(ts_at(10, 0), "abnormal"),
        sample(ts_at(10, 1), "abnormal"),
        sample(ts_at(10, 2), "unknown"),
    ]

    result = summarize_checks(samples)

    assert result["valid"] == 2
    assert result["normal"] == 0
    assert result["normal_pct"] == 0
    assert result["streak"] == 0  # 末尾 unknown 中断了连续异常
    assert result["last_ts"] == ts_at(10, 1)
    assert result["hours"] == [{"hour": 10, "valid": 2, "normal": 0, "normal_pct": 0}]


def test_unknown_between_abnormals_breaks_streak():
    samples = [
        sample(ts_at(11, 0), "abnormal"),
        sample(ts_at(11, 1), "unknown"),
        sample(ts_at(11, 2), "abnormal"),
    ]

    result = summarize_checks(samples)

    assert result["valid"] == 2
    assert result["streak"] == 1


def test_failed_check_not_counted():
    samples = [
        sample(ts_at(12, 0), "abnormal"),
        sample(ts_at(12, 1), "unknown", ok=False, error="camera open failed"),
        sample(ts_at(12, 2), "normal"),
    ]

    result = summarize_checks(samples)

    assert result["valid"] == 2
    assert result["normal"] == 1
    assert result["normal_pct"] == 50
    assert result["streak"] == 0
    assert result["last_ts"] == ts_at(12, 2)


def test_failed_check_with_abnormal_state_is_excluded():
    samples = [
        sample(ts_at(13, 0), "abnormal", ok=False, error="pose model unavailable"),
        sample(ts_at(13, 1), "abnormal"),
    ]

    result = summarize_checks(samples)

    assert result["valid"] == 1
    assert result["normal"] == 0
    assert result["streak"] == 1
    assert result["hours"] == [{"hour": 13, "valid": 1, "normal": 0, "normal_pct": 0}]


def test_only_invalid_samples():
    samples = [sample(ts_at(18, 0), "unknown", ok=False, error="no person")]

    assert summarize_checks(samples) == {
        "valid": 0,
        "normal": 0,
        "normal_pct": None,
        "streak": 0,
        "last_ts": None,
        "hours": [],
    }


def test_hours_only_include_hours_with_valid_samples():
    samples = [
        sample(ts_at(8, 0), "normal"),
        sample(ts_at(9, 0), "unknown", ok=False, error="no person"),
        sample(ts_at(10, 0), "normal"),
        sample(ts_at(10, 30), "abnormal"),
    ]

    result = summarize_checks(samples)

    assert [item["hour"] for item in result["hours"]] == [8, 10]
    assert result["hours"][0] == {"hour": 8, "valid": 1, "normal": 1, "normal_pct": 100}
    assert result["hours"][1] == {"hour": 10, "valid": 2, "normal": 1, "normal_pct": 50}


def test_hour_bucket_uses_utc8():
    # UTC 2026-12-17 16:00 == UTC+8 2026-12-18 00:00
    utc_1600 = int(
        datetime(2026, 12, 17, 16, 0, tzinfo=timezone.utc).timestamp() * 1000
    )

    result = summarize_checks([sample(utc_1600, "normal")])

    assert result["hours"] == [{"hour": 0, "valid": 1, "normal": 1, "normal_pct": 100}]


def test_last_ts_ignores_trailing_invalid_sample():
    samples = [
        sample(ts_at(16, 0), "normal"),
        sample(ts_at(16, 1), "unknown", ok=False, error="timeout"),
    ]

    result = summarize_checks(samples)

    assert result["valid"] == 1
    assert result["last_ts"] == ts_at(16, 0)


def test_normal_pct_rounding():
    samples = [sample(ts_at(15, 0), "normal")]
    samples.append(sample(ts_at(15, 1), "abnormal"))
    samples.append(sample(ts_at(15, 2), "abnormal"))

    result = summarize_checks(samples)

    assert result["normal_pct"] == 33


def test_summary_endpoint_uses_only_today_sitting_events(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from xiaoqi.config import Config
    from xiaoqi.main import create_app

    monkeypatch.setattr("xiaoqi.main.now_ms", lambda: ts_at(14))
    app = create_app(Config(db_path=tmp_path / "today.db"), sim=True)
    with TestClient(app) as client:
        store = app.state.store
        for ts, state in [(ts_at(0)-1, "normal"), (ts_at(0), "normal"),
                          (ts_at(9), "unknown"), (ts_at(10), "abnormal")]:
            store.write_event({"type": "sitting", "ts": ts, "sitting": sample(ts, state)})
        store.write_event({"type": "state", "ts": ts_at(12), "pose": {"state": "upright"}})
        data = client.get("/api/sitting/summary").json()
        assert (data["valid"], data["normal_pct"], data["streak"]) == (2, 50, 1)
        assert [item["hour"] for item in data["hours"]] == [0, 10]
