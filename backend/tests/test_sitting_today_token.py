"""坐姿当日统计（协议 v0.2 增 3）与令牌重置（增 5）。

SittingToday 纯内存累计器，直接喂合成事件流验证口径；
token/reset 用真 create_app + httpx ASGITransport 伪造回环客户端地址。
"""
import asyncio
import secrets

import httpx
import pytest
from fastapi.testclient import TestClient

from xiaoqi.config import Config
from xiaoqi.store.sitting_today import SittingToday


def _ev(state, ts):
    return {"type": "state", "ts": ts, "pose": {"state": state}}


def test_first_event_opens_ledger_only():
    s = SittingToday()
    s.feed(_ev("upright", 1_789_526_008_000))
    snap = s.snapshot()
    assert snap["upright_sec"] == 0           # 首笔只立账不产时长
    assert snap["since_ts"] == 1_789_526_008_000


def test_accumulates_sitting_states():
    s = SittingToday()
    s.feed(_ev("upright", 0))
    s.feed(_ev("upright", 60_000))            # refresh 同态帧也算间隔
    s.feed(_ev("slouch", 120_000))
    snap = s.snapshot()
    assert snap["upright_sec"] == 120         # 0→60k 记 60s，60k→120k 又 60s
    assert snap["slouch_sec"] == 0            # slouch 刚开始，还没下笔


def test_away_and_unknown_not_counted():
    s = SittingToday()
    s.feed(_ev("upright", 0))
    s.feed(_ev("away", 30_000))               # 30s 记到 upright
    s.feed(_ev("away", 90_000))               # away→away 的 60s 不计
    s.feed(_ev("unknown", 150_000))           # 60s away 不计
    s.feed(_ev("upright", 210_000))           # 60s unknown 不计
    snap = s.snapshot()
    assert snap["upright_sec"] == 30
    assert "away_sec" not in snap and "unknown_sec" not in snap


def test_standup_count_on_away_return():
    s = SittingToday()
    s.feed(_ev("upright", 0))
    s.feed(_ev("away", 10_000))               # 起身（此时不计，回来才计）
    s.feed(_ev("upright", 20_000))            # 回来 → standup +1
    s.feed(_ev("away", 30_000))
    s.feed(_ev("slouch", 40_000))             # 再回来 → +1（away→回坐姿就是一次起身）
    assert s.snapshot()["standup_count"] == 2


def test_day_roll_resets_everything(monkeypatch):
    s = SittingToday()
    s.feed(_ev("upright", 0))
    s.feed(_ev("upright", 60_000))
    assert s.snapshot()["upright_sec"] == 60
    monkeypatch.setattr("xiaoqi.store.sitting_today._today", lambda: "2000-01-02")
    snap = s.snapshot()
    assert snap["upright_sec"] == 0
    assert snap["standup_count"] == 0


def test_day_roll_counts_standup_on_new_day(monkeypatch):
    s = SittingToday()
    s.feed(_ev("upright", 0))
    s.feed(_ev("away", 10_000))
    # 跨零点后回来：新账本第一笔，since_ts 立新账，standup +1 算今天的
    monkeypatch.setattr("xiaoqi.store.sitting_today._today", lambda: "2000-01-02")
    s.feed(_ev("upright", 90_000_000))
    snap = s.snapshot()
    assert snap["standup_count"] == 1
    assert snap["since_ts"] == 90_000_000


def test_day_roll_drops_cross_day_gap(monkeypatch):
    """12-15 pi 审核第 5 条：23:59 upright → 次日 01:59 upright（中间事件流
    停了 2h），跨零点那段 delta 必须丢弃。

    剧本：昨天累计 30s（昨日账，与新账无关）→ 跨零点 + 2h 空档后同态。
    断言新一天 upright_sec == 0：昨天 30s 归昨天账本；7200s 空档 delta
    被丢弃（旧实现会把这段记到新一天，实测背出 7200）。
    """
    s = SittingToday()
    s.feed(_ev("upright", 0))
    s.feed(_ev("upright", 30_000))            # 昨天 30s 正常累计
    assert s.snapshot()["upright_sec"] == 30
    monkeypatch.setattr("xiaoqi.store.sitting_today._today", lambda: "2000-01-02")
    s.feed(_ev("upright", 30_000 + 7_200_000))  # 跨零点 + 2h 空档后同态
    snap = s.snapshot()
    assert snap["upright_sec"] == 0           # 新账本从零开始，不背昨天也不背空档
    assert snap["total_sitting_sec"] == 0
    assert snap["standup_count"] == 0


def test_day_roll_via_snapshot_drops_next_delta(monkeypatch):
    """12-15 pi 二轮 M1：snapshot() 也可能先撞零点（GET /api/state 开屏时调）。
    roll 后 _last_ts 必须清掉，否则下一帧 feed 用昨天的 _last_ts 算 delta，
    7200s 空档背进新一天。"""
    s = SittingToday()
    s.feed(_ev("upright", 0))
    s.feed(_ev("upright", 30_000))
    assert s.snapshot()["upright_sec"] == 30
    monkeypatch.setattr("xiaoqi.store.sitting_today._today", lambda: "2000-01-02")
    assert s.snapshot()["upright_sec"] == 0     # snapshot 先撞零点（新账本 0）
    s.feed(_ev("upright", 30_000 + 7_200_000))  # +2h 空档后的帧
    assert s.snapshot()["upright_sec"] == 0     # 不背 7200s
    assert s.snapshot()["standup_count"] == 0


def test_sitting_channel_not_consumed():
    """D-016：type=sitting 的抽检结果绝不能混进状态机口径统计。"""
    s = SittingToday()
    s.feed({"type": "sitting", "ts": 0, "pose": {"state": "upright"}})
    s.feed({"type": "sitting", "ts": 60_000, "pose": {"state": "upright"}})
    snap = s.snapshot()
    assert snap["upright_sec"] == 0
    assert snap["since_ts"] is None           # 抽检事件不立账


def test_bad_state_ignored():
    s = SittingToday()
    s.feed(_ev("meditating", 0))
    assert s.snapshot()["since_ts"] is None


# ---------------- 增 5：POST /api/token/reset ----------------

def _app(tmp_db):
    from xiaoqi.main import create_app
    from pathlib import Path
    cfg = Config(token=secrets.token_urlsafe(8), db_path=tmp_db)
    return create_app(cfg, sim=True), cfg


def _loopback_client(app):
    transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 55555))
    return httpx.AsyncClient(transport=transport, base_url="http://testserver")


def test_token_reset_from_loopback(tmp_path):
    """回环 + JSON Content-Type（CSRF 防护要求）→ 200。"""
    app, cfg = _app(tmp_path / "t.db")
    old = cfg.token

    async def run():
        async with _loopback_client(app) as ac:
            with TestClient(app) as _:   # lifespan：事件流/统计挂载
                pass
            r = await ac.post("/api/token/reset",
                              headers={"Content-Type": "application/json"},
                              content="{}")
        return r

    r = asyncio.run(run())
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True and body["token"]
    assert cfg.token != old                 # 旧令牌立即失效


def test_token_reset_denied_from_lan(tmp_path):
    app, cfg = _app(tmp_path / "t.db")
    old = cfg.token
    transport = httpx.ASGITransport(app=app, client=("192.168.1.66", 55555))

    async def run():
        async with httpx.AsyncClient(transport=transport,
                                     base_url="http://testserver") as ac:
            return await ac.post("/api/token/reset")

    r = asyncio.run(run())
    assert r.status_code == 403
    assert r.json()["error"] == "LOOPBACK_ONLY"
    assert cfg.token == old                 # 非本机调不动


def test_token_reset_csrf_no_json(tmp_path):
    """回环但 Content-Type 不是 JSON（no-cors 简单请求形状）→ 403。"""
    app, cfg = _app(tmp_path / "t.db")
    old = cfg.token

    async def run():
        async with _loopback_client(app) as ac:
            with TestClient(app):
                pass
            return await ac.post("/api/token/reset")   # 无 Content-Type 头

    r = asyncio.run(run())
    assert r.status_code == 403
    assert r.json()["error"] == "CSRF_CHECK"
    assert cfg.token == old


def test_token_reset_csrf_cross_site(tmp_path):
    """回环 + JSON 但 Sec-Fetch-Site: cross-site → 403。"""
    app, cfg = _app(tmp_path / "t.db")

    async def run():
        async with _loopback_client(app) as ac:
            with TestClient(app):
                pass
            return await ac.post("/api/token/reset",
                                 headers={"Content-Type": "application/json",
                                          "Sec-Fetch-Site": "cross-site"},
                                 content="{}")

    r = asyncio.run(run())
    assert r.status_code == 403 and r.json()["error"] == "CSRF_CHECK"


def test_state_includes_sitting_today(tmp_path):
    app, cfg = _app(tmp_path / "t.db")
    with TestClient(app) as c:
        st = c.get("/api/state").json()
        assert set(st["sitting_today"].keys()) == {
            "upright_sec", "slouch_sec", "desk_hunch_sec", "total_sitting_sec",
            "standup_count", "since_ts"}
        # 前端只读 total_sitting_sec：后端直出必须等于三桶之和（口径一致性）
        assert st["sitting_today"]["total_sitting_sec"] == (
            st["sitting_today"]["upright_sec"] + st["sitting_today"]["slouch_sec"]
            + st["sitting_today"]["desk_hunch_sec"])
