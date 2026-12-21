"""配置加载：config.yaml → 对象。M2-2「改配置不改代码」的载体。"""
from __future__ import annotations

import secrets
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

BACKEND_DIR = Path(__file__).resolve().parents[1]


@dataclass
class Config:
    host: str = "0.0.0.0"
    port: int = 8000
    camera_index: int = 0
    camera_width: int = 640
    camera_height: int = 480
    neck_delta_deg: float = 15.0
    hunch_delta_deg: float = 28.0
    min_confidence: float = 0.55
    absent_sec: float = 1.5
    sample_hz: int = 10
    debounce_default: float = 2.0
    debounce: dict[str, float] = field(default_factory=dict)
    refresh_sec: float = 10.0
    water_sec: int = 1800
    standup_sec: int = 1800
    # ---- 增 4（协议 v0.2）：设置读写可热更的提醒偏好。quiet_hours 跨零点区间
    # 由 ReminderEngine._in_quiet_hours 处理；camera_enabled 只在启动时决定
    # 真机链是否起线程（运行时变化标 pending_restart，不假装热更）。
    quiet_hours: dict | None = None      # {"from":"22:00","to":"07:00"} 或 None
    camera_enabled: bool = True
    token: str = ""
    dedup_window_sec: int = 60
    stale_sec: int = 900
    step_goal: int = 6000
    # ---- 坐姿抽检（2026-11-16：定期拍摄替代实时监测；模型换 Lightweight OpenPose）----
    # 默认关闭：抽检会**独占摄像头并停掉实时链**，干净的 clone 里没有模型权重，
    # 默认开启只会让每次启动都刷一条 ERROR。开发机在 config.yaml 里显式开。
    sitting_enabled: bool = False
    sitting_interval_sec: int = 60
    sitting_camera_index: int = 0
    sitting_lw_repo: str = ""          # 空 = 不启用（模型不可用时抽检线程直接不跑）
    sitting_lw_checkpoint: str = "checkpoints/checkpoint_iter_370000.pth"
    sitting_height_size: int = 256
    sitting_torch_threads: int = 1     # 实测多线程反而更慢（depthwise conv + 宿主争抢）
    sitting_head_pitch_deg: float = 58.0    # 绝对阈值粗判，M2 换成相对基线
    sitting_torso_lean_deg: float = 20.0
    sitting_min_visible_kpts: int = 4
    sitting_margin_ratio: float = 0.03      # 距画面边缘小于此比例视为人出画
    # ---- 坐姿判定模型（2026-12-16 接入：67 维特征 MLP，5 种子集成）----
    sitting_posture_model: str = "models/posture_model.pt"   # 相对 backend/
    sitting_posture_threshold: float | None = None            # None = 用 checkpoint 自带阈值
    db_path: Path = BACKEND_DIR / "data" / "xiaoqi.db"
    frontend_dist: Path | None = None

    def debounce_for(self, state: str) -> float:
        return self.debounce.get(state, self.debounce_default)


def _dig(d: dict, *keys: str, default: Any = None) -> Any:
    cur = d
    for k in keys:
        if not isinstance(cur, dict) or k not in cur:
            return default
        cur = cur[k]
    return cur


def load_config(path: str | Path | None = None) -> Config:
    cfg_file = Path(path) if path else BACKEND_DIR / "config.yaml"
    raw: dict = {}
    if cfg_file.exists():
        raw = yaml.safe_load(cfg_file.read_text(encoding="utf-8")) or {}

    c = Config()
    c.host = _dig(raw, "server", "host", default=c.host)
    c.port = int(_dig(raw, "server", "port", default=c.port))
    c.camera_index = int(_dig(raw, "camera", "index", default=c.camera_index))
    c.camera_width = int(_dig(raw, "camera", "width", default=c.camera_width))
    c.camera_height = int(_dig(raw, "camera", "height", default=c.camera_height))

    c.neck_delta_deg = float(_dig(raw, "posture", "neck_delta_deg", default=c.neck_delta_deg))
    c.hunch_delta_deg = float(_dig(raw, "posture", "hunch_delta_deg", default=c.hunch_delta_deg))
    c.min_confidence = float(_dig(raw, "posture", "min_confidence", default=c.min_confidence))
    c.absent_sec = float(_dig(raw, "posture", "absent_sec", default=c.absent_sec))
    c.sample_hz = int(_dig(raw, "posture", "sample_hz", default=c.sample_hz))

    c.debounce_default = float(_dig(raw, "debounce", "default_sec", default=c.debounce_default))
    db_raw = _dig(raw, "debounce", default={}) or {}
    # config.yaml 里的键写成 unknown_sec / away_sec / upright_sec，
    # 而 debounce_for() 用裸状态名（'away'）查表 —— 必须剥掉 _sec 后缀，
    # 否则三档防抖配置全部查不到，一律退回 default_sec（M2-2 也就形同虚设）。
    c.debounce = {k.removesuffix("_sec"): float(v)
                  for k, v in db_raw.items() if k != "default_sec"}

    c.refresh_sec = float(_dig(raw, "refresh_sec", default=c.refresh_sec))
    c.water_sec = int(_dig(raw, "reminder", "water_sec", default=c.water_sec))
    c.standup_sec = int(_dig(raw, "reminder", "standup_sec", default=c.standup_sec))
    qh = _dig(raw, "reminder", "quiet_hours", default=None)
    if isinstance(qh, dict) and qh.get("from") and qh.get("to"):
        c.quiet_hours = {"from": str(qh["from"]), "to": str(qh["to"])}
    c.camera_enabled = bool(_dig(raw, "camera", "enabled", default=c.camera_enabled))
    c.dedup_window_sec = int(_dig(raw, "phone", "dedup_window_sec", default=c.dedup_window_sec))
    c.stale_sec = int(_dig(raw, "phone", "stale_sec", default=c.stale_sec))

    token = _dig(raw, "phone", "token", default="") or ""
    c.token = token or secrets.token_urlsafe(16)

    # ---- 坐姿抽检（2026-11-16）----
    c.sitting_enabled = bool(_dig(raw, "sitting", "enabled", default=c.sitting_enabled))
    c.sitting_interval_sec = int(_dig(raw, "sitting", "interval_sec",
                                      default=c.sitting_interval_sec))
    c.sitting_camera_index = int(_dig(raw, "sitting", "camera_index",
                                      default=c.camera_index))
    c.sitting_height_size = int(_dig(raw, "sitting", "height_size",
                                     default=c.sitting_height_size))
    c.sitting_torch_threads = int(_dig(raw, "sitting", "torch_threads",
                                       default=c.sitting_torch_threads))
    c.sitting_head_pitch_deg = float(_dig(raw, "sitting", "head_pitch_deg",
                                          default=c.sitting_head_pitch_deg))
    c.sitting_torso_lean_deg = float(_dig(raw, "sitting", "torso_lean_deg",
                                          default=c.sitting_torso_lean_deg))
    c.sitting_min_visible_kpts = int(_dig(raw, "sitting", "min_visible_kpts",
                                          default=c.sitting_min_visible_kpts))
    c.sitting_margin_ratio = float(_dig(raw, "sitting", "margin_ratio",
                                        default=c.sitting_margin_ratio))

    repo = _dig(raw, "sitting", "lw_repo", default="") or ""
    if repo:
        p = Path(repo).expanduser()
        if not p.is_absolute():
            # 相对 backend/ 解析，和 storage.path / frontend.dist 保持同一口径
            p = (BACKEND_DIR / p).resolve()
        # 兼容课程组的模型仓布局。只在默认仓库不存在时尝试，始终尊重自定义路径。
        if repo == "../../lightweight-human-pose-estimation.pytorch" and not p.exists():
            bundled = BACKEND_DIR.parent.parent / "xiaoqi-model" / "lw_pose"
            if bundled.is_dir():
                p = bundled
        c.sitting_lw_repo = str(p)
    c.sitting_lw_checkpoint = str(_dig(raw, "sitting", "lw_checkpoint",
                                       default=c.sitting_lw_checkpoint))

    # 坐姿判定模型（2026-12-16）：模型文件相对 backend/ 解析
    mp = _dig(raw, "sitting", "posture_model", default=c.sitting_posture_model) or ""
    if mp:
        p = Path(mp).expanduser()
        if not p.is_absolute():
            p = (BACKEND_DIR / p).resolve()
        c.sitting_posture_model = str(p)
    pth = _dig(raw, "sitting", "posture_threshold", default=None)
    c.sitting_posture_threshold = None if pth is None else float(pth)

    dbp = _dig(raw, "storage", "path", default=None)
    c.db_path = (BACKEND_DIR / dbp) if dbp else c.db_path

    dist = _dig(raw, "frontend", "dist", default=None)
    if dist:
        p = (BACKEND_DIR / dist).resolve()
        c.frontend_dist = p if p.exists() else None
    return c
