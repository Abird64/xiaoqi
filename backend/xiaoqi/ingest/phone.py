"""手机和手动导入的累计步数，按 UTC+8 采集日归档。"""
from __future__ import annotations

from collections import OrderedDict
import logging
import sqlite3
import time
from typing import Any

from fastapi import APIRouter, Header, Request
from fastapi.responses import JSONResponse

from ..config import Config
from ..hub import Hub, PROTOCOL_VERSION, now_ms
from ..store.db import Store
from .drink import DrinkIngest


def _day(ts: int) -> int:
    return (ts + 28_800_000) // 86_400_000


class PhoneIngest:
    def __init__(self, cfg: Config, hub: Hub) -> None:
        self.cfg = cfg
        self.hub = hub
        self.steps: int | None = None            # 当日累计
        self.updated_ts: int | None = None
        self.source: str | None = None
        self.store: Store | None = None
        self._recent: OrderedDict[tuple[str, int, int | None], tuple[float, int]] = OrderedDict()

    def stale(self) -> bool:
        return self.snapshot()["stale"]

    def snapshot(self) -> dict[str, Any]:
        now = now_ms()
        if self.updated_ts is None or _day(self.updated_ts) != _day(now):
            return {"steps": None, "updated_ts": None, "stale": True}
        return {"steps": self.steps, "updated_ts": self.updated_ts,
                "stale": now - self.updated_ts > self.cfg.stale_sec * 1000}

    def accept(self, steps: int, ts: int | None, source: str | None,
               device_id: str | None, client_ip: str) -> dict:
        received = now_ms()
        stamp = received if ts is None else ts
        # 有采集时间的重试可跨其他上报识别。无时间时仅比较该设备当天最近读数。
        key = (device_id or client_ip or "unknown", _day(stamp), ts)
        now = time.monotonic()
        cutoff = now - self.cfg.dedup_window_sec
        while self._recent and next(iter(self._recent.values()))[0] <= cutoff:
            self._recent.popitem(last=False)
        last = self._recent.get(key)
        if last and last[1] == steps:
            return {"ok": True, "deduped": True}

        sample = {"steps": steps, "updated_ts": stamp,
                  "stale": received - stamp > self.cfg.stale_sec * 1000}
        event = {"type": "state", "v": PROTOCOL_VERSION, "ts": stamp,
                 "received_ts": received, "phone": sample}
        # 路由在事件循环中串行执行。提交成功后才更新去重缓存、快照和 WS。
        if self.store is not None:
            self.store.write_event(event)
        self._recent[key] = (now, steps)
        self._recent.move_to_end(key)
        if _day(stamp) == _day(received) and (self.updated_ts is None or stamp >= self.updated_ts):
            self.steps, self.updated_ts, self.source = steps, stamp, source
        else:
            # 补传只通知盆栽刷新历史，禁止覆盖实时步数。
            event = {"type": "state", "phone_history_changed": True}
        self.hub.publish_threadsafe(event, persisted=self.store is not None)
        return {"ok": True, "deduped": False}


def build_router(cfg: Config, hub: Hub, ingest: PhoneIngest,
                 drinks: DrinkIngest | None = None) -> APIRouter:
    router = APIRouter()

    # 喝水计数上行（协议 v0.2 增 1，UC-03）：X-Xiaoqi-Token 同 health；
    # drinks=None 时端点不注册（老测试不传也不破）。
    if drinks is not None:
        @router.post("/api/ingest/drink")
        async def ingest_drink(request: Request,
                               x_xiaoqi_token: str | None = Header(default=None)):
            if x_xiaoqi_token != cfg.token:
                return JSONResponse(status_code=401,
                                     content={"ok": False, "error": "BAD_TOKEN"})
            try:
                body = await request.json()
            except ValueError:
                body = None
            if not isinstance(body, dict):
                return JSONResponse({"ok": False, "error": "INVALID_FIELD", "field": "body"}, 400)
            ml = body.get("ml")
            if ml is not None and (type(ml) is not int or not 50 <= ml <= 1500):
                return JSONResponse({"ok": False, "error": "INVALID_FIELD", "field": "ml"}, 400)
            if "device_id" in body and not isinstance(body["device_id"], str):
                return JSONResponse({"ok": False, "error": "INVALID_FIELD", "field": "device_id"}, 400)
            ts = body.get("ts")
            if ts is not None and (type(ts) is not int or not 0 < ts < 2**63):
                return JSONResponse(status_code=400, content={
                    "ok": False, "error": "INVALID_FIELD", "field": "ts"})
            return drinks.accept(
                ts=ts, device_id=body.get("device_id"), ml=ml,
                client_ip=request.client.host if request.client else "",
            )

        @router.post("/api/ingest/drink/undo")
        async def undo_drink(request: Request, x_xiaoqi_token: str | None = Header(default=None)):
            if x_xiaoqi_token != cfg.token:
                return JSONResponse({"ok": False, "error": "BAD_TOKEN"}, 401)
            try:
                body = await request.json()
            except ValueError:
                body = None
            entry = body.get("undo_id") if isinstance(body, dict) else None
            if type(entry) is not int or entry < 1:
                return JSONResponse({"ok": False, "error": "INVALID_FIELD", "field": "undo_id"}, 400)
            snap = drinks.undo(entry)
            if snap is None:
                return JSONResponse({"ok": False, "error": "DRINK_CHANGED", "drink": drinks.snapshot()}, 409)
            return {"ok": True, "drink": snap}

    @router.post("/api/ingest/health")
    async def ingest_health(request: Request,
                            x_xiaoqi_token: str | None = Header(default=None)):
        if x_xiaoqi_token != cfg.token:
            return JSONResponse(status_code=401,
                                 content={"ok": False, "error": "BAD_TOKEN"})
        try:
            body = await request.json()
        except ValueError:
            body = None
        if not isinstance(body, dict):
            return JSONResponse({"ok": False, "error": "INVALID_FIELD", "field": "body"}, 400)
        steps, ts = body.get("steps"), body.get("ts")
        device = body.get("device_id")
        for field, valid in (
            ("steps", type(steps) is int and 0 <= steps < 2**63),
            ("ts", ts is None or (type(ts) is int and 0 < ts <= now_ms())),
            ("device_id", device is None or isinstance(device, str)),
        ):
            if not valid:
                return JSONResponse({"ok": False, "error": "INVALID_FIELD", "field": field}, 400)
        try:
            return ingest.accept(
                steps=steps, ts=ts, source=body.get("source"), device_id=device,
                client_ip=request.client.host if request.client else "",
            )
        except sqlite3.Error:
            logging.getLogger(__name__).exception("步数写入失败")
            return JSONResponse({"ok": False, "error": "STORAGE_FAILED"}, 503)

    return router
