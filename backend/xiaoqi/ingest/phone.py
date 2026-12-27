"""手机和手动导入的累计步数，以及手机应用使用时长，按 UTC+8 采集日归档。"""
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

USAGE_HOURS = 24
USAGE_MAX_APPS = 8
USAGE_MAX_HOUR_APPS = 8
USAGE_MAX_LABEL = 100
USAGE_MAX_MINUTES = 24 * 60


def _day(ts: int) -> int:
    return (ts + 28_800_000) // 86_400_000


def _usage_apps(raw: Any, limit: int, max_minutes: int) -> tuple[list[dict] | None, bool]:
    """校验一段应用列表；返回 (清洗后的列表, 是否合法)。None 表示字段缺省。"""
    if raw is None:
        return None, True
    if not isinstance(raw, list) or len(raw) > limit:
        return None, False
    clean: list[dict[str, Any]] = []
    seen: set[str] = set()
    for app in raw:
        if not isinstance(app, dict):
            return None, False
        pkg = app.get("pkg")
        app_minutes = app.get("minutes")
        if (not isinstance(pkg, str) or not pkg.strip() or len(pkg) > 200
                or type(app_minutes) is not int
                or not 0 <= app_minutes <= max_minutes):
            return None, False
        pkg = pkg.strip()
        if pkg in seen:
            return None, False
        seen.add(pkg)
        item: dict[str, Any] = {"pkg": pkg, "minutes": app_minutes}
        label = app.get("label")
        if label is not None:
            if not isinstance(label, str):
                return None, False
            label = label.strip()
            if len(label) > USAGE_MAX_LABEL:
                return None, False
            if label:
                item["label"] = label
        clean.append(item)
    # 协议要求按 minutes 降序；同分钟按包名稳定排序，避免前端每次抖动。
    clean.sort(key=lambda item: (-item["minutes"], item["pkg"]))
    return clean, True


def _usage_from_body(body: dict) -> tuple[dict[str, Any] | None, str | None]:
    """校验手机应用时长（协议 v0.2 的 screen_minutes/top_apps + 本站扩展的
    screen_hourly/hour_apps）。只在新字段出现时才返回使用情况；缺省/null
    保持不回填，不把「没上报」当成 0。"""
    fields: dict[str, Any] = {}

    minutes = body.get("screen_minutes")
    if minutes is not None:
        if type(minutes) is not int or not 0 <= minutes <= USAGE_MAX_MINUTES:
            return None, "screen_minutes"
        fields["screen_minutes"] = minutes

    hourly = body.get("screen_hourly")
    if hourly is not None:
        if (not isinstance(hourly, list) or len(hourly) != USAGE_HOURS
                or any(type(v) is not int or not 0 <= v <= 60 for v in hourly)):
            return None, "screen_hourly"
        fields["screen_hourly"] = list(hourly)

    apps, ok = _usage_apps(body.get("top_apps"), USAGE_MAX_APPS, USAGE_MAX_MINUTES)
    if not ok:
        return None, "top_apps"
    if apps is not None:
        fields["top_apps"] = apps

    hour_apps = body.get("hour_apps")
    if hour_apps is not None:
        if not isinstance(hour_apps, list) or len(hour_apps) != USAGE_HOURS:
            return None, "hour_apps"
        cleaned_hours: list[list[dict]] = []
        for hour_list in hour_apps:
            hour_clean, hour_ok = _usage_apps(hour_list, USAGE_MAX_HOUR_APPS, 60)
            if not hour_ok:
                return None, "hour_apps"
            cleaned_hours.append(hour_clean or [])
        fields["hour_apps"] = cleaned_hours

    usage_source = body.get("usage_source")
    if usage_source is not None:
        if not isinstance(usage_source, str) or usage_source not in ("daily", "events"):
            return None, "usage_source"
        fields["usage_source"] = usage_source

    return (fields or None), None


def _apps_signature(apps: list[dict] | None) -> tuple:
    return tuple((a.get("pkg"), a.get("label"), a.get("minutes")) for a in apps or ())


def _usage_signature(usage: dict[str, Any] | None) -> tuple | None:
    if usage is None:
        return None
    return (
        usage.get("screen_minutes"),
        tuple(usage.get("screen_hourly") or ()),
        _apps_signature(usage.get("top_apps")),
        tuple(_apps_signature(hour) for hour in (usage.get("hour_apps") or ())),
        usage.get("usage_source"),
    )


def _usage_snapshot(usage: dict[str, Any] | None) -> dict[str, Any]:
    """把内部 usage 记录折成 phone 快照里的字段（缺测为 null，不补 0）。"""
    if usage is None:
        return {"screen_minutes": None, "screen_hourly": None,
                "top_apps": None, "hour_apps": None, "usage_source": None,
                "screen_updated_ts": None}
    return {
        "screen_minutes": usage.get("screen_minutes"),
        "screen_hourly": usage.get("screen_hourly"),
        "top_apps": usage.get("top_apps"),
        "hour_apps": usage.get("hour_apps"),
        "usage_source": usage.get("usage_source"),
        "screen_updated_ts": usage.get("updated_ts"),
    }


class PhoneIngest:
    def __init__(self, cfg: Config, hub: Hub) -> None:
        self.cfg = cfg
        self.hub = hub
        self.steps: int | None = None            # 当日累计
        self.updated_ts: int | None = None
        self.source: str | None = None
        self.usage: dict[str, Any] | None = None  # 当日手机应用时长（含逐小时）
        self.store: Store | None = None
        self._recent: OrderedDict[tuple[str, int, int | None], tuple[float, tuple]] = OrderedDict()

    def stale(self) -> bool:
        return self.snapshot()["stale"]

    def _usage_for_day(self, ts: int) -> dict[str, Any] | None:
        if self.usage is None or _day(self.usage["updated_ts"]) != _day(ts):
            return None
        return self.usage

    def snapshot(self) -> dict[str, Any]:
        now = now_ms()
        if self.updated_ts is None or _day(self.updated_ts) != _day(now):
            return {"steps": None, "updated_ts": None, "stale": True,
                    **_usage_snapshot(None)}
        usage = self._usage_for_day(now)
        return {"steps": self.steps, "updated_ts": self.updated_ts,
                "stale": now - self.updated_ts > self.cfg.stale_sec * 1000,
                **_usage_snapshot(usage)}

    @staticmethod
    def _merge_usage(base: dict[str, Any] | None, incoming: dict[str, Any] | None,
                     stamp: int) -> dict[str, Any] | None:
        if incoming is None:
            return base
        if base is not None and _day(base["updated_ts"]) != _day(stamp):
            base = None
        merged = dict(base) if base else {
            "screen_minutes": None, "screen_hourly": None,
            "top_apps": None, "hour_apps": None, "usage_source": None,
            "updated_ts": stamp,
        }
        for key in ("screen_minutes", "screen_hourly", "top_apps", "hour_apps",
                    "usage_source"):
            if incoming.get(key) is not None:
                merged[key] = incoming[key]
        merged["updated_ts"] = stamp
        return merged

    def restore(self, sample: dict[str, Any], ts: int) -> None:
        """启动时恢复今日最后一次手机快照。只回填内存，不重放事件。"""
        self.steps = sample.get("steps")
        self.updated_ts = sample.get("updated_ts") or ts
        if any(sample.get(key) is not None
               for key in ("screen_minutes", "screen_hourly", "top_apps", "hour_apps",
                           "usage_source")):
            self.usage = {
                "screen_minutes": sample.get("screen_minutes"),
                "screen_hourly": sample.get("screen_hourly"),
                "top_apps": sample.get("top_apps"),
                "hour_apps": sample.get("hour_apps"),
                "usage_source": sample.get("usage_source"),
                "updated_ts": sample.get("screen_updated_ts") or self.updated_ts,
            }
        else:
            self.usage = None

    def accept(self, steps: int, ts: int | None, source: str | None,
               device_id: str | None, client_ip: str,
               usage: dict[str, Any] | None = None) -> dict:
        received = now_ms()
        stamp = received if ts is None else ts
        same_day = _day(stamp) == _day(received)
        is_current = same_day and (self.updated_ts is None or stamp >= self.updated_ts)
        # 当前快照沿用当天已有的使用情况（没有新值就保留），补传旧样本只带它自己。
        base_usage = self._usage_for_day(stamp)
        next_usage = self._merge_usage(base_usage, usage, stamp) if is_current else usage
        # 有采集时间的重试可跨其他上报识别。无时间时仅比较该设备当天最近读数。
        key = (device_id or client_ip or "unknown", _day(stamp), ts)
        signature = (steps, _usage_signature(next_usage))
        now = time.monotonic()
        cutoff = now - self.cfg.dedup_window_sec
        while self._recent and next(iter(self._recent.values()))[0] <= cutoff:
            self._recent.popitem(last=False)
        last = self._recent.get(key)
        if last and last[1] == signature:
            return {"ok": True, "deduped": True}

        sample = {"steps": steps, "updated_ts": stamp,
                  "stale": received - stamp > self.cfg.stale_sec * 1000,
                  **_usage_snapshot(next_usage)}
        event = {"type": "state", "v": PROTOCOL_VERSION, "ts": stamp,
                 "received_ts": received, "phone": sample}
        # 路由在事件循环中串行执行。提交成功后才更新去重缓存、快照和 WS。
        if self.store is not None:
            self.store.write_event(event)
        self._recent[key] = (now, signature)
        self._recent.move_to_end(key)
        if is_current:
            self.steps, self.updated_ts, self.source = steps, stamp, source
            if next_usage is not None:
                self.usage = next_usage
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
        usage, bad_field = _usage_from_body(body)
        if bad_field is not None:
            return JSONResponse({"ok": False, "error": "INVALID_FIELD", "field": bad_field}, 400)
        try:
            return ingest.accept(
                steps=steps, ts=ts, source=body.get("source"), device_id=device,
                client_ip=request.client.host if request.client else "",
                usage=usage,
            )
        except sqlite3.Error:
            logging.getLogger(__name__).exception("步数写入失败")
            return JSONResponse({"ok": False, "error": "STORAGE_FAILED"}, 503)

    return router
