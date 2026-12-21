# -*- coding: utf-8 -*-
"""坐姿分类模型的特征提取（与 posture_training/features.py 保持逐字一致）。

从统一后的关键点 JSON 提取 67 维 ``full`` 特征：
  - 15 维头颈/肩眼几何
  - 4 维拍摄尺度/位置
  - 48 维上半身关键点（12 点 × dx/dy/present/conf，坐标以双肩中心为原点、双肩间距为单位）

⚠️ 特征顺序必须与 checkpoint 的 ``feature_names`` 一致；改这里必须重训模型。
"""
from __future__ import annotations

import math
from collections import OrderedDict

UPPER_PARTS = [
    "nose", "neck", "r_sho", "l_sho",
    "r_eye", "l_eye", "r_ear", "l_ear",
    "r_elb", "l_elb", "r_wri", "l_wri",
]

# 水平翻转时左右互换的配对
LR_SWAP = {
    "r_sho": "l_sho", "l_sho": "r_sho",
    "r_elb": "l_elb", "l_elb": "r_elb",
    "r_wri": "l_wri", "l_wri": "r_wri",
    "r_eye": "l_eye", "l_eye": "r_eye",
    "r_ear": "l_ear", "l_ear": "r_ear",
    "r_hip": "l_hip", "l_hip": "r_hip",
    "r_knee": "l_knee", "l_knee": "r_knee",
    "r_ank": "l_ank", "l_ank": "r_ank",
}


def flip_doc(doc: dict) -> dict:
    """水平镜像统一后的 JSON：x -> width - x，左右部位互换。"""
    w = float(doc.get("width") or 1280)
    kp = {}
    src = doc["keypoints"]
    for name in src:
        n2 = LR_SWAP.get(name, name)
        v = src[name]
        if v is None:
            kp[n2] = None
        else:
            kp[n2] = {"x": w - float(v["x"]), "y": float(v["y"]), "score": float(v["score"])}
    return {**doc, "keypoints": kp}


def _pt(kp: dict, name: str):
    v = kp.get(name)
    if v is None:
        return None
    return (float(v["x"]), float(v["y"]), float(v["score"]))


def _mid(a, b):
    return ((a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0)


def _dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _angle_deg(vx, vy):
    return math.degrees(math.atan2(vy, vx))


GEOM_NAMES = [
    "head_pitch_deg",      # atan2(|nose.x-neck.x|, |nose.y-neck.y|)
    "head_abs_dx_sw",      # |nose.x - neck.x| / 肩宽
    "head_dy_sw",          # (neck.y - nose.y) / 肩宽（正=鼻在颈上方）
    "head_dist_sw",        # 鼻-颈距离 / 肩宽
    "nose_x_sc_sw",        # 鼻相对肩中心 x / 肩宽
    "nose_y_sc_sw",        # 鼻相对肩中心 y / 肩宽
    "neck_dx_sc_sw",       # 颈相对肩中心 x / 肩宽
    "neck_dy_sc_sw",       # 颈相对肩中心 y / 肩宽
    "head_drop_vs_eye",    # 鼻相对双眼中点的下移量 / 肩宽
    "sho_angle_deg",       # 双肩连线角度（原始）
    "sho_angle_abs",       # 绝对值
    "eye_angle_deg",
    "eye_angle_abs",
    "eye_mid_dx_neck_sw",
    "eye_mid_dy_neck_sw",
]
CONTEXT_NAMES = [
    "nose_y_over_H",       # 鼻在画面中的归一化纵向位置
    "shoulder_width_over_W",
    "sc_x_over_W",
    "sc_y_over_H",
]


def feature_names(mode: str = "full") -> list[str]:
    # mode: full / compact（含拍摄尺度特征）; full_nc / compact_nc（不含）
    include_context = not mode.endswith("_nc")
    include_parts = mode.startswith("full")
    names = list(GEOM_NAMES)
    if include_context:
        names += CONTEXT_NAMES
    if include_parts:
        for p in UPPER_PARTS:
            names += [f"{p}_dx_sw", f"{p}_dy_sw", f"{p}_present", f"{p}_conf"]
    return names


def extract_features(doc: dict, mode: str = "full") -> list[float]:
    kp = doc["keypoints"]
    W = float(doc.get("width") or 1280)
    H = float(doc.get("height") or 720)

    nose = _pt(kp, "nose")
    neck = _pt(kp, "neck")
    r_sho = _pt(kp, "r_sho")
    l_sho = _pt(kp, "l_sho")
    r_eye = _pt(kp, "r_eye")
    l_eye = _pt(kp, "l_eye")

    # 肩中心与肩宽（双肩几乎总可见；退化时兜底到颈/图片中心）
    if r_sho and l_sho:
        sc = _mid(r_sho, l_sho)
        sw = max(_dist(r_sho, l_sho), 1.0)
        sho_ang = _angle_deg(l_sho[0] - r_sho[0], l_sho[1] - r_sho[1])
    else:
        fallback = neck or nose or (W / 2, H / 2, 0)
        sc = (fallback[0], fallback[1])
        sw = max(W * 0.25, 1.0)
        sho_ang = 0.0

    f = OrderedDict()

    # ---- 头颈几何 ----
    if nose and neck:
        dx = nose[0] - neck[0]
        dy = neck[1] - nose[1]
        f["head_pitch_deg"] = math.degrees(math.atan2(abs(dx), abs(dy)))
        f["head_abs_dx_sw"] = abs(dx) / sw
        f["head_dy_sw"] = dy / sw
        f["head_dist_sw"] = math.hypot(dx, dy) / sw
    else:
        for n in ("head_pitch_deg", "head_abs_dx_sw", "head_dy_sw", "head_dist_sw"):
            f[n] = 0.0
    if nose:
        f["nose_x_sc_sw"] = (nose[0] - sc[0]) / sw
        f["nose_y_sc_sw"] = (nose[1] - sc[1]) / sw
        f["nose_y_over_H"] = nose[1] / H
    else:
        for n in ("nose_x_sc_sw", "nose_y_sc_sw", "nose_y_over_H"):
            f[n] = 0.0
    if neck:
        f["neck_dx_sc_sw"] = (neck[0] - sc[0]) / sw
        f["neck_dy_sc_sw"] = (neck[1] - sc[1]) / sw
    else:
        f["neck_dx_sc_sw"] = 0.0
        f["neck_dy_sc_sw"] = 0.0

    eye_mid = _mid(r_eye, l_eye) if (r_eye and l_eye) else None
    if nose and eye_mid:
        f["head_drop_vs_eye"] = (nose[1] - eye_mid[1]) / sw
    else:
        f["head_drop_vs_eye"] = 0.0

    # ---- 肩膀 / 画面尺度的粗特征 ----
    f["sho_angle_deg"] = sho_ang
    f["sho_angle_abs"] = abs(sho_ang)
    f["shoulder_width_over_W"] = sw / W
    f["sc_x_over_W"] = sc[0] / W
    f["sc_y_over_H"] = sc[1] / H

    if r_eye and l_eye:
        eye_ang = _angle_deg(l_eye[0] - r_eye[0], l_eye[1] - r_eye[1])
    else:
        eye_ang = 0.0
    f["eye_angle_deg"] = eye_ang
    f["eye_angle_abs"] = abs(eye_ang)
    if eye_mid and neck:
        f["eye_mid_dx_neck_sw"] = (eye_mid[0] - neck[0]) / sw
        f["eye_mid_dy_neck_sw"] = (eye_mid[1] - neck[1]) / sw
    else:
        f["eye_mid_dx_neck_sw"] = 0.0
        f["eye_mid_dy_neck_sw"] = 0.0

    # ---- 每个上半身关键点：相对肩中心坐标 + 是否可见 + 置信度 ----
    for p in UPPER_PARTS:
        pt = _pt(kp, p)
        if pt is None:
            f[f"{p}_dx_sw"] = 0.0
            f[f"{p}_dy_sw"] = 0.0
            f[f"{p}_present"] = 0.0
            f[f"{p}_conf"] = 0.0
        else:
            f[f"{p}_dx_sw"] = (pt[0] - sc[0]) / sw
            f[f"{p}_dy_sw"] = (pt[1] - sc[1]) / sw
            f[f"{p}_present"] = 1.0
            f[f"{p}_conf"] = pt[2]

    return [float(f[name]) for name in feature_names(mode)]
