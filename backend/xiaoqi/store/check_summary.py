"""坐姿抽检（sitting）结果汇总：纯函数，无副作用、无 IO。

输入为当天（UTC+8）按 ``ts`` 升序排列的独立抽检结果字典，每项包含：

- ``ts``    毫秒时间戳
- ``state`` 姿态枚举：``normal`` / ``abnormal`` / ``unknown``（无人）
- ``ok``    抽检是否成功执行
- ``error`` 失败原因，成功时为 ``None``

只有 ``ok`` 为真、``state`` 属于 ``normal`` / ``abnormal``、且时间戳可用的样本
才算“有效”。无效样本（抽检失败、无人、缺少时间戳）不计入任何统计，并且会中断
“连续异常”的连续计数。

输出结构::

    {
        "valid": int,           # 有效样本数
        "normal": int,          # 其中状态为 normal 的数量
        "normal_pct": int|None, # 正常占比（整数百分比，四舍五入），无有效样本时为 None
        "streak": int,          # 末尾连续 abnormal 的数量
        "last_ts": int|None,    # 最近一个有效样本的时间戳（毫秒）
        "hours": [              # 仅含有有效样本的小时，按小时升序
            {"hour": int, "valid": int, "normal": int, "normal_pct": int},
            ...
        ],
    }
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

__all__ = ["summarize_checks"]

NORMAL = "normal"
ABNORMAL = "abnormal"
VALID_STATES = (NORMAL, ABNORMAL)

_HOUR_MS = 60 * 60 * 1000
_OFFSET_MS = 8 * _HOUR_MS


def _is_valid(sample: Mapping[str, Any]) -> bool:
    """样本是否计入统计：抽检成功 + 状态明确 + 时间戳可用。"""
    ts = sample.get("ts")
    if isinstance(ts, bool) or not isinstance(ts, (int, float)):
        return False
    return sample.get("ok") is True and not sample.get("error") and sample.get("state") in VALID_STATES


def _hour_of(ts_ms: int) -> int:
    """毫秒时间戳对应的 UTC+8 小时（0-23）。"""
    return ((ts_ms + _OFFSET_MS) // _HOUR_MS) % 24


def _normal_pct(normal: int, valid: int) -> int | None:
    """正常占比（整数百分比，四舍五入）；valid 为 0 时返回 None。"""
    if valid <= 0:
        return None
    return (normal * 200 + valid) // (2 * valid)


def summarize_checks(samples: Iterable[Mapping[str, Any]] | None) -> dict[str, Any]:
    """汇总一天的独立坐姿抽检结果。

    ``samples`` 需按 ``ts`` 升序排列。``None`` 视为空列表。
    """
    items = list(samples or [])

    valid = 0
    normal = 0
    last_ts: int | None = None
    # hour -> [有效数, 正常数]
    buckets: dict[int, list[int]] = {}

    for sample in items:
        if not _is_valid(sample):
            continue
        ts = int(sample["ts"])
        state = sample["state"]
        valid += 1
        if state == NORMAL:
            normal += 1
        if last_ts is None or ts > last_ts:
            last_ts = ts
        bucket = buckets.setdefault(_hour_of(ts), [0, 0])
        bucket[0] += 1
        if state == NORMAL:
            bucket[1] += 1

    # 尾部连续异常数：遇到任何非有效样本或 normal 即中断
    streak = 0
    for sample in reversed(items):
        if not _is_valid(sample):
            break
        if sample["state"] != ABNORMAL:
            break
        streak += 1

    hours = [
        {
            "hour": hour,
            "valid": bucket[0],
            "normal": bucket[1],
            "normal_pct": _normal_pct(bucket[1], bucket[0]),
        }
        for hour, bucket in sorted(buckets.items())
    ]

    return {
        "valid": valid,
        "normal": normal,
        "normal_pct": _normal_pct(normal, valid),
        "streak": streak,
        "last_ts": last_ts,
        "hours": hours,
    }
