"""抽检链判定（sitting_rules）：绝对阈值 + 可信度守卫。"""
import math

from xiaoqi.rules.sitting_rules import classify, compute_metrics, reason_text
from xiaoqi.vision.pose_lw import (L_HIP, L_SHO, NECK, NOSE, NUM_KPTS,
                                   R_HIP, R_SHO)

IMG_W, IMG_H = 640, 480


def pts_upright():
    """端坐：头在颈正上方，躯干竖直（18 点里只放判定需要的 6 个）。"""
    return {
        NOSE: (320.0, 90.0, 0.95),
        NECK: (320.0, 150.0, 0.95),
        R_SHO: (290.0, 150.0, 0.95),
        L_SHO: (350.0, 150.0, 0.95),
        R_HIP: (300.0, 300.0, 0.95),
        L_HIP: (340.0, 300.0, 0.95),
    }


def _cfg(**kw):
    from xiaoqi.config import Config
    return Config(**kw)


def _pts(overrides=None):
    """注意：不能用 **kwargs（int 键会被 Python 强转成字符串键）。"""
    pts = pts_upright()
    for k, v in (overrides or {}).items():
        if v is None:
            pts.pop(k, None)
        else:
            pts[k] = v
    return pts


def test_upright():
    m = compute_metrics(pts_upright(), IMG_W, IMG_H)
    assert m["visible_kpts"] == 6
    assert not m["edge_clipped"]
    assert m["head_pitch_deg"] == 0.0
    assert m["torso_lean_deg"] == 0.0
    state, conf, reason = classify(m, _cfg())
    assert state == "upright"
    # 置信度 = 可见点数 / 18 * 1.3，封顶 0.95
    assert conf == round(min(0.95, 6 / NUM_KPTS * 1.3), 2)
    assert reason.startswith("ok:")


def test_slouch_head_pitch_threshold():
    # 头前伸：head_pitch = atan2(100, 60) ≈ 59.0° ≥ 58° → slouch
    m = compute_metrics(_pts({NOSE: (420.0, 90.0, 0.95)}), IMG_W, IMG_H)
    assert m["head_pitch_deg"] >= 58.0
    state, conf, reason = classify(m, _cfg())
    assert state == "slouch"
    assert reason.startswith("head_pitch:")


def test_desk_hunch_takes_precedence_over_slouch():
    # 躯干前探 21.8° ≥ 20° → desk_hunch（先判躯干，再判头）
    m = compute_metrics(
        _pts({NECK: (380.0, 150.0, 0.95), NOSE: (440.0, 100.0, 0.95)}),
        IMG_W, IMG_H)
    assert m["torso_lean_deg"] >= 20.0
    state, _, reason = classify(m, _cfg())
    assert state == "desk_hunch"
    assert reason.startswith("torso_lean:")


def test_empty_frame_is_unknown_not_away():
    # 单帧没人 → unknown（连续两轮才由调用方升级 away，见 SpotCheckThread）
    m = compute_metrics({}, IMG_W, IMG_H)
    state, conf, reason = classify(m, _cfg())
    assert state == "unknown"
    assert reason == "no_person"
    assert conf == 0.0


def test_too_few_kpts():
    m = compute_metrics({NOSE: (320.0, 90.0, 0.9), NECK: (320.0, 150.0, 0.9)},
                        IMG_W, IMG_H)
    state, _, reason = classify(m, _cfg())
    assert state == "unknown"
    assert reason.startswith("too_few_kpts:2")


def test_edge_clipped_head():
    # 鼻子贴到画面左缘 → 角度不可信
    m = compute_metrics(_pts({NOSE: (3.0, 90.0, 0.95)}), IMG_W, IMG_H)
    assert m["edge_clipped"]
    state, _, reason = classify(m, _cfg())
    assert state == "unknown"
    assert reason == "edge_clipped"


def test_missing_head_angle():
    # 没有 nose 也没有双眼双耳 → head_pitch 缺失 → unknown
    m = compute_metrics(_pts({NOSE: None}), IMG_W, IMG_H)
    assert "head_pitch_deg" not in m
    state, _, reason = classify(m, _cfg())
    assert state == "unknown"
    assert reason == "no_head_angle"


def test_reason_text_localization():
    assert "没检测到人" in reason_text("no_person")
    assert "58" in reason_text("head_pitch:59.1>=58.0")
    assert "躯干前倾" in reason_text("torso_lean:21.8>=20.0")
    assert "坐姿正常" in reason_text("ok:head=0.0")
    assert reason_text("too_few_kpts:2").startswith("可见关键点太少")


def test_head_forward_ratio_normalizes_distance():
    near = compute_metrics(_pts({NOSE: (420.0, 90.0, 0.95)}), IMG_W, IMG_H)
    # 归一化前移量不受画面缩放影响：整帧放大 2 倍后 ratio 应基本不变
    scaled = {k: (v[0] * 2, v[1] * 2, v[2]) for k, v in _pts({NOSE: (420.0, 90.0, 0.95)}).items()}
    far = compute_metrics(scaled, IMG_W * 2, IMG_H * 2)
    assert math.isclose(near["head_forward_ratio"], far["head_forward_ratio"],
                        rel_tol=0.05)
