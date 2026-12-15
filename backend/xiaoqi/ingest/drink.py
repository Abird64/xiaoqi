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
from typing import Any

from ..hub import Hub, now_ms

# UTC+8 墙钟日切：本地时间已是 +8（部署机在中国），直接 strftime；
# 若未来跨时区部署，这里改成 datetime.timezone(timedelta(hours=8)) 显式换算。
def _today() -> str:
    return time.strftime("%Y-%m-%d")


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
        self._day: str = _today()
        self.count_today: int = 0
        self.last_ts: int | None = None
        self._last_by_device: dict[str, float] = {}   # device_id → 上次接收时刻

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            self._roll_day()
            snap = {
                "count_today": self.count_today,
                "last_ts": self.last_ts,
            }
        return snap

    def accept(self, ts: int | None, device_id: str | None, client_ip: str) -> dict:
        now_mono = time.monotonic()
        dev = device_id or client_ip or "unknown"
        with self._lock:
            self._roll_day()
            # 1) 幂等：窗口内同设备重复 → deduped（响应仍 ok，计数不动）。
            #    键带账本日：昨天的标记不拦今天的杯（23:59 一杯 + 00:01 一杯
            #    必须算今天第 1 杯，不能被跨零点幂等吞掉）。
            key = (self._day, dev)
            last = self._last_by_device.get(key)
            if last is not None and (now_mono - last) < self.dedup_window_sec:
                if self.on_accepted is not None:
                    try:
                        self.on_accepted()
                    except Exception:
                        pass
                return {"ok": True, "deduped": True,
                        "count_today": self.count_today}
            self._last_by_device[key] = now_mono

            self.count_today += 1
            self.last_ts = ts or now_ms()
            snap = dict(count_today=self.count_today, last_ts=self.last_ts)

        self.hub.publish_threadsafe({"type": "state", "drink": snap})
        if self.on_accepted is not None:
            try:
                self.on_accepted()
            except Exception:
                pass
        return {"ok": True, "deduped": False, "count_today": snap["count_today"],
                "reset_reminder": True}

    def _roll_day(self) -> None:
        """跨零点开新账本（UTC+8 墙钟）。调用方须已持锁。"""
        today = _today()
        if today != self._day:
            self._day = today
            self.count_today = 0
            self.last_ts = None
