"""POST /api/shutdown —— 网页上的「退出小栖」出口。

安全边界与 /api/token/reset 同级：只有本机回环能调，且要过 CSRF 双防护。
局域网里的手机即使打开网页，也点不动别人电脑上的退出按钮。
"""
import asyncio
import secrets

import httpx
import pytest

from xiaoqi.config import Config
from xiaoqi.main import create_app

JSON_HEADERS = {"Content-Type": "application/json"}


def _app(tmp_db):
    cfg = Config(token=secrets.token_urlsafe(8), db_path=tmp_db)
    return create_app(cfg, sim=True), cfg


def _client(app, host="127.0.0.1"):
    transport = httpx.ASGITransport(app=app, client=(host, 55555))
    return httpx.AsyncClient(transport=transport, base_url="http://testserver")


async def _post(app, host="127.0.0.1", headers=None, content="{}"):
    async with _client(app, host) as ac:
        return await ac.post("/api/shutdown", headers=headers, content=content)


def test_shutdown_from_loopback_triggers_exit(tmp_path):
    """回环 + JSON → 200，并且真的触发了退出钩子。"""
    app, _ = _app(tmp_path / "t.db")
    called = []
    app.state.request_exit = lambda: called.append(1)

    async def run():
        r = await _post(app, headers=JSON_HEADERS)
        await asyncio.sleep(0.4)      # 退出是延迟触发的，等它落地
        return r

    r = asyncio.run(run())
    assert r.status_code == 200
    assert r.json() == {"ok": True, "stopping": True}
    assert called, "退出钩子应被触发"


def test_shutdown_denied_from_lan(tmp_path):
    """局域网来的人不能把别人电脑上的小栖关掉。"""
    app, _ = _app(tmp_path / "t.db")
    called = []
    app.state.request_exit = lambda: called.append(1)

    async def run():
        return await _post(app, host="192.168.1.66", headers=JSON_HEADERS)

    r = asyncio.run(run())
    assert r.status_code == 403
    assert r.json()["error"] == "LOOPBACK_ONLY"
    assert not called, "被拒绝时不该退出"


def test_shutdown_csrf_no_json(tmp_path):
    """回环但 Content-Type 不是 JSON（no-cors 简单请求形状）→ 403。"""
    app, _ = _app(tmp_path / "t.db")
    called = []
    app.state.request_exit = lambda: called.append(1)

    async def run():
        return await _post(app)

    r = asyncio.run(run())
    assert r.status_code == 403
    assert r.json()["error"] == "CSRF_CHECK"
    assert not called


def test_shutdown_csrf_cross_site(tmp_path):
    """回环 + JSON 但 Sec-Fetch-Site: cross-site → 403。"""
    app, _ = _app(tmp_path / "t.db")
    called = []
    app.state.request_exit = lambda: called.append(1)

    async def run():
        return await _post(app, headers={**JSON_HEADERS, "Sec-Fetch-Site": "cross-site"})

    r = asyncio.run(run())
    assert r.status_code == 403
    assert r.json()["error"] == "CSRF_CHECK"
    assert not called


def test_shutdown_same_origin_allowed(tmp_path):
    """同源页面（Sec-Fetch-Site: same-origin）应放行——这是网页按钮的真实形状。"""
    app, _ = _app(tmp_path / "t.db")
    called = []
    app.state.request_exit = lambda: called.append(1)

    async def run():
        r = await _post(app, headers={**JSON_HEADERS, "Sec-Fetch-Site": "same-origin"})
        await asyncio.sleep(0.4)
        return r

    r = asyncio.run(run())
    assert r.status_code == 200
    assert called


def test_stop_frontend_group_ignores_foreign_pid(tmp_path, monkeypatch):
    """pid 文件指向别人的进程时不能杀——pid 会被系统回收给别人。"""
    from xiaoqi import main as main_mod

    monkeypatch.setattr(main_mod, "FRONTEND_PID_FILE", tmp_path / "foreign.pid")
    # 当前 python 的工作目录是 backend/，不是 frontend/ → 不该被杀
    (tmp_path / "foreign.pid").write_text(str(__import__("os").getpid()), encoding="utf-8")

    main_mod._stop_frontend_group()   # 不该抛异常，也不该杀进程


def test_stop_frontend_group_missing_file(tmp_path, monkeypatch):
    """pid 文件不存在 → 安静跳过（纯 `python -m xiaoqi` 起的场景没有前端）。"""
    from xiaoqi import main as main_mod

    monkeypatch.setattr(main_mod, "FRONTEND_PID_FILE", tmp_path / "absent.pid")
    main_mod._stop_frontend_group()
