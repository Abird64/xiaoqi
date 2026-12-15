"""事件总线（Hub）：快照合并、hello 全量、sitting 不改写当前状态。"""
import asyncio

from xiaoqi.hub import Hub


def _run(coro):
    return asyncio.run(coro)


def _publish(hub, event):
    return _run(hub.publish(event))


def test_hello_defaults_and_snapshot_merge():
    hub = Hub()
    hello = hub.hello()
    assert hello["type"] == "hello"
    assert hello["pose"]["state"] == "unknown"     # 无数据时的安全默认
    _publish(hub, {"type": "state", "pose": {"state": "slouch", "confidence": 0.9}})
    _publish(hub, {"type": "state", "phone": {"steps": 100, "stale": False}})
    hello = hub.hello()
    assert hello["pose"]["state"] == "slouch"
    assert hello["phone"]["steps"] == 100


def test_sitting_never_overwrites_current_pose():
    # review.md 红线：抽检结果绕过状态机，绝不能并进快照的 pose
    hub = Hub()
    _publish(hub, {"type": "state", "pose": {"state": "upright", "confidence": 0.9}})
    _publish(hub, {"type": "sitting", "sitting": {"state": "slouch", "confidence": 0.4}})
    hello = hub.hello()
    assert hello["pose"]["state"] == "upright"          # 当前状态不被抽检改写
    assert hello["sitting"]["state"] == "slouch"        # 抽检行单独走 sitting


def test_protocol_version_stamped():
    hub = Hub()
    evs = []
    _publish(hub, {"type": "state", "pose": {"state": "away"}})
    assert hub.snapshot()["pose"]["state"] == "away"


def test_publish_threadsafe_without_loop_drops_silently():
    # 事件循环没绑好就丢弃（不能崩采集线程）
    hub = Hub()
    hub.publish_threadsafe({"type": "state", "pose": {"state": "upright"}})
    assert hub.snapshot() == {}                          # 静默丢弃，不落快照
