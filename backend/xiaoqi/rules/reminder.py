"""提醒引擎（UC-05 / BR-06 / BR-13）—— 协议 v0.2 增 4 的后端消费链。

背景：water_sec / standup_sec 此前只有 config 读取，**零消费者**（hub 的
"reminder" 快照槽一直空着）。本模块补上真链路：
- 每 REFRESH 秒轮询：距上次喝水 / 上次起身超过阈值 → publish reminder 事件
- 静默时段（quiet_hours）内**只抑制声音提醒**：视觉照常（BR-06）——实现为
  reminder 事件带 quiet=True，前端据此决定是否响铃
- POST /api/settings 改 cfg 字段即生效（BR-13）：引擎每轮直接读 cfg 共享对象
- 喝水重置源：DrinkIngest.last_ts（点水杯真链路写入）；起身重置源：状态机
  away 事件（SittingToday 已消费，这里看 hub 快照 pose.state == "away"）

触发即发（到阈值那刻发一次，之后进入已提醒态）；状态回落后解除，可再次触发。
"""
from __future__ import annotations

import logging
import threading
import time
from typing import Any

from ..config import Config
from ..hub import Hub
from ..ingest.drink import DrinkIngest

log = logging.getLogger("xiaoqi.reminder")


def _in_quiet_hours(qh: dict | None, now: time.struct_time | None = None) -> bool:
    """quiet_hours {"from":"22:00","to":"07:00"}；跨零点区间也算（22:00→07:00）。

    from/to 缺失或非法 → 不静默。HH:MM 24h 制。
    """
    if not qh:
        return False
    try:
        h_from, m_from = (int(x) for x in str(qh.get("from", "")).split(":"))
        h_to, m_to = (int(x) for x in str(qh.get("to", "")).split(":"))
        assert 0 <= h_from < 24 and 0 <= m_from < 60 and 0 <= h_to < 24 and 0 <= m_to < 60
    except (ValueError, AssertionError):
        return False
    t = now or time.localtime()
    cur = t.tm_hour * 60 + t.tm_min
    a = h_from * 60 + m_from
    b = h_to * 60 + m_to
    if a == b:
        return False                     # 零长度区间 = 不静默
    if a < b:
        return a <= cur < b
    return cur >= a or cur < b           # 跨零点


class ReminderEngine(threading.Thread):
    """喝水/起身提醒轮询线程（daemon）。"""

    def __init__(self, cfg: Config, hub: Hub, drinks: DrinkIngest,
                 poll_sec: float = 5.0, *, timed_breaks: bool = False) -> None:
        super().__init__(daemon=True, name="xiaoqi-reminder")
        self.cfg = cfg
        self.hub = hub
        self.drinks = drinks
        self.poll_sec = poll_sec
        self.timed_breaks = timed_breaks
        self._break_start: float | None = None
        self._stop_event = threading.Event()
        self._water_reminded = False     # 本轮（上次重置以来）已提醒过喝水
        self._standup_reminded = False

    def stop(self) -> None:
        self._stop_event.set()

    # ---------- 判定（独立方法便于单测，不碰线程） ----------

    def _drink_due(self) -> bool:
        """距上次喝水超阈值。从未喝过（last_ts None）→ 以引擎启动时刻起算——
        「忘了喝水」正是提醒要服务的场景，后端重启后满 interval 同样要提醒。"""
        interval = self.cfg.water_sec
        last = self.drinks.last_ts
        if last is None:
            last = self._started_ms
        return (time.time() * 1000 - last) >= interval * 1000

    _started_ms: float = 0.0

    def _standup_due(self, pose_state: str | None) -> bool:
        """当前是坐姿且久坐超阈值。away 期间不算坐。"""
        if pose_state not in ("upright", "slouch", "desk_hunch"):
            return False
        return self._since_standup_sec() >= self.cfg.standup_sec

    def _since_standup_sec(self) -> float:
        # 起身计时基准：SittingToday.since_ts（当日首笔状态事件）起算太粗；
        # 精确基准 = 上次 away → 回来的时刻。这里用 SittingToday 没有的信息，
        # 引擎自己观察：pose.state 离开坐姿集合即记 now。
        if self._last_sitting_ts is None:
            return 0.0
        return time.time() - self._last_sitting_ts

    _last_sitting_ts: float | None = None

    def evaluate(self, pose_state: str | None) -> list[dict[str, Any]]:
        """按当前配置与状态产 reminder 事件列表（0~2 条）。"""
        out = []
        quiet = _in_quiet_hours(self.cfg.quiet_hours)

        if pose_state in ("upright", "slouch", "desk_hunch"):
            if self._last_sitting_ts is None:
                self._last_sitting_ts = time.time()
        else:
            self._last_sitting_ts = None
            self._standup_reminded = False   # 人离开座位：起身提醒解除

        # kind 枚举用冻结协议 §3.3 的 water/standup（不是内部叫法 drink）——
        # 12-15 pi 审核抓过这条裂缝：后端 kind:"drink" 前端 REMINDER_TEXT 只有
        # water，帧到了界面不认。quiet/interval_min 是 v0.2 新增字段（只增不改）。
        if not self._water_reminded and self._drink_due():
            self._water_reminded = True
            out.append({"kind": "water", "quiet": quiet,
                        "interval_min": round(self.cfg.water_sec / 60)})
        # 真机仅有离散抽检。只按房间连接时间提醒，不写入坐姿账本。
        if self.timed_breaks:
            now = time.monotonic()
            if not self.hub.client_count:
                self._break_start = None
            elif self._break_start is None:
                self._break_start = now
            elif now - self._break_start >= self.cfg.standup_sec:
                self._break_start = now
                out.append({"kind": "standup", "quiet": quiet, "basis": "timer",
                            "interval_min": round(self.cfg.standup_sec / 60)})
        elif not self._standup_reminded and self._standup_due(pose_state):
            self._standup_reminded = True
            out.append({"kind": "standup", "quiet": quiet,
                        "interval_min": round(self.cfg.standup_sec / 60)})
        return out

    def reset_water(self) -> None:
        """喝水后解除喝水提醒（DrinkIngest.accept 成功时调）。"""
        self._water_reminded = False

    # ---------- 线程主循环 ----------

    def run(self) -> None:
        self._started_ms = time.time() * 1000
        log.info("提醒引擎启动（water %ss / standup %ss / quiet %s）",
                 self.cfg.water_sec, self.cfg.standup_sec, self.cfg.quiet_hours)
        while not self._stop_event.is_set():
            try:
                pose_state = (self.hub.snapshot() or {}).get("pose", {}).get("state")
                for ev in self.evaluate(pose_state):
                    # 冻结协议 §3.3：提醒是独立顶层帧 type:"reminder"（12-15 pi
                    # 审核：此前裹进 type:"state" 前端 live.js 不分发，链路全断）。
                    # quiet/interval_min 为 v0.2 新增字段。
                    # 12-15 pi 二轮 M2：不再塞冗余 "reminder" 子对象——hub 快照
                    # 会收 key，触发后新连接的 hello 带 reminder（帧级字段不该
                    # 进快照）。顶层 kind/quiet/interval_min 已是完整信息。
                    self.hub.publish_threadsafe({"type": "reminder", **ev})
                    log.info("提醒触发：%s（quiet=%s）", ev["kind"], ev["quiet"])
            except Exception:
                log.exception("提醒引擎轮询失败")
            self._stop_event.wait(self.poll_sec)
        log.info("提醒引擎已停止")
