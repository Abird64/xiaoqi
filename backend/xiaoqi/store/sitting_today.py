"""坐姿当日统计（UC-04）—— 协议 v0.2 增 3。

口径（review.md 高风险区 + 增补提案声明）：
- 吃**状态机**口径：状态机事件（type:"state" 的 pose.state：切态 + refresh 周期帧）
  落账本累计，抽检（type:"sitting"）不参与（D-016：抽检不进状态机，统计不二次换算）。
- 不含 `away`（起身不算坐姿）；`unknown`/`drinking` 同样不计入坐姿时长。
- 跨天按 UTC+8 墙钟切（同 history 时区红线）：跨零点开新账本，since_ts 重置。
- `standup_count`：away → 非away 的切换次数（真起身回来才算，非away → away 不计）。

事件间隔累计（本笔 ts − 上笔 ts 记到上一态头上），切态帧与 refresh 帧统一处理；
首笔事件只立账（since_ts），不产生时长。
"""
from __future__ import annotations

import threading
import time
from typing import Any

from ..hub import now_ms

# 协议 §4.1 全枚举（feed 里做合法过滤用）与坐姿子集
POSE_STATES_ALL = ("unknown", "upright", "slouch", "desk_hunch", "away", "drinking")
SITTING_STATES = ("upright", "slouch", "desk_hunch")


def _today() -> str:
    return time.strftime("%Y-%m-%d", time.gmtime(time.time() + 8 * 3600))


class SittingToday:
    """当日坐姿时长累计器。线程安全（事件流在事件循环线程上喂）。"""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._day: str = _today()
        self._seconds: dict[str, float] = {s: 0.0 for s in SITTING_STATES}
        self._standup_count: int = 0
        self._since_ts: int | None = None      # 当日第一笔落账事件的时间
        self._last_ts: int | None = None       # 上一笔事件的 ts（算时长差用）
        self._last_state: str | None = None

    def feed(self, event: dict) -> None:
        """喂 hub.publish 的事件流；只认 type=state 的 pose 块。"""
        if event.get("type") != "state":
            return
        pose = event.get("pose") or {}
        state = pose.get("state")
        if state not in POSE_STATES_ALL:
            return
        ts = event.get("ts")
        if not isinstance(ts, int):
            return
        with self._lock:
            day_rolled = self._roll_day(ts)
            # 时长差记到「上一态」头上：本笔 ts − 上笔 ts。
            # 跨零点（day_rolled）时丢弃这段 delta：事件流一停（抽检挂/机器睡眠/
            # 前端断），23:59 的坐姿不能把整段静默记进新账本——12-15 pi 审核
            # 实测过 7200s 空档全记到新一天。_last_state 保留（起身计数依赖它）。
            if not day_rolled and self._last_ts is not None \
                    and self._last_state is not None:
                delta = max(0, (ts - self._last_ts) / 1000.0)
                if self._last_state in SITTING_STATES:
                    self._seconds[self._last_state] += delta
            if self._since_ts is None:
                self._since_ts = ts
            # 起身计数：上一态 away、本态回来了（away→away 不算）
            if self._last_state == "away" and state != "away":
                self._standup_count += 1
            self._last_ts = ts
            self._last_state = state

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            # snapshot 也会撞零点（GET /api/state 在开屏/校准卡时调）——
            # 12-15 pi 二轮 M1：这里 roll 后必须清 _last_ts，否则下一帧 feed
            # 的 day_rolled=False，仍用昨天的 _last_ts 算 delta，7200s 空档
            # 全记进新一天。起身计数只看 _last_state，不受影响。
            if self._roll_day():
                self._last_ts = None
            # total_sitting_sec 由后端直出（12-15 pi 审核第 15 条：review.md
            # 对展示层二次加工有红线——前端只做格式化，不做三桶加和）。
            # 三个既有桶保留不动（只增不改）。
            total = sum(self._seconds[s] for s in SITTING_STATES)
            return {
                "upright_sec": round(self._seconds["upright"]),
                "slouch_sec": round(self._seconds["slouch"]),
                "desk_hunch_sec": round(self._seconds["desk_hunch"]),
                "total_sitting_sec": round(total),
                "standup_count": self._standup_count,
                "since_ts": self._since_ts,
            }

    def _roll_day(self, ts: int | None = None) -> bool:
        """跨零点开新账本。调用方须已持锁。返回是否发生了日切。

        只清数字（秒数桶/起身数/since_ts），**不清** _last_state/_last_ts——
        人的物理状态不因日切失忆：23:59 离开、00:01 回来，这次「回来」
        仍算今天第一次起身（standup +1）。跨零点那段 delta 由调用方丢弃。
        """
        if _today() != self._day:
            self._day = _today()
            self._seconds = {s: 0.0 for s in SITTING_STATES}
            self._standup_count = 0
            self._since_ts = ts
            return True
        return False
