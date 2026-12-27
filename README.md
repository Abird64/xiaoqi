# 小栖 · 健康陪伴

小栖是一只住在三维书房里的猫头鹰。点击水杯记一杯水，抬头看挂历上的步数，或者看看书架上的盆栽离开花还差多少步。

[50 秒产品宣传片](演示视频/小栖-产品宣传片.mp4) · [2 分钟功能演示](演示视频/小栖-功能演示.mp4) · [期末联调记录与复现步骤](docs/03-验收与实测/期末联调.md)

[![小栖和它的书桌](演示视频/封面.jpg)](演示视频/小栖-产品宣传片.mp4)

<p>
<img alt="status" src="https://img.shields.io/badge/status-M2·判定调校中-orange">
<img alt="platform" src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux-blue">
<img alt="stack" src="https://img.shields.io/badge/stack-Python%20%2B%20Three.js-informational">
<img alt="license" src="https://img.shields.io/badge/license-TBD-lightgrey">
</p>

---

## 这是什么

长期伏案的人有一个共同的问题：**身体的状态在发生，人却毫无感知**。
驼背、久坐、忘记喝水、步数偏低——这些数据分散在不同设备和 App 里，而传统的弹窗提醒
要么被无视，要么被直接关掉。

小栖换了一个思路：不做一个「检测驼背的工具」，而是做一个**可以住进去的房间**。

- 点击墙上的拱形镜，选择「打开摄像头」查看本机预览与最近一次坐姿抽检结果。画面只在本机内存中处理。
- 手机同步当天的累计步数，挂历和书架盆栽随之更新。
- 小栖会指向水杯、举杯和伸展。模拟模式还可演示敲键盘、休息和散步。

目标是让人**愿意看着它**，从而主动调整状态。

> 它**不是**：医疗级姿态检测仪器、又一个弹窗提醒软件、一个堆砌功能的「AI 健康管理平台」。

---

## 核心功能

| 优先级 | 功能 | 说明 |
|---|---|---|
| **P0 必做** | 姿态感知 | 摄像头每 60s 抽一帧，Lightweight OpenPose 估计 18 个关键点，**坐姿分类模型**判定 `normal` / `abnormal`（异常含驼背、歪头等），配关键点守卫（D-018） |
| **P0 必做** | 低多边形 3D 房间世界 | 卡通小房间（墙角 + 桌椅 + 电脑），包含昼夜光照和物件交互 |
| **P0 必做** | 状态驱动 | 状态机 + 有限套动画 + 过渡补间，**不**做逐帧骨骼绑定 |
| **P1 重要** | 行为记录 | 桌面前台应用统计未接通，Wayland 方案待定 |
| **P1 重要** | 定时健康提醒 | 真机按连接时间提醒起身，模拟模式按合成状态提醒 |
| **P2 增强** | 手机多源数据 | 步数与应用时长经 Android App（[`android/`](android/README.md)）上报；电脑屏新增「应用时长」标签（昼夜背景 + 24 小时柱状图 + 使用排行 + 各时段应用时长/占比）和概览卡片 |

### 姿态判定（坐姿分类模型，D-018 · 2026-12-16）

- **采样**：不做实时推理。抽检线程每 60 秒抓一帧摄像头画面，用 Lightweight OpenPose（CPU，见 D-014 性能记录）出 18 个关键点。
- **守卫**：关键点过少（`too_few_kpts`）、识别不到鼻子或双眼（`missing_face_kpts`）、头部贴边出画（`edge_clipped`）一律判 `unknown`，不送模型——训练数据没有头部出画样本，分布外样本让模型硬猜不可信。
- **判定**：67 维几何特征 → `PostureMLP`（5 种子集成，checkpoint `backend/models/posture_model.pt` **随仓库提交**，clone 即有），输出 `normal` / `abnormal` 与预测概率；阈值默认 0.5（`sitting.posture_threshold` 可调）。异常不细分：驼背、歪头等都归 `abnormal`。
- **与状态机的关系**：抽检走**独立通路** `type:"sitting"`，不进状态机（D-016）；`pose_state` 六枚举仍只用于 `type:"state"` 帧 / `--sim` 模拟通路。字段语义见协议 §3.6。
- **可逆**：旧绝对阈值判定 `sitting_rules.classify` 保留未删，可随时切回。

> ⚠️ 模型 16 视频留一 acc 0.895、正常类精确率约 0.69（D-018）——**不能当成已解决**。补数据、建独立测试集、AC-07 真机 30 分钟实测是 M2 的主要工作。

---

## 系统架构

```
┌──────────────────────────────────────────────────────────┐
│  呈现层（前端 · 浏览器）                                  │
│  Three.js + glTF low-poly 模型 + 动画片段混合             │
│  ── 3D 房间世界（不达标降级 2.5D）｜健康伙伴角色           │
└──────────────────────┬───────────────────────────────────┘
                       │ WebSocket 实时推状态 / HTTP 接口收手机上报
┌──────────────────────▼───────────────────────────────────┐
│  计算层（后端 · Python）                                  │
│  FastAPI + LW 姿态抽检 + 坐姿分类模型 + 状态机 + 提醒调度 + SQLite │
└──────────────────────┬───────────────────────────────────┘
                       │
┌──────────────────────▼───────────────────────────────────┐
│  输入源（三路数据）                                        │
│  ① 外置 USB 摄像头 → 姿态   ② Windows 前台应用 → 行为      │
│  ③ Android App → 步数 + 手机应用时长（HTTP 上报）             │
└──────────────────────────────────────────────────────────┘
```

### 技术选型

| 层 | 选型 |
|---|---|
| 感知（姿态） | Lightweight OpenPose（CPU，60s 周期抽检）+ 坐姿分类模型 `PostureMLP`（67 维特征 → 5 种子 MLP 集成，D-018） |
| 感知（行为） | pywin32 / psutil（Windows 前台应用）；Linux 用 X11 `XGetInputFocus` / `xdotool`（Wayland 需 `xdg-desktop-portal`，未落地，见 D-015） |
| 感知（手机） | Android 原生 App（[`android/`](android/README.md)，D-009）：`TYPE_STEP_COUNTER` → `POST /api/ingest/health`（`source=android-app`，60s 幂等）；`UsageStatsManager` 的当日应用时长随同一次上报发送 `screen_minutes` / `screen_hourly` / `top_apps` / `hour_apps`（排行带应用显示名），未授权时不上报 |
| 后端 | Python + FastAPI + WebSocket |
| 前端 | Three.js + 程序化 low-poly 场景 + glTF / 动画片段混合（3D 房间世界已落地，见 `frontend/src/scene/`） |
| 存储 | SQLite（本地） |
| 平台 | Windows（组员机）/ Linux（本机 Ubuntu · Wayland 开发与验收）+ 外置 USB 摄像头 |

> 选择 Web 前端的原因：多媒体展示的舞台在前端，「花哨 / 打破常规布局」比桌面程序容易做，
> 也更贴合「非普通软件」的气质。

---

## 里程碑

先通，再美。

1. **M1 · 工具导通** —— 摄像头 → 姿态判定 → 房间 / 角色状态切换（先不做动画补间）
2. **M2 · 判定调校** —— 实测阈值，校准误报 / 漏报（预留充足时间）
3. **M3 · 呈现层** —— 健康伙伴多状态动画 + 3D 房间世界视觉 + 信息可视化
4. **M4 · 打磨与交付** —— 报告 / 演示 / 答辩

---

## 项目状态

**当前阶段：M2 · 判定调校（分类模型已接入，实测与补数据进行中）**

- [x] M1 · 工具导通：摄像头 → 抽检判定 → 前端呈现全链路跑通
- [x] 项目骨架落地（`backend/` 按 D-007 单进程事件总线）；姿态源收敛为 LW 抽检 + `--sim`（D-016）
- [x] 接口协议 v0.2 收官：喝水计数、久坐当日统计、提醒引擎真链路、令牌重置
- [x] Android 端：步数 + 应用时长上报（D-009，[`android/`](android/README.md)）
- [x] 坐姿判定升级为分类模型：67 维特征 MLP 5 种子集成，`normal` / `abnormal`（D-018）
- [x] 前端 3D 房间世界 + 健康伙伴（森林猫头鹰）多状态呈现
- [ ] M2 判定调校：补训练数据、建独立测试集、AC-07 真机 30 分钟实测
- [ ] 桌面行为采集（P10 / D-015）
- [ ] 仓库 License（P6）

> 进度 / 分工的细粒度状态看[腾讯文档](https://docs.qq.com/aio/DWnRRSmRXYUdIbHRw)看板（D-006：GitHub 只留技术）。

---

## 本地运行（Windows / Linux 通用，命令按平台）

```bash
# —— 后端 ——
cd backend
python -m venv .venv                      # 只做一次
# Linux:
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m xiaoqi --sim --port 8000    # 无摄像头：接口 + WS 全通
.venv/bin/python -m xiaoqi --port 8000          # 真摄像头
# Windows:
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python -m xiaoqi --sim --port 8000
.venv\Scripts\python -m xiaoqi --port 8000
```

- 演示/验收可加 `--demo`（例如 `python -m xiaoqi --demo --port 8000`）：使用临时数据库，带七日步数和今日手机应用时长示例，退出后清理。`--sim` 只模拟姿态，不伪造手机数据。
- 摄像头后端按平台自动选（Windows DSHOW → MSMF → ANY，Linux V4L2 → ANY），见 `backend/xiaoqi/vision/camera_util.py`；不要在业务代码里写 `CAP_*`。
- 姿态只能来自坐姿抽检：`torch` + `torchvision`（CPU 版）与 LW 仓库、权重是**必需**依赖，步骤见 [`backend/models/README.md`](backend/models/README.md)。坐姿分类模型 checkpoint（`posture_model.pt`）随仓库提交，clone 即有，无需额外下载。都没准备好时后端照常起服务，但**没有姿态数据**（`GET /api/health` 的 `sitting.model_ready=false` / `sitting.classifier_ready=false`、`pose_source=null`，`last_error` 写明缺哪一步），不会降级到其它姿态源（D-016）；`--sim` 仍可无摄像头开发前端。
- 前端：`cd frontend && npm install && npm run dev`（`?ws=ws://127.0.0.1:8000/ws` 指向后端）。

---

## Android 手机端（W11）

完整工程在 [`android/`](android/README.md)：统计当日步数与当日应用使用时长，按协议 `POST /api/ingest/health`
（`X-Xiaoqi-Token`、`source=android-app`）上报，电脑端房间通过现有 WebSocket 自动刷新。

```powershell
# 构建 APK（Windows：JDK 17 + Android SDK 34，无需 Gradle/联网）
cd android
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\build-apk.ps1

# 安装
adb install -r release\xiaoqi-steps-1.0.0.apk
```

App 设置页填 `http://<电脑局域网 IP>:8000` 与后端控制台/`/api/token` 的令牌；手机与电脑需同一 Wi-Fi。
没有摄像头/姿态依赖时，可用零依赖联调面板验证手机→网页链路：

```powershell
cd android
python tools\dev_server.py --port 8765 --token xiaoqi-demo
```

已知边界：应用时长需要手机端开启「使用情况访问权限」，未授权时不上报，电脑端显示「—」而不是 0；APK 为调试签名；首次安装从 0 开始计步。
详细说明、测试与真机验收清单见 [`android/README.md`](android/README.md) 和 [`android/docs/`](android/docs/README.md)。

---

## 文档

| 去哪 | 看什么 |
|---|---|
| **[`docs/`](docs/README.md)** | 技术层：系统架构、接口协议、需求与验收标准、决策记录 |
| **[腾讯文档](https://docs.qq.com/aio/DWnRRSmRXYUdIbHRw)** | 进度层：看板（数据表格）、四人分工、路线图 |
| 作者的 Obsidian 知识库 | 个人课程材料（**不进本仓库**，代码与知识库分离） |
