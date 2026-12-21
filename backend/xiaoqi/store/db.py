"""SQLite 持久化：状态事件与步数（M2-3/M2-6 要的原始数据，人机课报告靠它）。"""
from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path

from ..hub import now_ms

# 协议 §4.1 samples 收纳的事件类型（error / reminder 不是样本）
SAMPLE_KINDS = ("state", "behavior", "phone")

SCHEMA = """
CREATE TABLE IF NOT EXISTS events (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts        INTEGER NOT NULL,
  kind      TEXT    NOT NULL,
  state     TEXT,
  confidence REAL,
  metrics   TEXT,
  payload   TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
CREATE TABLE IF NOT EXISTS daily_drinks (
  day TEXT PRIMARY KEY,
  cups INTEGER NOT NULL,
  last_ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS drink_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  previous_ts INTEGER,
  ml INTEGER
);
CREATE INDEX IF NOT EXISTS idx_drink_entries_day ON drink_entries(day);
CREATE TABLE IF NOT EXISTS preferences (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS steps (
  day   TEXT PRIMARY KEY,
  steps INTEGER NOT NULL,
  ts    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_kind ON events(kind);
CREATE INDEX IF NOT EXISTS idx_events_kind_ts ON events(kind,ts);
"""


class Store:
    def __init__(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._lock = threading.Lock()
        with self._lock:
            self._conn.executescript(SCHEMA)
            self._conn.commit()

    def drink_snapshot(self, day: str) -> tuple[int, int | None]:
        with self._lock:
            row = self._conn.execute(
                "SELECT cups,last_ts FROM daily_drinks WHERE day=?", (day,)
            ).fetchone()
        return row or (0, None)

    def _drink_details(self, day: str) -> dict:
        row = self._conn.execute(
            "SELECT cups,last_ts FROM daily_drinks WHERE day=?", (day,)
        ).fetchone()
        if row is None:
            return {"count_today": 0, "last_ts": None}
        entry, known, total = self._conn.execute(
            "SELECT max(id),count(ml),sum(ml) FROM drink_entries WHERE day=?", (day,)
        ).fetchone()
        return {"count_today": row[0], "last_ts": row[1], "undo_id": entry,
                "known_cups": known, "total_ml": total}

    def drink_details(self, day: str) -> dict:
        with self._lock:
            return self._drink_details(day)

    def record_drink(self, day: str, ts: int, ml: int | None = None) -> dict:
        with self._lock, self._conn:
            # 旧库仅有每日汇总。保留旧时间供撤销恢复，绝不反推旧杯量。
            self._conn.execute(
                "INSERT INTO drink_entries(day,previous_ts,ml) VALUES "
                "(?,(SELECT last_ts FROM daily_drinks WHERE day=?),?)", (day, day, ml))
            self._conn.execute(
                "INSERT INTO daily_drinks VALUES (?,1,?) ON CONFLICT(day) DO UPDATE "
                "SET cups=cups+1,last_ts=excluded.last_ts", (day, ts))
            return self._drink_details(day)

    def undo_drink(self, day: str, entry: int) -> dict | None:
        with self._lock, self._conn:
            row = self._conn.execute(
                "SELECT id,previous_ts FROM drink_entries WHERE day=? ORDER BY id DESC LIMIT 1",
                (day,)).fetchone()
            if not row or row[0] != entry:
                return None
            self._conn.execute("DELETE FROM drink_entries WHERE id=?", (entry,))
            if row[1] is None:
                self._conn.execute("DELETE FROM daily_drinks WHERE day=?", (day,))
            else:
                self._conn.execute("UPDATE daily_drinks SET cups=cups-1,last_ts=? WHERE day=?",
                                   (row[1], day))
            return self._drink_details(day)

    def check_samples(self, start: int, end: int) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT payload FROM events WHERE kind='sitting' AND ts BETWEEN ? AND ? "
                "ORDER BY ts,id", (start, end)).fetchall()
        return [json.loads(row[0]).get("sitting") or {} for row in rows]

    def daily_history(self, now: int) -> list[dict]:
        """东八区七个自然日。按事件时间取每日末次步数，抽检只统计独立 sitting 帧。"""
        day_ms, offset = 86400000, 28800000
        start = (now + offset) // day_ms * day_ms - offset
        days = []
        with self._lock:
            for i in range(7):
                lo = start - i * day_ms
                hi = min(now, lo + day_ms - 1)
                day = time.strftime("%Y-%m-%d", time.gmtime((lo + offset) / 1000))
                steps = self._conn.execute(
                    "SELECT payload FROM events WHERE kind='phone' AND ts BETWEEN ? AND ? "
                    "ORDER BY ts DESC,id DESC LIMIT 1", (lo, hi)).fetchone()
                checks = self._conn.execute(
                    "SELECT count(*) FROM events WHERE kind='sitting' AND ts BETWEEN ? AND ?",
                    (lo, hi)).fetchone()[0]
                drink = self._conn.execute(
                    "SELECT cups FROM daily_drinks WHERE day=?", (day,)).fetchone()
                days.append({"day": day,
                             "steps": json.loads(steps[0])["phone"]["steps"] if steps else None,
                             "checks": checks or None, "cups": drink[0] if drink else None})
        return days

    def read_preferences(self) -> dict:
        with self._lock:
            rows = self._conn.execute("SELECT name,value FROM preferences").fetchall()
        return {name: json.loads(value) for name, value in rows}

    def save_preferences(self, changes: dict) -> None:
        with self._lock, self._conn:
            self._conn.executemany(
                "INSERT INTO preferences(name,value) VALUES(?,?) "
                "ON CONFLICT(name) DO UPDATE SET value=excluded.value",
                [(key, json.dumps(value)) for key, value in changes.items()],
            )

    def write_event(self, event: dict) -> None:
        # reminder / drink 的 state 事件不是姿态样本（pose_state=null），落进
        # events 会混进 GET /api/history 的 state 样本——12-15 pi 审核第 14 条。
        # ⚠️ 12-15 pi 二轮 B1：第一版过滤条件 `not (event.get("pose") or {})`
        # 把 PhoneIngest 的 {"type":"state","phone":...}（无 pose）也一刀切了
        # ——POST /api/ingest/health 200、/api/state 正常，但 history/steps/
        # 盆栽 7 天全空，"接口绿 ≠ 落库绿"。改成只跳**既无 pose 又无 phone**
        # 的 state 帧；type:"reminder" 顶层帧依旧跳过。
        if event.get("type") == "reminder" or (
                event.get("type") == "state"
                and not (event.get("pose") or {})
                and not (event.get("phone") or {})):
            return
        pose = event.get("pose") or {}
        with self._lock, self._conn:
            self._conn.execute(
                "INSERT INTO events(ts,kind,state,confidence,metrics,payload)"
                " VALUES(?,?,?,?,?,?)",
                (event.get("ts", now_ms()), event.get("type", ""),
                 pose.get("state"), pose.get("confidence"),
                 json.dumps(pose.get("metrics") or {}, ensure_ascii=False),
                 json.dumps(event, ensure_ascii=False)),
            )
            if event.get("type") == "state" and "phone" in event:
                steps = (event.get("phone") or {}).get("steps")
                if isinstance(steps, int):
                    day = time.strftime("%Y-%m-%d", time.gmtime(event.get("ts", now_ms()) / 1000 + 8 * 3600))
                    self._conn.execute(
                        "INSERT INTO steps(day,steps,ts) VALUES(?,?,?)"
                        " ON CONFLICT(day) DO UPDATE SET steps=excluded.steps,"
                        " ts=excluded.ts WHERE excluded.ts >= steps.ts",
                        (day, steps, event.get("ts", now_ms())),
                    )
                    # 另记一行 kind='phone'，否则 GET /api/history?kind=phone 查不到
                    self._conn.execute(
                        "INSERT INTO events(ts,kind,state,confidence,metrics,payload)"
                        " VALUES(?,?,?,?,?,?)",
                        (event.get("ts", now_ms()), "phone", None, None, "{}",
                         json.dumps(event, ensure_ascii=False)),
                    )

    def query(self, from_ms: int | None, to_ms: int | None,
              kind: str | None = None, limit: int = 5000) -> list[dict]:
        sql = ("SELECT ts,kind,state,confidence,metrics,payload FROM events"
               " WHERE ts >= ? AND ts <= ?")
        args: list = [from_ms or 0, to_ms or now_ms()]
        if kind:
            sql += " AND kind = ?"
            args.append(kind)
        sql += " ORDER BY ts DESC,id DESC LIMIT ?"
        args.append(max(1, min(limit, 20000)))
        with self._lock:
            rows = self._conn.execute(sql, args).fetchall()
        return [
            {"ts": r[0], "kind": r[1], "state": r[2], "confidence": r[3],
             "metrics": json.loads(r[4] or "{}"), "payload": json.loads(r[5] or "{}")}
            for r in rows
        ]

    def query_snapshots(self, from_ms: int | None, to_ms: int | None,
                        kind: str | None = None,
                        limit: int = 5000) -> list[dict]:
        """`GET /api/history` 用：按 `接口协议.md` §4.1 输出 `samples`。

        字段来源（协议 §3.1 的顶层三块）：
          `pose.state`                  → `pose_state`
          `pose.metrics.neck_angle_deg` → `neck_angle_deg`
          `behavior.active_app`         → `behavior_app`
          `behavior.level`              → `behavior_level`
          `phone.steps`                 → `steps`

        去重：带 `phone` 的 `kind='state'` 行跳过（`write_event` 已另存
        `kind='phone'` 行，两处都映射会重复计数）。

        v0.1 **不做时间聚合**：库里姿态 / 行为 / 步数是分开的行
        （`kind` = `state` / `behavior` / `phone`），本方法逐行原样映射、
        缺测填 `null`（协议 §4.1「缺测字段用 `null`」）。
        消费方（M2 报告）按 `ts` 就近合并；「一行完整快照」所需的聚合窗口
        大小属产品决策，未定，故不在此实现。
        """
        sql = ("SELECT ts,kind,state,metrics,payload FROM events"
               " WHERE ts >= ? AND ts <= ?")
        args: list = [from_ms or 0, to_ms or now_ms()]
        if kind:
            sql += " AND kind = ?"            # 本站扩展：按事件类型过滤
            args.append(kind)
        else:
            sql += " AND kind IN (?,?,?)"
            args.extend(SAMPLE_KINDS)
        sql += " ORDER BY ts DESC,id DESC LIMIT ?"    # 先取「最近 N 条」
        args.append(max(1, min(limit, 20000)))
        with self._lock:
            rows = self._conn.execute(sql, args).fetchall()

        samples: list[dict] = []
        for ts, k, state, metrics_txt, payload_txt in rows:
            payload = json.loads(payload_txt or "{}")
            if k == "state" and "phone" in payload:
                # 手机步数事件 write_event 会另存一行 kind='phone'，
                # 这里的 state 行若再映射 steps 会在 samples 里同 ts 重复计数（M2 统计翻倍），跳过。
                continue
            metrics = json.loads(metrics_txt or "{}")
            behavior = payload.get("behavior") or {}
            phone = payload.get("phone") or {}
            is_pose = k == "state"
            samples.append({
                "ts": ts,
                "pose_state": state if is_pose else None,
                "neck_angle_deg": (metrics.get("neck_angle_deg")
                                   if is_pose else None),
                "behavior_app": behavior.get("active_app"),
                "behavior_level": behavior.get("level"),
                "steps": phone.get("steps"),
            })
        samples.reverse()                     # 协议 §4.1：对外按 ts 升序
        return samples

    def close(self) -> None:
        with self._lock:
            self._conn.close()
