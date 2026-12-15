"""状态机防抖与刷新事件（PoseStateMachine）。"""
from xiaoqi.config import Config
from xiaoqi.state.machine import POSE_STATES, PoseStateMachine


class FakeClock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t

    def advance(self, dt):
        self.t += dt


def _machine(hold=2.0):
    cfg = Config(debounce_default=hold)
    return PoseStateMachine(cfg, clock=FakeClock())


def test_enum_frozen_matches_protocol():
    assert POSE_STATES == ("unknown", "upright", "slouch", "desk_hunch",
                           "away", "drinking")


def test_candidate_must_survive_debounce():
    m = _machine(hold=2.0)
    clk = m.clock
    # 单帧抖动 → 不切
    assert m.feed("slouch", 0.9, {}) is None
    clk.advance(1.0)
    assert m.feed("slouch", 0.9, {}) is None
    # 持续满 2s 才切换
    clk.advance(1.5)
    ev = m.feed("slouch", 0.9, {"head_pitch_deg": 60.0})
    assert ev is not None and ev["type"] == "state"
    assert ev["pose"]["state"] == "slouch"
    assert ev["pose"]["sustained_sec"] == 0.0
    assert m.state == "slouch"


def test_single_frame_jitter_is_dropped():
    m = _machine(hold=2.0)
    clk = m.clock
    m.feed("slouch", 0.9, {})
    clk.advance(0.5)
    m.feed("upright", 0.9, {})        # 抖回 upright，候选被覆盖
    clk.advance(0.5)
    m.feed("slouch", 0.9, {})         # 又抖回 slouch，候选计时重新起算
    clk.advance(1.0)
    assert m.feed("slouch", 0.9, {}) is None   # 才 1s，不够 2s
    assert m.state == "unknown"


def test_returning_to_current_state_cancels_candidate():
    m = _machine(hold=2.0)
    clk = m.clock
    m.feed("slouch", 0.9, {})
    clk.advance(2.0)
    assert m.feed("slouch", 0.9, {}) is not None      # 切到 slouch
    clk.advance(0.5)
    assert m.feed("upright", 0.9, {}) is None         # 候选 upright
    clk.advance(0.3)
    assert m.feed("slouch", 0.9, {}) is None          # 回到当前态 → 取消候选
    assert m.state == "slouch"


def test_invalid_candidate_maps_to_unknown():
    # 枚举外的候选一律映射为 unknown（协议红线：不私加状态）。
    # 当前态已是 unknown 时喂 unknown 会直接返回 None（无迁移），
    # 所以先切到一个真实状态，再喂枚举外的候选。
    m = _machine(hold=0.0)
    ev = m.feed("slouch", 0.9, {})
    assert ev["pose"]["state"] == "slouch"
    ev2 = m.feed("hunching", 0.9, {})   # 不在协议枚举里 → 按 unknown 处理
    assert ev2 is not None and ev2["pose"]["state"] == "unknown"


def test_refresh_event_carries_sustained_sec():
    m = _machine(hold=0.0)
    m.feed("upright", 0.9, {"neck_angle_deg": 12.0})
    m.clock.advance(3.7)
    ref = m.refresh_event()
    assert ref is not None
    assert ref["pose"]["sustained_sec"] == 3.7
    assert ref["pose"]["state"] == "upright"
    assert ref["pose"]["metrics"]["neck_angle_deg"] == 12.0


def test_sustained_sec():
    m = _machine(hold=0.0)
    m.feed("upright", 0.9, {})
    m.clock.advance(5.0)
    assert m.sustained_sec() == 5.0
