"""答辩用合成记录。调用方必须提供刚创建的临时目录。"""
from pathlib import Path
import time

from .store.db import Store

# 演示用的手机应用时长：夜间低、白天高，最后一项按当前小时截断。
_DEMO_HOURLY = [2, 0, 0, 0, 0, 4, 8, 16, 25, 30, 21, 18,
                26, 23, 19, 17, 15, 13, 10, 7, 5, 3, 1, 0]
# 每小时的分钟按固定权重分给几个应用；最后一个应用拿余数，保证小时总量对得上。
_DEMO_APP_MIX = [
    ("com.tencent.mm", "微信", 0.38),
    ("com.zhihu.android", "知乎", 0.22),
    ("com.ss.android.ugc.aweme", "抖音", 0.13),
    ("tv.danmaku.bili", "哔哩哔哩", 0.09),
    ("com.xingin.xhs", "小红书", 0.06),
    ("com.netease.cloudmusic", "网易云音乐", 0.05),
    ("com.tencent.mobileqq", "QQ", 0.04),
    ("com.android.chrome", "Chrome", 0.03),
]


def _usage_for(now: int) -> dict:
    hour = time.gmtime(now / 1000 + 8 * 3600).tm_hour
    hourly = [value if h <= hour else 0 for h, value in enumerate(_DEMO_HOURLY)]
    hour_apps = []
    totals: dict[str, int] = {}
    labels: dict[str, str] = {}
    for minutes in hourly:
        apps = []
        cumulative = 0.0
        previous = 0
        for index, (pkg, label, share) in enumerate(_DEMO_APP_MIX):
            cumulative += share
            if index == len(_DEMO_APP_MIX) - 1:
                target = minutes
            else:
                target = round(minutes * cumulative)
            app_minutes = target - previous
            previous = target
            if app_minutes <= 0:
                continue
            apps.append({"pkg": pkg, "label": label, "minutes": app_minutes})
            totals[pkg] = totals.get(pkg, 0) + app_minutes
            labels[pkg] = label
        hour_apps.append(apps)
    top_apps = [
        {"pkg": pkg, "label": labels[pkg], "minutes": minutes}
        for pkg, minutes in sorted(totals.items(), key=lambda item: (-item[1], item[0]))[:8]
    ]
    return {
        "screen_minutes": sum(hourly),
        "screen_hourly": hourly,
        "top_apps": top_apps,
        "hour_apps": hour_apps,
        "usage_source": "daily",
        "screen_updated_ts": now,
    }


def demo_database(directory: Path, now: int) -> Path:
    path = directory / "classroom.db"
    if path.exists():
        raise FileExistsError(path)
    store = Store(path)
    try:
        for offset, steps in enumerate([1680, 6150, 6200, 2680, 3250, 3620, 2050]):
            ts = now - offset * 86400000
            phone = {"steps": steps, "updated_ts": ts, "stale": offset > 0}
            if offset == 0:
                phone.update(_usage_for(now))
            store.write_event({
                "v": 1, "type": "state", "ts": ts, "phone": phone,
            })
    finally:
        store.close()
    return path
