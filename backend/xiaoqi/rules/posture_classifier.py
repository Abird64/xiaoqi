# -*- coding: utf-8 -*-
"""坐姿分类模型（PostureMLP，5 种子集成）推理封装。

模型来源：posture_training（见 交接文档.md），checkpoint 格式 ``posture_model_v1``。
输入：Lightweight OpenPose 的 18 点 ``{idx: (x, y, score)}`` + 图像宽高
输出：normal / abnormal 二分类 + normal 类概率

设计要点：
  - 特征提取复用 ``posture_features.extract_features``，与训练时逐字一致；
  - 加载时校验 checkpoint 的 ``feature_names`` 与本模块一致，避免版本错配；
  - PyTorch 延迟导入：没有 torch 时后端照常启动、该模块 ``ok=False`` 并给出可读错误；
  - 阈值默认用 checkpoint 自带的 0.5，可由 config 的 ``sitting.posture_threshold`` 覆盖。
"""
from __future__ import annotations

import logging
from pathlib import Path

from ..vision.pose_lw import KP_NAMES
from .posture_features import extract_features, feature_names

log = logging.getLogger("xiaoqi.posture_classifier")


def pts_to_doc(pts: dict, width: int, height: int) -> dict:
    """LW 的 ``{idx: (x, y, score)}`` → 训练用的统一格式文档。

    缺失的点保持 ``None``（与统一格式 JSON 一致），不做补 0 之外的处理——
    训练时缺失点在 extract_features 里按 present=0/conf=0/坐标 0 处理。
    """
    kp: dict = {name: None for name in KP_NAMES}
    for idx, val in pts.items():
        if not isinstance(idx, int) or idx < 0 or idx >= len(KP_NAMES) or val is None:
            continue
        x, y = float(val[0]), float(val[1])
        score = float(val[2]) if len(val) > 2 and val[2] is not None else 1.0
        kp[KP_NAMES[idx]] = {"x": x, "y": y, "score": score}
    return {"width": int(width), "height": int(height),
            "keypoint_order": list(KP_NAMES), "keypoints": kp}


class PostureClassifier:
    """5 种子 MLP 集成，输出 normal / abnormal。"""

    def __init__(self, model_path: str | Path, threshold: float | None = None) -> None:
        self.ok = False
        self.last_error: str | None = None
        self.threshold: float = 0.5
        self.feature_mode = "full"
        self._models: list = []
        self._torch = None
        self._mean = None
        self._std = None
        self._normal_index = 1
        path = Path(model_path).expanduser()

        if not path.exists():
            self.last_error = f"坐姿分类模型不存在：{path}"
            log.error(self.last_error)
            return
        try:
            import numpy as np
            import torch
        except Exception as e:
            self.last_error = (
                f"PyTorch/numpy 不可用（{type(e).__name__}: {e}）。\n"
                "    安装：pip install torch torchvision "
                "--index-url https://download.pytorch.org/whl/cpu")
            log.error(self.last_error)
            return

        try:
            ckpt = torch.load(str(path), map_location="cpu", weights_only=False)
            if ckpt.get("format") != "posture_model_v1":
                raise ValueError(f"未知的模型格式：{ckpt.get('format')}")
            mode = str(ckpt.get("feature_mode") or "full")
            names = list(ckpt.get("feature_names") or [])
            expected = feature_names(mode)
            if names != expected:
                raise ValueError("checkpoint 的 feature_names 与 extract_features 不一致，"
                                 "请确认 features 版本或重新训练")
            cfg = ckpt["model"]
            if cfg.get("type") != "PostureMLP":
                raise ValueError(f"不支持的模型类型：{cfg.get('type')}")
            self.feature_mode = mode
            self.threshold = (float(threshold) if threshold is not None
                              else float(ckpt.get("threshold", 0.5)))
            self._normal_index = int(ckpt.get("normal_prob_index", 1))
            self._mean = np.asarray(ckpt["scaler"]["mean"], dtype=np.float32)
            self._std = np.asarray(ckpt["scaler"]["std"], dtype=np.float32)
            d_in = int(cfg["input_dim"])
            hidden = tuple(cfg["hidden"])
            dropout = float(cfg["dropout"])
            nn = torch.nn

            def make_model():
                class PostureMLP(nn.Module):
                    def __init__(self):
                        super().__init__()
                        layers = []
                        prev = d_in
                        for h in hidden:
                            layers += [nn.Linear(prev, h), nn.ReLU(),
                                       nn.Dropout(dropout)]
                            prev = h
                        layers.append(nn.Linear(prev, 2))
                        self.net = nn.Sequential(*layers)

                    def forward(self, x):
                        return self.net(x)

                return PostureMLP()

            models = []
            for sd in ckpt["state_dicts"]:
                m = make_model()
                m.load_state_dict(sd)
                m.eval()
                models.append(m)
            self._models = models
            self._torch = torch
            self.ok = True
            log.info("坐姿分类模型已加载：%s（%d 个种子，阈值 %.2f）",
                     path.name, len(models), self.threshold)
        except Exception as e:
            self.last_error = f"坐姿分类模型加载失败：{type(e).__name__}: {e}"
            log.exception("坐姿分类模型加载失败")

    def predict(self, pts: dict, width: int, height: int) -> dict:
        """对一帧 LW 关键点做判定，返回 label / prob_normal / prob_abnormal。"""
        if not self.ok or not self._models:
            raise RuntimeError(self.last_error or "坐姿分类模型不可用")
        import numpy as np

        doc = pts_to_doc(pts, width, height)
        feats = extract_features(doc, self.feature_mode)
        arr = np.asarray([feats], dtype=np.float32)
        arr = (arr - self._mean) / self._std
        torch = self._torch
        prob_normal = 0.0
        with torch.no_grad():
            xt = torch.from_numpy(np.ascontiguousarray(arr))
            for m in self._models:
                logits = m(xt)
                prob_normal += float(
                    torch.softmax(logits, dim=1)[0, self._normal_index])
        prob_normal /= len(self._models)
        label = "normal" if prob_normal >= self.threshold else "abnormal"
        return {
            "label": label,
            "prob_normal": round(float(prob_normal), 4),
            "prob_abnormal": round(float(1.0 - prob_normal), 4),
            "threshold": self.threshold,
        }

    def close(self) -> None:
        self._models = []
        self.ok = False
