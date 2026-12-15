"""--sim 链判定（posture_rules 33 点）与个人化校准（calibration）。"""
from xiaoqi.config import Config
from xiaoqi.rules.calibration import Calibration
from xiaoqi.rules.posture_rules import (PoseObservation, PostureRules,
                                        compute_metrics)


def _obs(forward: float, conf: float = 0.9) -> PoseObservation:
    """仿 SimThread._synthetic：33 点骨架，forward 为耳朵相对肩的前移像素量。"""
    pts = [(0.5, 0.5, 0.0, 0.99)] * 33
    pts[7] = (0.5 + forward * 0.004, 0.30, 0.0, 0.95)   # 左耳
    pts[8] = (0.5 + forward * 0.004, 0.30, 0.0, 0.95)   # 右耳
    pts[11] = (0.40, 0.45, 0.0, 0.98)                   # 左肩
    pts[12] = (0.60, 0.45, 0.0, 0.98)                   # 右肩
    pts[23] = (0.43, 0.70, 0.0, 0.98)                   # 左髋
    pts[24] = (0.57, 0.70, 0.0, 0.98)                   # 右髋
    return PoseObservation(landmarks=pts, confidence=conf,
                           metrics=compute_metrics(pts), person_present=True)


def test_compute_metrics_upright_geometry():
    m = compute_metrics(_obs(0.0).landmarks)
    assert m["neck_angle_deg"] == 0.0
    assert m["view"] == "frontal"
    assert m["shoulder_tilt_deg"] is not None


def test_side_view_shoulders_overlap():
    # 两肩重叠 → 侧对镜头，肩线角数学上无解，必须 None 而不是飙值
    pts = _obs(0.0).landmarks
    pts[11] = (0.5, 0.45, 0.0, 0.98)
    pts[12] = (0.5, 0.45, 0.0, 0.98)
    m = compute_metrics(pts)
    assert m["view"] == "side"
    assert m["shoulder_tilt_deg"] is None


def test_rules_uncalibrated_returns_unknown():
    rules = PostureRules(Config())
    assert not rules.calibrated
    state, _, _ = rules.classify(_obs(40.0))
    assert state == "unknown"


def test_rules_relative_baseline_three_states():
    rules = PostureRules(Config())          # neck_delta 15 / hunch_delta 28
    rules.baseline_neck_deg = 12.0          # SimThread 的伪基线
    assert rules.classify(_obs(0.0))[0] == "upright"     # delta 0
    assert rules.classify(_obs(26.0))[0] == "slouch"     # delta ≈22.7
    assert rules.classify(_obs(40.0))[0] == "desk_hunch"  # delta ≈34.8


def test_rules_away_needs_sustained_absence():
    rules = PostureRules(Config())          # absent_sec 1.5 / sample_hz 10 → 15 帧
    rules.baseline_neck_deg = 12.0
    absent = PoseObservation(person_present=False, confidence=0.0)
    for _ in range(14):
        assert rules.classify(absent)[0] == "unknown"
    assert rules.classify(absent)[0] == "away"           # 第 15 帧才升级


def test_rules_low_confidence_counts_as_absent():
    rules = PostureRules(Config())
    rules.baseline_neck_deg = 12.0
    state, _, _ = rules.classify(_obs(0.0, conf=0.3))    # < min_confidence 0.55
    assert state == "unknown"


def test_calibration_trimmed_mean_and_completion():
    cal = Calibration(required_samples=30)
    assert not cal.done and cal.progress == 0.0
    done_at = None
    for i in range(30):
        obs = _obs(0.0)
        obs.metrics["neck_angle_deg"] = 10.0 + (i % 5)   # 10~14° 抖动
        done_at = cal.feed(obs)
    assert cal.done
    assert done_at is True                               # 第 30 个样本刚完成
    assert cal.progress == 1.0
    # 截尾均值：均值 12.0，截尾后仍应落在 [10,14]
    assert 10.0 <= cal.baseline_neck_deg <= 14.0
    assert cal.feed(_obs(0.0)) is False                  # 已完成后再喂是 no-op


def test_calibration_ignores_invalid_frames():
    cal = Calibration(required_samples=5)
    assert cal.feed(PoseObservation(person_present=False)) is False
    assert cal.feed(PoseObservation(confidence=0.0)) is False
    assert len(cal.samples) == 0
    cal.reset()
    assert cal.baseline_neck_deg is None
