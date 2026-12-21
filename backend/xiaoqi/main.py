"""FastAPI 入口：WS Hub + 手机接入 + 历史查询 + 前端静态托管（D-007 单端口）。"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import secrets
import sqlite3
from pathlib import Path

from fastapi import (FastAPI, HTTPException, Query, Request, WebSocket,
                     WebSocketDisconnect)
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import Config, load_config
from .hub import Hub, now_ms
from .ingest.phone import PhoneIngest, build_router
from .ingest.drink import DrinkIngest
from .rules.reminder import ReminderEngine
from .rules.calibration import Calibration
from .rules.posture_rules import PostureRules
from .state.machine import PoseStateMachine
from .store.db import Store
from .store.sitting_today import SittingToday
from .vision.camera import SimThread
from .vision.spot_check import SpotCheckThread

log = logging.getLogger("xiaoqi.main")

# 协议 §4.1：GET /api/history 单次查询范围上限
HISTORY_MAX_RANGE_MS = 7 * 24 * 3600 * 1000


def create_app(cfg: Config | None = None, sim: bool = False) -> FastAPI:
    cfg = cfg or load_config()
    camera_allowed = cfg.camera_enabled

    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI):
        loop = asyncio.get_running_loop()
        hub.bind_loop(loop)
        store = Store(cfg.db_path)
        drinks.attach_store(store)
        # 只恢复用户明确保存的字段，未覆盖项仍采用本次启动配置。
        for key, value in store.read_preferences().items():
            plan = settings_plan({key: value})
            if isinstance(plan, list):
                apply_settings(plan)
            else:
                log.warning("忽略无效的本地设置 %s", key)
        app.state.camera_at_start = cfg.camera_enabled

        async def persist_and_stats(event: dict):
            # 坐姿当日统计（增 3）与落库吃同一事件流；统计挂了不能打断落库
            try:
                sitting_today.feed(event)
            except Exception:
                log.exception("坐姿统计失败")
            store.write_event(event)

        hub.set_persist(persist_and_stats)
        app.state.store, app.state.cfg = store, cfg

        # ---- 姿态源（D-016：抽检是唯一真实姿态源，没有 MediaPipe 实时链可退）----
        # `--sim` 只吐合成数据、不碰摄像头；真机模式要么抽检能跑，要么就没有姿态数据，
        # 必须把原因喊出来（前端 POSE_UNAVAILABLE），不能假装画面里没人。
        spot = None
        if sim:
            log.info("--sim：坐姿抽检不启用（演示用合成数据，不占真摄像头）")
        elif not cfg.camera_enabled:
            log.info("摄像头已关闭，不启动坐姿抽检")
        elif cfg.sitting_enabled:
            # 模型加载是同步的（torch import + 88MB 权重），放在这里会阻塞启动数秒
            spot = SpotCheckThread(cfg, store=store, hub=hub)
            app.state.spot = spot
        else:
            log.info("坐姿抽检未启用（config.yaml 的 sitting.enabled=false）")

        source = None
        if sim:
            source = SimThread(cfg, hub, rules, machine, calib)
            source.start()
            log.info("数据源已启动：模拟(--sim)")
        elif spot is not None and spot.estimator.ok and spot.classifier.ok:
            spot.start()
            log.info("坐姿抽检已启动：每 %ss 一次，摄像头 #%s",
                     spot.interval, spot.camera_index)
        else:
            reason = (spot.last_error if spot is not None
                      else camera_status())
            log.error("没有可用的姿态源：%s", reason)
            hub.publish_threadsafe({
                "type": "error", "code": "POSE_UNAVAILABLE", "message": reason})
        app.state.source = source

        async def heartbeat():
            while True:
                await asyncio.sleep(10)
                for ws in list(hub._clients):      # noqa: SLF001 心跳属 Hub 内部
                    try:
                        await ws.send_json({"v": 1, "type": "ping", "ts": now_ms()})
                    except Exception:
                        hub._clients.discard(ws)   # noqa: SLF001

        # 提醒引擎（增 4）：sim 也跑（演示提醒链路）；cfg 共享对象，POST /api/settings
        # 改字段即生效（BR-13），引擎每轮读 cfg。
        reminders.start()
        app.state.reminders = reminders

        hb = asyncio.create_task(heartbeat())
        try:
            yield
        finally:
            hb.cancel()
            reminders.stop()
            if reminders.is_alive():
                reminders.join(timeout=2)
            # 只有真正 start() 过的线程才 join：模型缺失时抽检线程从未启动，
            # 无条件 join 会抛 RuntimeError 把整个关闭流程带崩（TestClient 直接报错）。
            if spot is not None:
                spot.stop()
                if spot.is_alive():
                    spot.join(timeout=3)
            if source is not None:
                source.stop()
                if source.is_alive():
                    source.join(timeout=3)
            store.close()
            log.info("已关闭")

    app = FastAPI(title="小栖 · 后端", version="0.1.0", lifespan=lifespan)

    hub = Hub()
    rules = PostureRules(cfg)
    machine = PoseStateMachine(cfg)
    calib = Calibration()
    phone = PhoneIngest(cfg, hub)
    # ReminderEngine 在 drinks 之后构造，但 drinks.on_accepted 要回调引擎——
    # 先建引擎占位再回填（两对象互不依赖构造参数，赋值即可，无环）。
    drinks = DrinkIngest(hub, dedup_window_sec=cfg.dedup_window_sec)
    sitting_today = SittingToday()
    reminders = ReminderEngine(cfg, hub, drinks)
    drinks.on_accepted = reminders.reset_water
    app.state.hub, app.state.rules, app.state.machine = hub, rules, machine
    app.state.calib, app.state.phone = calib, phone
    app.state.drinks = drinks
    app.state.sitting_today, app.state.reminders = sitting_today, reminders

    app.include_router(build_router(cfg, hub, phone, drinks))

    def camera_status():
        if not app.state.camera_at_start:
            return "摄像头已关闭"
        return "模拟模式不启用坐姿抽检" if sim else "坐姿抽检未启用（sitting.enabled=false）"

    @app.get("/api/settings")
    async def get_settings():
        """增 4（UC-05）：当前生效配置。协议字段 ↔ Config 字段换算在此，前端拿到的
        就是协议形态（分钟制）。"""
        return {"ok": True,
                "settings": {
                    "drink_interval_min": round(cfg.water_sec / 60),
                    "standup_interval_min": round(cfg.standup_sec / 60),
                    "posture_debounce_sec": cfg.debounce_default,
                    # GET 回填值必须落在 POST 校验范围内（否则「保存不改任何东西」
                    # 也会 400——首测就踩了：config.yaml away_sec=4.0 < 下限 5）
                    "standup_reset_sec": max(5, round(cfg.debounce_for("away"))),
                    "camera_enabled": cfg.camera_enabled,
                    "quiet_hours": cfg.quiet_hours,
                }}

    SETTINGS_INT_FIELDS = {           # 协议字段 → (cfg 属性, 换算, 范围)
        "drink_interval_min": ("water_sec", 60, 1, 720),
        "standup_interval_min": ("standup_sec", 60, 1, 720),
        "posture_debounce_sec": ("debounce_default", 1, 0, 60),
        "standup_reset_sec": ("__debounce_away", 1, 5, 3600),
    }

    @app.post("/api/settings")
    async def post_settings(request: Request):
        """增 4：字段级可选更新，改配置即生效（BR-13）。

        camera_enabled 热更会牵扯摄像头线程启停——不假装：值变化时照常写入
        并返回 pending_restart=True，前端提示重启生效（诚实口径）。
        """
        try:
            body = await request.json()
        except Exception:
            return JSONResponse(status_code=400,
                                content={"ok": False, "error": "INVALID_JSON"})
        if not isinstance(body, dict):
            return JSONResponse(status_code=400,
                                content={"ok": False, "error": "INVALID_JSON"})
        plan = settings_plan(body)
        if not isinstance(plan, list):
            return plan
        # 先提交事务，失败时运行中的提醒配置也保持原值。
        try:
            app.state.store.save_preferences({
                field: (value if attr == "quiet_hours" else body[field])
                for field, attr, value in plan
            })
        except sqlite3.Error:
            log.exception("保存偏好失败")
            return JSONResponse(status_code=503, content={"ok": False, "error": "SAVE_FAILED"})
        apply_settings(plan)
        return {"ok": True, "applied": list(body),
                "pending_restart": cfg.camera_enabled != app.state.camera_at_start}

    def settings_plan(body):
        plan = []
        for field, value in body.items():
            if field == "quiet_hours":
                if value is None or (isinstance(value, dict)
                                     and _valid_hhmm(value.get("from"))
                                     and _valid_hhmm(value.get("to"))):
                    hours = {"from": value["from"], "to": value["to"]} if value else None
                    plan.append(("quiet_hours", "quiet_hours", hours))
                else:
                    return JSONResponse(status_code=400, content={
                        "ok": False, "error": "INVALID_FIELD", "field": field})
            elif field == "camera_enabled":
                if isinstance(value, bool) and (not value or camera_allowed):
                    plan.append(("camera_enabled", "camera_enabled", value))
                else:
                    return JSONResponse(status_code=400, content={
                        "ok": False, "error": "INVALID_FIELD", "field": field})
            elif field in SETTINGS_INT_FIELDS:
                attr, mul, lo, hi = SETTINGS_INT_FIELDS[field]
                if isinstance(value, bool) or not isinstance(value, (int, float)) \
                        or not (lo <= value <= hi):
                    return JSONResponse(status_code=400, content={
                        "ok": False, "error": "INVALID_FIELD", "field": field})
                plan.append((field, attr, value if attr == "debounce_default" else int(round(value * mul))))
            else:
                return JSONResponse(status_code=400, content={
                    "ok": False, "error": "UNKNOWN_FIELD", "field": field})

        return plan

    def apply_settings(plan):
        for _, attr, value in plan:
            if attr == "__debounce_away":
                cfg.debounce["away"] = float(value)
            else:
                setattr(cfg, attr, value)

    def _valid_hhmm(v) -> bool:
        """HH:MM 24h 制，含范围校验（25:00 形状合法但语义非法）。"""
        import re as _re
        if not (isinstance(v, str) and _re.fullmatch(r"\d{2}:\d{2}", v)):
            return False
        h, m = int(v[:2]), int(v[3:])
        return 0 <= h < 24 and 0 <= m < 60

    # ---------- WebSocket ----------
    @app.websocket("/ws")
    async def ws_endpoint(ws: WebSocket):
        await ws.accept()
        await hub.add(ws)
        try:
            # 初次连接尚无喝水事件，跨日重连时缓存也可能仍是昨天的值。
            await ws.send_json({**hub.hello(), "drink": drinks.snapshot()})
            while True:
                await ws.receive_text()              # v0.1 前端不发消息，收到即忽略
        except WebSocketDisconnect:
            pass
        except Exception:
            log.debug("WS 异常断开", exc_info=True)
        finally:
            await hub.remove(ws)

    # ---------- 只读查询 ----------
    @app.get("/api/state")
    async def get_state():
        spot = getattr(app.state, "spot", None)
        # drink（协议 v0.2 增 2）：当日喝水次数。快照合并由 hub 吃 state 事件，
        # 这里直接展开一份保证 REST 首查即有（WS hello 同样读取当前账本）。
        return {"v": 1, "type": "state", "ts": now_ms(), **hub.snapshot(),
                "drink": drinks.snapshot(),
                "sitting_today": sitting_today.snapshot(),
                "capabilities_ready": {
                    "calibrated": calib.done,
                    "camera_error": (getattr(app.state.source, "last_error", None)
                                     or (spot.last_error if spot else None))}}

    @app.get("/api/history/daily")
    def get_daily_history():
        return {"v": 1, "days": app.state.store.daily_history(now_ms())}

    @app.get("/api/history")
    async def get_history(
        from_: int | None = Query(None, alias="from"),
        to: int | None = Query(None, alias="to"),
        kind: str | None = None,           # 本站扩展，协议未定义
        limit: int = 5000,                 # 本站扩展，安全阀
    ):
        """历史查询（`接口协议.md` §4.1，随 v0.1 冻结）。

        ⚠️ `from` 是 Python 保留字，参数只能写作 `from_`。**必须**用
        `Query(alias="from")` 把它对外暴露成 `from` —— FastAPI 按参数名匹配
        查询串，不写 alias 的话协议要求的 `?from=` 会被静默忽略、退回查全量。
        """
        store: Store = app.state.store
        t = to or now_ms()
        f = from_ if from_ is not None else t - HISTORY_MAX_RANGE_MS
        if t - f > HISTORY_MAX_RANGE_MS:
            raise HTTPException(status_code=400, detail="RANGE_TOO_WIDE")
        return {"v": 1, "from": f, "to": t,
                "samples": store.query_snapshots(f, t, kind, limit)}

    @app.post("/api/calibration/reset")
    async def reset_calibration():
        calib.reset()
        rules.baseline_neck_deg = None
        return {"ok": True, "calibrated": False}

    # ---------- 坐姿抽检（2026-11-16 新增，协议未定义 → 属「只增不改」的增）----------
    @app.get("/api/sitting/latest")
    async def sitting_latest():
        """最近一次抽检的结果快照（只读，不触发新抽检）。"""
        spot = getattr(app.state, "spot", None)
        if spot is None:
            return {"v": 1, "enabled": False, "model_ready": False,
                    "camera_ready": False, "result": None,
                    "last_error": camera_status()}
        return {"v": 1, "enabled": True, **spot.snapshot()}

    @app.get("/api/sitting/history")
    async def sitting_history(
        from_: int | None = Query(None, alias="from"),
        to: int | None = Query(None, alias="to"),
        # 60s 一条 → 一天 1440 条。默认值必须覆盖一天，否则出日报时会被静默截断
        # 成最近 200 条（约 3.3 小时）而调用方看不出少了。
        limit: int = 2000,
    ):
        """按 ts 升序返回历史抽检记录（人机课 M2 报告的数据来源）。

        `truncated=true` 表示被 limit 截断了，报告里必须说明统计窗口。
        """
        store: Store = app.state.store
        t = to or now_ms()
        f = from_ if from_ is not None else t - HISTORY_MAX_RANGE_MS
        if t - f > HISTORY_MAX_RANGE_MS:
            raise HTTPException(status_code=400, detail="RANGE_TOO_WIDE")
        rows = store.query(f, t, "sitting", limit)
        rows.reverse()                      # store 返回倒序，对外统一升序
        return {"v": 1, "from": f, "to": t, "count": len(rows),
                "truncated": len(rows) >= limit, "items": rows}

    @app.post("/api/sitting/check")
    async def sitting_check():
        """手动触发一次抽检（调试/补拍用）。真正的结果稍后从 latest 取。"""
        spot = getattr(app.state, "spot", None)
        if spot is None:
            raise HTTPException(status_code=409, detail="SITTING_DISABLED")
        if not spot.estimator.ok:
            raise HTTPException(status_code=503, detail="MODEL_UNAVAILABLE")
        spot.trigger()
        return {"ok": True, "interval_sec": spot.interval,
                "message": "已触发一次抽检，约 1 秒后查 GET /api/sitting/latest"}

    @app.get("/api/health")
    async def health():
        spot = getattr(app.state, "spot", None)
        return {"ok": True, "version": "0.1.0", "clients": hub.client_count,
                "calibrated": calib.done, "sim": sim,
                # D-016：真实姿态只来自抽检；"sim" 是 --sim 合成数据，None = 没有姿态源
                "pose_source": ("sim" if sim else
                                ("spot_check" if (spot is not None
                                                  and spot.estimator.ok
                                                  and spot.classifier.ok)
                                 else None)),
                "sitting": {
                    "enabled": spot is not None,
                    "model_ready": bool(spot and spot.estimator.ok),
                    "classifier_ready": bool(spot and spot.classifier.ok),
                    "rounds": spot.rounds if spot else 0,
                    "interval_sec": spot.interval if spot else None,
                    "last_error": spot.last_error if spot else None,
                }}

    @app.get("/api/token")
    async def token():
        """配对令牌：打印在控制台 / 展示二维码给手机扫。"""
        return {"token": cfg.token,
                "endpoint": f"/api/ingest/health",
                "example_header": f"X-Xiaoqi-Token: {cfg.token}"}

    LOOPBACK_HOSTS = {"127.0.0.1", "::1"}

    @app.post("/api/token/reset")
    async def token_reset(request: Request):
        """重置配对令牌（UC-08，协议 v0.2 增 5）。

        仅本机回环可调——重置属高敏操作，局域网内任意设备不应能重置。
        另加 CSRF 双防护（12-15 pi 审核第 7 条：回环判定只看 TCP 对端，
        浏览器里任意网页可发 no-cors 简单请求把对端变成受害者本机）：
        - Content-Type 必须 application/json → 触发 CORS 预检，no-cors 简单
          请求发不出来；
        - Sec-Fetch-Site 必须是 same-origin/none（Chrome/Edge/Firefox 均带，
          老浏览器缺失时放行——那一代也没有 PNA，攻击面收敛到极旧浏览器）。
        旧令牌立即失效：手机端再上报会 401 BAD_TOKEN，需重新扫码/手填。
        """
        host = request.client.host if request.client else ""
        if host not in LOOPBACK_HOSTS:
            return JSONResponse(status_code=403,
                                content={"ok": False, "error": "LOOPBACK_ONLY"})
        if (request.headers.get("content-type") or "").split(";")[0].strip() \
                != "application/json":
            return JSONResponse(status_code=403,
                                content={"ok": False, "error": "CSRF_CHECK"})
        site = request.headers.get("sec-fetch-site")
        if site is not None and site not in ("same-origin", "none"):
            return JSONResponse(status_code=403,
                                content={"ok": False, "error": "CSRF_CHECK"})
        cfg.token = secrets.token_urlsafe(16)   # 与 load_config 同一生成器
        return {"ok": True, "token": cfg.token}

    # ---------- 前端静态托管（交付形态：一条命令起全部）----------
    if cfg.frontend_dist:
        app.mount("/", StaticFiles(directory=str(cfg.frontend_dist), html=True),
                  name="frontend")

    @app.exception_handler(Exception)
    async def _on_error(request, exc):
        log.exception("未处理异常 %s", request.url.path)
        return JSONResponse(status_code=500,
                            content={"ok": False, "error": "INTERNAL",
                                     "message": str(exc)})

    return app


def run(sim: bool = False, host: str | None = None, port: int | None = None,
        config: str | None = None) -> None:
    import uvicorn

    cfg = load_config(config)
    app = create_app(cfg, sim=sim)
    banner = f"""
┌──────────────────────────────────────────────┐
│ 小栖 · 后端   {'[模拟链路 --sim]' if sim else '[摄像头链路]':<16}            │
│  前端/WS   ws://{host or cfg.host}:{cfg.port}/ws             │
│  手机上报  POST /api/ingest/health           │
│  配对令牌  {cfg.token:<38}│
│  历史查询  GET  /api/history                 │
│  坐姿抽检  GET  /api/sitting/latest          │
│            周期 {getattr(cfg, 'sitting_interval_sec', 60):>3}s（{('启用' if getattr(cfg, 'sitting_enabled', False) else '关闭'):<4}）           │
└──────────────────────────────────────────────┘"""
    print(banner)
    uvicorn.run(app, host=host or cfg.host, port=port or cfg.port,
                log_level="info")
