# -*- coding: utf-8 -*-
"""坐姿分类模型接入（2026-12-16）：特征转换、人脸关键点守卫、模型推理。"""
from xiaoqi.config import BACKEND_DIR
from xiaoqi.rules.posture_classifier import PostureClassifier, pts_to_doc
from xiaoqi.rules.sitting_rules import has_face_keypoints
from xiaoqi.vision.pose_lw import KP_NAMES


def _full_pts():
    """18 个点都给出（640x480 画面，人物居中的坐姿）。"""
    pts = {}
    coords = [
        (320, 100), (320, 160), (280, 170), (260, 220), (250, 270),
        (360, 170), (380, 220), (390, 270), (290, 300), (280, 360),
        (280, 420), (350, 300), (360, 360), (360, 420), (340, 95),
        (300, 95), (370, 105), (270, 105),
    ]
    for i, (x, y) in enumerate(coords):
        pts[i] = (float(x), float(y), 0.9)
    return pts


def test_pts_to_doc_marks_missing_as_null():
    pts = {0: (100.0, 100.0, 0.9), 14: (120.0, 90.0, 0.8),
           15: (80.0, 90.0, 0.8)}
    doc = pts_to_doc(pts, 640, 480)
    assert doc["width"] == 640 and doc["height"] == 480
    assert doc["keypoint_order"] == KP_NAMES
    assert doc["keypoints"]["nose"] == {"x": 100.0, "y": 100.0, "score": 0.9}
    assert doc["keypoints"]["r_eye"] == {"x": 120.0, "y": 90.0, "score": 0.8}
    assert doc["keypoints"]["neck"] is None
    assert len(doc["keypoints"]) == len(KP_NAMES)


def test_has_face_keypoints_requires_nose_and_both_eyes():
    assert has_face_keypoints({0: (1, 1, 1.0), 14: (1, 1, 1.0),
                               15: (1, 1, 1.0)})
    assert not has_face_keypoints({0: (1, 1, 1.0), 14: (1, 1, 1.0)})
    assert not has_face_keypoints({14: (1, 1, 1.0), 15: (1, 1, 1.0)})
    assert not has_face_keypoints({0: (1, 1, 1.0), 15: (1, 1, 1.0)})


def test_classifier_loads_and_predicts():
    clf = PostureClassifier(BACKEND_DIR / "models" / "posture_model.pt")
    assert clf.ok, clf.last_error
    out = clf.predict(_full_pts(), 640, 480)
    assert out["label"] in ("normal", "abnormal")
    assert 0.0 <= out["prob_normal"] <= 1.0
    assert abs(out["prob_normal"] + out["prob_abnormal"] - 1.0) < 1e-3
    assert (out["label"] == "normal") == (out["prob_normal"] >= out["threshold"])
    clf.close()


def test_classifier_predict_matches_direct_feature_pipeline():
    """用同一关键点经 predict() 与直接特征+模型算出的概率应一致。"""
    import numpy as np
    import torch

    clf = PostureClassifier(BACKEND_DIR / "models" / "posture_model.pt")
    assert clf.ok, clf.last_error
    pts = _full_pts()
    doc = pts_to_doc(pts, 640, 480)
    from xiaoqi.rules.posture_features import extract_features
    x = np.asarray([extract_features(doc, clf.feature_mode)], dtype=np.float32)
    x = (x - clf._mean) / clf._std
    with torch.no_grad():
        xt = torch.from_numpy(x)
        probs = sum(float(torch.softmax(m(xt), 1)[0, clf._normal_index])
                    for m in clf._models) / len(clf._models)
    out = clf.predict(pts, 640, 480)
    assert abs(out["prob_normal"] - round(probs, 4)) < 1e-5
    clf.close()


def test_capture_released_before_inference_even_on_failure():
    from types import SimpleNamespace
    from xiaoqi.vision.spot_check import SpotCheckThread

    spot = SpotCheckThread.__new__(SpotCheckThread)
    spot.estimator = SimpleNamespace(ok=True)
    released = []
    spot._cap = SimpleNamespace(release=lambda: released.append(True))
    spot._preview_active = lambda: False
    spot._grab_frame = lambda: (None, "取帧失败")
    assert spot._run_once()["error"] == "取帧失败"
    assert spot._cap is None and released == [True]
    spot.latest = {"ts": 1, "frame_size": [640, 480]}
    spot.classifier = SimpleNamespace(ok=True)
    spot.interval, spot._next_ts, spot.rounds, spot.last_error = 60, None, 1, None
    assert spot.snapshot()["camera_ready"]
