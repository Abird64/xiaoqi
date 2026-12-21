"""答辩用合成记录。调用方必须提供刚创建的临时目录。"""
from pathlib import Path

from .store.db import Store


def demo_database(directory: Path, now: int) -> Path:
    path = directory / "classroom.db"
    if path.exists():
        raise FileExistsError(path)
    store = Store(path)
    try:
        for offset, steps in enumerate([1680, 6150, 6200, 2680, 3250, 3620, 2050]):
            ts = now - offset * 86400000
            store.write_event({
                "v": 1, "type": "state", "ts": ts,
                "phone": {"steps": steps, "updated_ts": ts, "stale": offset > 0},
            })
    finally:
        store.close()
    return path
