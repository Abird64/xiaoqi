"""喝水计数上行（UC-03）—— 协议 v0.2 增 1/增 2。

口径（接口协议-增补提案-v0.2.md，前端点水杯 → POST → 落库 → state 下发）：
- 幂等：60s 窗口内同 device_id 重复 → deduped（沿用 phone 规则 1）
- 当日次数：UTC+8 墙钟切天（同 history 时区红线）
- drinking 状态机枚举（协议 §4.1）保留可选态语义：本计数**不**改姿态状态
  （D-016：抽检/手动标记都不进状态机，前端伙伴动画自己放「举杯」）。
"""
from __future__ import annotations

import threading
import time
from collections import OrderedDict
from typing import Any

from ..hub import Hub, now_ms

def _today() -> str:
    return time.strftime("%Y-%m-%d", time.gmtime(time.time() + 8 * 3600))


class DrinkIngest:
    """当日喝水次数计数器。线程安全（HTTP handler 与抽检线程都可能碰）。

    on_accepted 回调：POST 成功（含 deduped）后调用——ReminderEngine 用它
    解除喝水提醒的已提醒态，下一次到阈值才会再触发（UC-05 闭环）。
    """

    def __init__(self, hub: Hub, dedup_window_sec: int = 60,
                 on_accepted=None) -> None:
        self.hub = hub
        self.dedup_window_sec = dedup_window_sec
        self.on_accepted = on_accepted
        self._lock = threading.Lock()
        # 幂等表按 (账本日, 设备) 增长且永不清理——12-15 pi 审核第 12 条：
        # 天级 key 无上限。LRU 保底：只保留最近 MAX_DEVICES 台设备（课程演示
        # 口径几台手机 + 一个前端，64 远超需要；真溢出也只是最旧设备重新
        # 拿到一次幂等豁免，无统计危害）。
        self._last_by_device: OrderedDict[tuple[str, str], float] = OrderedDict()
        self.MAX_DEVICES = 64
        self._day: str = _today()
        self.count_today: int = 0
        self.last_ts: int | None = None

        self._store = None
        self._details = {}
        self._entry_devices = {}

    def attach_store(self, store) -> None:
        with self._lock:
            self._store = store
            self._day = _today()
            self._restore(store.drink_details(self._day))

    def _restore(self, snap: dict) -> None:
        self.count_today = snap["count_today"]
        self.last_ts = snap["last_ts"]
        self._details = snap

    def _snapshot(self) -> dict:
        return {**self._details, "count_today": self.count_today, "last_ts": self.last_ts}

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            self._roll_day()
            return self._snapshot()

    def undo(self, entry: int) -> dict | None:
        with self._lock:
            self._roll_day()
            snap = self._store.undo_drink(self._day, entry) if self._store else None
            if snap is None:
                return None
            self._restore(snap)
            key = self._entry_devices.pop(entry, None)
            self._last_by_device.pop(key, None)
        self.hub.publish_threadsafe({"type": "state", "drink": snap})
        return snap

    def accept(self, ts: int | None, device_id: str | None, client_ip: str,
               ml: int | None = None) -> dict:
        now_mono = time.monotonic()
        dev = device_id or client_ip or "unknown"
        with self._lock:
            self._roll_day()
            # 1) 幂等：窗口内同设备重复 → deduped（响应仍 ok，计数不动）。
            #    键带账本日：昨天的标记不拦今天的杯（23:59 一杯 + 00:01 一杯
            #    必须算今天第 1 杯，不能被跨零点幂等吞掉）。
            key = (self._day, dev)
            last = self._last_by_device.get(key)
            if last is not None:
                self._last_by_device.move_to_end(key)   # LRU：刚碰过的挪到队尾
            if last is not None and (now_mono - last) < self.dedup_window_sec:
                if self.on_accepted is not None:
                    try:
                        self.on_accepted()
                    except Exception:
                        pass
                return {"ok": True, "deduped": True,
                        "count_today": self.count_today, "drink": self._snapshot()}
            # 事务成功后再更新内存及幂等窗口，写入失败允许立即重试。
            stamp = ts or now_ms()
            if self._store:
                self._restore(self._store.record_drink(self._day, stamp, ml))
                self._entry_devices[self._details["undo_id"]] = key
            else:
                self.count_today += 1
                self.last_ts = stamp
            self._last_by_device[key] = now_mono
            if len(self._last_by_device) > self.MAX_DEVICES:
                self._last_by_device.popitem(last=False)   # 淘汰最久未用

            snap = self._snapshot()

        self.hub.publish_threadsafe({"type": "state", "drink": snap})
        if self.on_accepted is not None:
            try:
                self.on_accepted()
            except Exception:
                pass
        return {"ok": True, "deduped": False, "count_today": snap["count_today"],
                "reset_reminder": True, **({"drink": snap} if self._store else {})}

    def _roll_day(self) -> None:
        """跨零点开新账本（UTC+8 墙钟）。调用方须已持锁。"""
        today = _today()
        if today != self._day:
            self._day = today
            self._details = {}
            self._entry_devices.clear()
            self.count_today = 0
            self.last_ts = None
