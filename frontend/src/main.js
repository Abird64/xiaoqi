/**
 * 前端入口 —— XQ-003「M3-1 房间骨架补齐」+ XQ-009「视觉精修 + HUD 重设计」
 * owner: A（张鹏）
 *
 * 装配顺序：渲染器 → 场景 → 相机/控制器 → 房间 → HUD → 渲染循环。
 * 渲染循环用 setAnimationLoop（而不是 rAF 裸调用），方便以后接 XR / 统一暂停。
 *
 * M3-1 本轮改动：
 *   1. 开 shadowMap（PCFSoftShadowMap）—— XQ-008 时只铺了 receiveShadow，没开阴影，
 *      家具进来后没有影子，房间「飘」着不像基准图
 *   2. toneMapping 换成 ACESFilmic —— 暖主光 + 冷天光两种强光直接相加会过曝
 *   3. 机位从 (4.4, 3.2, 4.8) 调到与基准图一致的角落透视
 *   4. 背景色改成雾化的蓝灰，与落地窗外的城市天色衔接（原来深灰 #171a20 与窗景脱节）
 *
 * XQ-009 改动：
 *   5. HUD 重设计（伙伴状态卡 + 演示工具条），URL 参数 ?state= / ?hud=0
 *   6. 工具条 → viewer.flyTo 镜头跳转 + 物件高亮脉冲（演示辅助层，入口仍是点物件）
 *
 * XQ-006 改动（手机步数同步的电脑端呈现）：
 *   7. 接后端 WS /ws：hello/state 里的 pose → 伙伴状态卡，phone → 今日步数卡
 *   8. 挂历正面叠一张 CanvasTexture 卡面，房间视角下也能看到当日步数
 *   9. URL 参数：?live=0 关掉 WS（纯离线演示）、?ws=<host|url> 换后端
 */
import * as THREE from 'three';
import './style.css';
import { NAME } from './scene/materials.js';
import { createRoom } from './scene/room.js';
import { createPartner, PARTNER_STATES } from './scene/partner.js';
import { createViewer, DEFAULT_CAM } from './viewer.js';
import { createHud } from './hud.js';
import { createCalendarFace } from './scene/calendarFace.js';
import { createLive } from './live.js';
import { setupStudio } from './studio.js';
import { describePhone } from './steps.js';
import { createInteract } from './interact.js';
import { createDaylight } from './daylight.js';
import { createScreenPanel } from './screen-panel.js';
import { createPlantGrowth } from './scene/plant-growth.js';

const params = new URLSearchParams(location.search);
const FLAGS = { free: params.get('free') === '1' }; // relaxPolar/restorePolar 与 viewer 共用的 free 判定
// 数值型 URL 参数：缺省 / 非数字 → undefined（沿用默认机位）
const num = (key) => {
  const raw = params.get(key);
  if (raw === null || raw.trim() === '') return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
};

// ---- 渲染器 ----
const canvas = document.querySelector('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });

// M3-1：开阴影。PCFSoftShadowMap —— 基准图阴影柔和无强反射（渲染图反推）。
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// 暖主光 + 冷天光同场，两盏强光直接相加会过曝，基准图的高光已被压住。
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15; // 实测 1.0 偏暗，基准图整体亮一档

// ---- 场景 ----
const scene = new THREE.Scene();
// 与窗外天色衔接：镜头推近时窗景与背景不脱节
scene.background = new THREE.Color(0x8fa5bd);

// ---- 相机 / 控制器 ----
const viewer = createViewer(canvas, {
  azimuth: num('az'),
  elevation: num('el'),
  distance: num('dist'),
  free: FLAGS.free, // 解除视角扇区锁（调试/取证用；relaxPolar 同源）
});

// ---- 房间 ----
const room = createRoom({ grid: params.get('grid') !== '0' });
scene.add(room);

// ---- 健康伙伴（XQ-004）----
// 站在椅子左前方、面向房间内（≈ 相机方向），这样从默认机位看得到正脸：
// 房间的椅子朝 -z（对着桌子），若让它坐进椅子，默认机位看到的会是后脑勺。
// 身高 1.2 m：坐在桌上会挡住显示器，站在地上放 1.0 m 又太不起眼（默认机位下只有 6% 画面高）。
// 位置按默认机位 (3.0, 1.8, 1.8) → (-2.2, 1.0, -1.6) 的视锥调过，见 frontend/README。
const partner = createPartner({ height: 1.15 });
// 应用 Studio 精调坐姿与位置
partner.group.position.set(-2.024, 0.25, -1.45);
partner.group.rotation.set(0, 1.571, 0);
room.add(partner.group);


// ---- 挂历正面：当日步数卡面（XQ-006） ----
// 日历是「当日健康概览」的物件位（UC-04），文字只能走贴图 —— 相机一动 HTML 覆盖层就穿帮。
const calendarFace = createCalendarFace();
const calendarGroup = room.getObjectByName(NAME.calendar);
if (calendarGroup) calendarGroup.add(calendarFace.mesh);

// ---- 盆栽步数养成（界面原型场景 8：步数的拟物载体，FR-13） ----
// 离散 4 阶段（种子/发芽/小苗/开花），成长值 = 近 7 天每日末步数之和 + 今日实时值。
// 历史走 GET /api/history（UTC+8 墙钟分日）；拉不到时停在种子，不假装开花。
const plantGrowth = createPlantGrowth(room.getObjectByName(NAME.plant), {
  onStageChange(label, total) {
    hud.showToast(`盆栽成长 → ${label}（近 7 天累计 ${total.toLocaleString()} 步）`);
    setTimeout(() => pulse('plant'), 300);
  },
});
plantGrowth.refreshFromHistory();
setInterval(() => plantGrowth.refreshFromHistory(), 10 * 60_000); // 历史部分 10 分钟刷新一次

// ---- HUD ----
const initialState = params.get('state') || 'upright';
const hud = createHud({
  onTool: handleTool,
  onCalibrate: handleCalibrate,
  onDrink: () => markDrank(), // 水杯卡「记一杯」：显式动作才 POST（点击水杯≠记录）
  initialState,
  // 演示工具条降级为调试辅助（界面原型原则二：入口 = 物件，不是胶囊按钮）。
  // 默认隐藏；?hud=1 显式打开（验收/调试用）。
  showToolbar: params.get('hud') === '1',
});
hud.setState(initialState);
partner.setState(initialState);

// 演示用：数字键 1–6 直接切伙伴状态（1 坐直 2 驼背 3 伏案 4 离开 5 喝水 6 检测中）。
// 只改姿态与状态卡，不碰镜头；HUD 工具条是业务入口，这里是录屏/答辩的快捷方式。
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const idx = Number(e.key) - 1;
  if (!Number.isInteger(idx) || idx < 0 || idx >= PARTNER_STATES.length) return;
  const next = PARTNER_STATES[idx];
  partner.setState(next);
  hud.setState(next);
});

// ============================================================
// XQ-006 数据链：WS /ws → 伙伴状态 / 今日步数
// ============================================================

/** WS 上的 phone 快照（hello 全量 / state 增量）；null = 还没收到过手机数据 */
let phone = null;
/** ?live=0 → 纯离线演示：不连 WS，步数卡停在「无数据」 */
const liveEnabled = params.get('live') !== '0';
let liveConnected = false;
let everOpened = false;

/**
 * 展示层用的「是否连着数据源」：首帧还在握手时别急着写「未连接」，
 * 否则页面刚打开的一瞬间卡片会闪一下「未连接数据源」再变回「等待手机同步」。
 */
function connectedForDisplay() {
  if (!liveEnabled) return true;
  return liveConnected || !everOpened;
}

/** phone 快照 → 三态文案；同一次刷新里 HUD 卡片与挂历卡面用同一份判定 */
function renderPhone() {
  const view = describePhone(phone, { now: Date.now(), connected: connectedForDisplay() });
  hud.setSteps(view);
  calendarFace.update(view);
  plantGrowth.updateFromSteps(view.steps); // 盆栽只绑步数（一物一职责）
  return view;
}

/** 最近一次服务端姿态：伙伴「举杯」动画结束后回到真状态（不写死坐直） */
let lastPoseState = 'upright';
function applyPose(pose) {
  if (pose && typeof pose === 'object' && pose.state) {
    lastPoseState = pose.state;
    hud.setState(pose.state);
  }
}

function applySitting(msg) {
  // 坐姿抽检：单帧绝对阈值结果，只喂 HUD 的抽检行，不进伙伴状态
  hud.setSitting(msg);
}

function applyHello(msg) {
  if ('phone' in msg) phone = msg.phone ?? null; // 全量快照：没有 phone 就是没有手机数据
  applyPose(msg.pose);
  if ('sitting' in msg) applySitting(msg); // 快照里没有抽检结果时也只刷新抽检行
  if ('drink' in msg) { drink = msg.drink ?? null; renderCalendarDrink(); } // 增 2：hello 全量
  renderPhone();
}

function applyState(msg) {
  if (msg.phone) phone = msg.phone; // 增量帧只带变化字段
  if (msg.drink) drink = msg.drink; // 增 2：POST 后服务端广播的当日次数
  applyPose(msg.pose);
  renderPhone();
  renderCalendarDrink();
}

const REMINDER_TEXT = { water: '该喝水了', standup: '该起身活动一下', focus: '专注时段结束' };

/** 闹钟「到点作响/跳起」（原型场景 3）：摇铃 1.8s 衰减，渲染循环里驱动 */
let clockShakeUntil = 0;
function ringClock() {
  clockShakeUntil = performance.now() + 1800;
}

function handleReminder(msg) {
  const kind = msg.kind;
  hud.showToast(msg.text || REMINDER_TEXT[kind] || '伙伴有提醒');
  // 物件化提醒（原型：喝水提醒=伙伴指向水杯、闹钟作响；均不弹窗 BR-07）
  if (kind === 'water') {
    setTimeout(() => pulse('mug'), 300); // 水杯高亮：去看它
  }
  if (kind === 'water' || kind === 'standup') {
    ringClock(); // 闹钟承载久坐/喝水倒计时，到点作响
  }
  // focus（久用屏幕）只 toast：闹钟是坐姿/喝水位的物件，屏幕的事归电脑屏
}

/** 链路异常提示（FR-16：对应链路物件表现异常，其余照常）——error 消息此前被静默吞掉 */
const WS_ERROR_TEXT = {
  POSE_LOST: '摄像头异常：姿态抽检暂停（其余功能照常）',
};

function handleWsError(msg) {
  hud.showToast(WS_ERROR_TEXT[msg.code] || `链路异常：${msg.code || '未知'}`);
}

function handleStatus(status) {
  const was = liveConnected;
  liveConnected = status === 'open';
  if (liveConnected) everOpened = true;
  hud.setConnected(liveConnected);
  if (was !== liveConnected) {
    hud.showToast(liveConnected ? '已连上数据源' : '数据连接中断 · 重试中');
  }
  renderPhone();
}

/** ?ws= 可写完整 ws:// 地址、路径，或只写 host:port（vite dev 代理时最省事） */
function resolveWsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const override = params.get('ws');
  if (override) {
    if (/^wss?:\/\//i.test(override)) return override;
    if (override.startsWith('/')) return `${proto}//${location.host}${override}`;
    return `${proto}//${override.replace(/^\/+/, '')}/ws`;
  }
  return `${proto}//${location.host}/ws`;
}

renderPhone(); // 首帧先按「无数据」渲染，WS 连上之前卡片也不空着
// 相对时间与 15 分钟 stale 判定会随时间漂移，光等 WS 帧不会自己更新
setInterval(renderPhone, 10_000);

const live = liveEnabled
  ? createLive({
      url: resolveWsUrl(),
      onStatus: handleStatus,
      onHello: applyHello,
      onState: applyState,
      onSitting: applySitting,
      onReminder: handleReminder,
      onError: handleWsError,
    })
  : null;

// 关标签页时主动断开，别让服务端留一堆死连接
window.addEventListener('pagehide', () => live?.close());

// ============================================================
// XQ-009 演示工具条：镜头快捷跳转 + 物件高亮
// ============================================================

/** 球面机位 → 直角坐标，与 viewer.applyOrbit 同一套公式（Spherical(radius, phi, theta)） */
function orbitPos({ target, azimuth, elevation, distance }) {
  const spherical = new THREE.Spherical(
    distance,
    THREE.MathUtils.degToRad(90 - elevation),
    THREE.MathUtils.degToRad(azimuth),
  );
  return new THREE.Vector3(...target)
    .add(new THREE.Vector3().setFromSpherical(spherical))
    .toArray();
}

/**
 * 工具条是**演示辅助层**（可逆假设 A-2）：帮演示人快速到达某个物件，
 * 功能入口本身仍是「点物件」（界面原型原则二）。各机位按 room.js 布局估算。
 */
const VIEWS = {
  // default 的唯一真相源在 viewer.js DEFAULT_CAM（az/el/dist 口径），
  // 此前两处独立硬编码且 target 不一致，轮换视角切回 default 会跳机位。
  default:  { pos: orbitPos(DEFAULT_CAM), tgt: [...DEFAULT_CAM.target] },  // 房间总览
  desk:     { pos: [0.6, 1.45, -0.6], tgt: [-1.5, 0.85, -1.45] }, // 桌面近景
  chair:    { pos: [0.1, 1.35, -0.5], tgt: [-2.06, 0.8, -1.45] }, // 椅位小怪兽特写
  // mug/monitor/mirror/calendar 的落点按 room.js 实际世界坐标反推（此前 mug
  // 落点 (-2.45,0.78,-2.55) 还停在旧摆位，点击后镜头飞向左墙角空地）。
  // mug：桌面左前角 (-1.7,0.609,-0.55)，杯体中心 ≈ (-1.7,0.68,-0.55)。
  // 俯角 51°。陶瓷改玻璃杯后（用户定稿）壁透明，侧俯视就能同时读
  // 杯内液面与壁后水柱，不必再 65° 顶视清内壁沿。flyTo 落地仍放宽
  // minPolarAngle（见 relaxPolar）；水位读数以自动弹出的数据卡为准。
  mug:      { pos: [-1.46, 1.13, -0.28], tgt: [-1.7, 0.68, -0.55] },
  // monitor：屏面朝 -x（屏心 (-1.30,1.05,-1.43)），伙伴 (-2.02,·,-1.45) 正坐在
  // 屏前——-x 侧全部机位都在伙伴身体/头角里（pi 两轮截图复核：侧后
  // 0.45m/0.71m/颅顶上方三案全被挡）。几何上唯一干净的位：伙伴与显示器
  // 之间的桌前 (-1.7,1.35,-1.43)——正视屏面（沿法线 +x），伙伴整体在
  // 相机背后出画，读作「坐到桌前看屏」。
  monitor:  { pos: [-1.7, 1.35, -1.43], tgt: [-1.3, 1.05, -1.43] },
  // mirror：镜心 (-2.96,1.42,-0.356)（此前 tgt z=-0.55 偏了 0.19）。
  // 拉到 1.7m：椭圆镜半高 0.59m，vFOV 半角 21° 在 1.0m 处只罩 ±0.38m——
  // 顶底切边（pi 低危项）；1.7m 处罩 ±0.65m 全入画。
  mirror:   { pos: [-1.26, 1.42, -0.36], tgt: [-2.9, 1.42, -0.36] },
  // calendar：板心 (-2.97,1.92,-1.693)（此前 tgt z=-1.85 偏了 0.16）
  calendar: { pos: [-1.95, 1.95, -1.69], tgt: [-2.9, 1.92, -1.69] },
  camera:   { pos: [-0.4, 1.55, -1.45], tgt: [-1.30, 1.32, -1.45] }, // 小相机（显示器顶）
};
const VIEW_CYCLE = ['default', 'desk', 'chair']; // 「视角方式」循环序
let viewIdx = 0;

/** 工具 → 机位 / toast 文案（语义对齐界面原型第二节物件×功能表） */
const TOOL_MAP = {
  pc:       { view: 'monitor',  toast: '演示占位 · 电脑屏 = 设置/配对/导入/隐私容器（内容 XQ-006 填）' },
  config:   { view: 'monitor',  toast: '演示占位 · 提醒阈值/静默时段在电脑屏「设置」窗' },
  import:   { view: 'monitor',  toast: '演示占位 · 手动导入健康数据在电脑屏「导入」窗' },
  monitor:  { view: 'monitor',  toast: '演示占位 · 显示器 = 前台应用时长可视化位（XQ-006）' },
  mirror:   { view: 'mirror',   toast: '演示占位 · 镜子 = 坐姿校准入口（UC-01/07）' },
  // （pulse 删后 target 已是死字段：全表不再带 target）
  // 日历的 toast 不再写死：点它时读当前步数快照（见 calendarToast）
  calendar: { view: 'calendar', toast: null },
  mug:      { view: 'mug',      card: 'drink', toast: '水杯 · 数据卡看今日喝水，「记一杯」才记录' },
  camera:   { view: 'camera',   toast: '演示占位 · 小相机 = 隐私状态快捷入口（UC-10）' },
};

// 直达机位：?view=calendar / desk / ... —— 截图取证与演示脚本用（工具条之外的第二个入口）
const startView = params.get('view');
if (startView && VIEWS[startView]) {
  viewer.flyTo(VIEWS[startView].pos, VIEWS[startView].tgt, 1);
  relaxPolar(startView); // 特写机位俯角深于轨道上限，不同步放宽会被 update() 拍下来
  if (startView === 'monitor') fadePartnerForMonitor(true); // 直达 monitor 与点击路径同待遇
}

// monitor 特写时伙伴淡出（pi 三验方案 A）：pi 几何证明「看全屏不碰伙伴」
// 无解——屏 0.66×0.43 要 ≥0.56m 距离 → x≤-1.88 正好落在伙伴头里（头前沿
// x≈-1.75）。演示桌前视角时把伙伴整体淡到 8% 再回来，material 共享所以
// 按材质去重（traverse 会重复碰到同一材质）。
function setPartnerFade(target) {
  const mats = new Set();
  partner.group.traverse((o) => {
    if (o.isMesh && o.material) mats.add(o.material);
  });
  const list = [...mats];
  if (!list.length) return;
  // pi 终验小尾巴：transparent 只该在淡出期间为 true，恢复时还原原值，
  // 否则伙伴材质永久进透明管线（排序/渲染代价 + 潜在视觉副作用）
  if (target >= 1) {
    list.forEach((m) => {
      if (m.userData._wasTransparent !== undefined) m.transparent = m.userData._wasTransparent;
      m.opacity = 1;
      m.needsUpdate = true;
    });
  } else {
    list.forEach((m) => {
      if (m.userData._wasTransparent === undefined) m.userData._wasTransparent = m.transparent;
      m.transparent = true;
      m.opacity = target;
      m.needsUpdate = true;
    });
  }
}
function fadePartnerForMonitor(on) {
  setPartnerFade(on ? 0.08 : 1); // 瞬时切换（pi 终验：partnerFadeUntil 死赋值删掉，别留假注释）
}

/** 物件高亮脉冲：把组内所有带 emissive 的材质临时点暖，1100ms 后原样还原 */
function pulse(name, ms = 1100) {
  const obj = scene.getObjectByName(name);
  if (!obj) return;
  const mats = new Set();
  obj.traverse((o) => {
    if (o.isMesh && o.material && o.material.emissive) mats.add(o.material);
  });
  const list = [...mats];
  const prev = list.map((m) => m.emissive.getHex());
  list.forEach((m) => m.emissive.setHex(0xffd9a0));
  setTimeout(() => list.forEach((m, i) => m.emissive.setHex(prev[i])), ms);
}

/** 点「日历」时把当日步数念出来 —— 让演示现场不必凑近墙上的卡面 */
function calendarToast() {
  const v = renderPhone();
  const head = v.state === 'none' ? '今日步数：无数据' : `今日 ${v.value} 步`;
  // drink 初值 null（hello 不带 drink，只有 POST/WS state 帧后才赋值）——
  // 12-15 pi 审核抓的冷启动 TypeError：可选链
  const cups = drink?.count_today > 0 ? ` · 喝水 ${drink.count_today} 杯` : '';
  return `日历本 · ${head}${cups} · ${v.note}`;
}

// ============================================================
// UC-03 喝水链路（协议 v0.2 增 1/增 2）：点水杯 → POST /api/ingest/drink
// → WS state{drink} 回流 → 挂历卡面 / 日历 toast / 电脑屏概览共用一份 drink。
// 伙伴「举杯」只是本地动画（D-016：标记不改状态机），失败 toast 可重试（UC-03 E1）。
// ============================================================

/** WS / REST 都写的当日喝水快照；null = 后端未实现增 1/2（界面显「—」，不补 0） */
let drink = null;
/** 请求中标记：防连点重复 POST（后端有 60s 幂等兜底，这是体验层防抖） */
let drinkPosting = false;

async function markDrank() {
  if (drinkPosting) return;
  drinkPosting = true;
  try {
    const t = await fetch('/api/token').then((r) => r.json());
    const resp = await fetch('/api/ingest/drink', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Xiaoqi-Token': t.token },
      body: JSON.stringify({ device_id: 'frontend-mug' }),
    }).then((r) => r.json());
    if (resp.ok) {
      // 本地先乐观刷新（WS 回流也带同一份，双保险），伙伴举杯动画
      drink = { count_today: resp.count_today, last_ts: Date.now() };
      renderCalendarDrink();
      hud.setDrinkCard(normalizeDrink(drink)); // 数据卡若开着就地刷新
      partner.setState('drinking');
      setTimeout(() => partner.setState(lastPoseState), 2600);
      hud.showToast(resp.deduped
        ? `刚才已记过一杯 · 今日 ${resp.count_today} 杯`
        : `已记录 · 今日第 ${resp.count_today} 杯`);
    } else {
      hud.showToast(`喝水记录失败：${resp.error || '未知错误'}`);
    }
  } catch {
    hud.showToast('喝水记录失败 · 后端未连接');
  } finally {
    drinkPosting = false;
  }
}

/** 挂历卡面喝水行：count_today>0 才画，没数据不占位（A-04 同款纪律） */
/**
 * count_today 的「今日」口径校验：last_ts 还停在昨天 = 服务端已跨零点归零，
 * 但 WS 只在喝水时广播、不会主动推 drink=0——按 0 杯展示，别让昨天的
 * 4 杯留过午夜（pi 复核低危项）。后端不支持 drink（无 last_ts）时原样透传。
 */
function normalizeDrink(d) {
  if (!d) return d;
  const last = Number(d.last_ts);
  if (!Number.isFinite(last) || last <= 0) return d;
  // pi 三验：本地午夜在非 UTC+8 时区的浏览器会把「今天喝的」误清成 0。
  // 后端分日口径是 UTC+8 墙钟（见 GET /api/history 注释），前端对齐。
  // pi 终验补充：原先「offset+480 加减配对」的式子只在 UTC+8 本机成立
  // （setHours 清的是宿主钟面零点）。通用式：把时刻平移 +8h 得 UTC+8
  // 墙钟面 → setUTCHours(0) 清钟面零点 → 平移回真实时刻。
  const now = new Date();
  const shifted = now.getTime() + 8 * 3600e3;
  const shiftedMidnight = new Date(shifted);
  shiftedMidnight.setUTCHours(0, 0, 0, 0);
  const boundary = shiftedMidnight.getTime() - 8 * 3600e3;
  return last < boundary ? { count_today: 0, last_ts: d.last_ts } : d;
}

function renderCalendarDrink() {
  const d = normalizeDrink(drink);
  hud.setDrink(d);
  calendarFace.setDrink(d);
  updateMugWater(d);
}

/**
 * 杯中水位承载当日次数（原型场景 4「杯中水位表示今日喝了几杯」）：
 * 0 杯空杯、每杯 +1/4，4 杯满。drink 为 null（后端未连接/未实现）时
 * 保持建模初值，不假装空杯也不假装满杯（A-04：不造假数据）。
 * 水柱 local y ∈ [0.005, 0.063]（room.js buildMug，组内未缩放前）。
 */
function updateMugWater(d) {
  const water = scene.getObjectByName('mug-water');
  const surface = scene.getObjectByName('mug-surface');
  if (!water || !surface) return;
  const n = d && Number(d.count_today);
  if (!Number.isFinite(n)) return; // 未连接：藏水（空杯 = 不对今日杯数做任何主张）
  // （跨零点归零由 normalizeDrink 统一处理，这里只信传进来的口径）
  const full = n <= 0;
  water.visible = surface.visible = !full;
  if (full) return;
  const f = Math.min(n / 4, 1);
  water.scale.y = f;
  water.position.y = 0.005 + (0.058 * f) / 2; // 底面钉在 0.005，液面随 f 升
  surface.position.y = 0.005 + 0.058 * f + 0.0002;
}

// 工具条/点物件共用的极角放宽：特写机位俯角可能深于轨道上限 minPolarAngle
// 1.115（水杯要 55° 俯角才看得到杯内液面）。落地时放宽、拉远时恢复。
// 12-15 pi 三验抓的单位 bug：atan2 返回的是弧度，minPolarAngle 也是弧度，
// 之前「90 - pitch」按度算永远落 88~90° → min(1.115, ·) 恒取 1.115，函数成
// no-op（?view=mug 实测被轨道拍回）。极角 = π/2 − 仰角，直接弧度相减。
function relaxPolar(view) {
  if (FLAGS.free) return; // ?free=1 极角已全开（0.01），别再覆盖——与 minDistance 同坑
  const v = VIEWS[view];
  const dxz = Math.hypot(v.pos[0] - v.tgt[0], v.pos[2] - v.tgt[2]);
  const elevation = Math.atan2(v.pos[1] - v.tgt[1], dxz); // 仰角，弧度
  const needed = Math.PI / 2 - elevation - 0.01;
  // 只放宽不收紧：低仰角机位（desk/chair）算出的 needed 比轨道默认更严，
  // 那不是本函数的职责——取 min 保证 minPolarAngle 只会变松。
  viewer.controls.minPolarAngle = Math.min(1.115, Math.max(0.01, needed));
}
function restorePolar() {
  if (FLAGS.free) return;
  viewer.controls.minPolarAngle = 1.115; // 与 viewer.js 构造值一致（天花板线）
}

function handleTool(tool) {
  if (tool === 'stealth') {
    hud.setStealth(true);
    return;
  }
  if (tool === 'view') {
    viewIdx = (viewIdx + 1) % VIEW_CYCLE.length;
    // 统一走 goView：pi 终验抓的漏网——手改 currentView 绕过淡出管理，
    // monitor→「视角方式」回房间后残留一只 8% 半透明怪兽
    goView(VIEW_CYCLE[viewIdx]);
    hud.showToast(`视角方式 → ${VIEW_CYCLE[viewIdx]}`);
    return;
  }
  const m = TOOL_MAP[tool];
  if (!m) return;
  goView(m.view); // 统一走 goView：relaxPolar / monitor 伙伴淡出 / currentView 一处管
  if (m.card) {
    hud.showCard(m.card);
    if (m.card === 'drink') hud.setDrinkCard(normalizeDrink(drink));
  }
  hud.showToast(tool === 'calendar' ? calendarToast() : m.toast);
}

// ---- 自适应窗口 ----
// devicePixelRatio 在 resize 里重读：跨屏拖动（普通屏 ↔ 高分屏）时 dpr 会变，
// 只在启动读一次会让高分屏上的画面糊、或在低分屏上白白多渲染数倍像素。
function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height, false);
  viewer.resize(width, height);
}
window.addEventListener('resize', resize);
resize();

// ---- 渲染循环 ----
// r186 起 THREE.Clock 已标记废弃，改用 THREE.Timer（同样是「上一帧到这一帧」的秒数）
const timer = new THREE.Timer();
// ---- 闹钟摇铃（handleReminder → ringClock；1.8s 衰减摆动，结束复位） ----
const clockGroup = room.getObjectByName(NAME.clock);

// ---- 挡视线墙组动态隐藏（室内 3D 展示成熟做法，2026-12-07 张鹏定稿）----
// 单面剔除只保护 plane 墙；窗框/玻璃/城市贴图是体积与双面件，从背面仍会
// 渲染（「穿出去一半」的穿帮来源）。按相机位置整组切换 visible：相机在
// 哪面墙的外侧就藏哪组——永远看进房间，无穿帮面、无虚空背景。
// 用 key 去重：状态不变不碰 visible（每帧写 visible 会打断 three 的合批）。
// 墙壳隐藏阈值 = 箱钳内壁（viewer.js 的 BOX 3.05 / CEIL_Y 2.75）——
// 12-15 pi 审核：旧阈值 3.15/2.85 在箱钳（3.05/2.75）之外，相机永远到不了，
// 整个函数成死代码。对齐后「贴墙」机位（x=3.05）仍能触发对应墙隐藏。
const WALL_SHELLS = [
  { obj: scene.getObjectByName(NAME.wallRight), outside: (p) => p.x > 2.95 },
  { obj: scene.getObjectByName(NAME.wallFront), outside: (p) => p.z > 2.95 },
  { obj: scene.getObjectByName(NAME.window), outside: (p) => p.z < -2.95 }, // 整组：窗框+玻璃+城市
  { obj: scene.getObjectByName(NAME.wallLeft), outside: (p) => p.x < -2.95 },
  { obj: scene.getObjectByName(NAME.ceiling), outside: (p) => p.y > 2.75 },
  { obj: scene.getObjectByName('skirting-wall-right'), outside: (p) => p.x > 2.95 },
  { obj: scene.getObjectByName('skirting-wall-front'), outside: (p) => p.z > 2.95 },
].filter((s) => s.obj);
let wallShellKey = '';
function hideFacingWalls() {
  const p = viewer.camera.position;
  const key = `${p.x > 2.95}|${p.z > 2.95}|${p.z < -2.95}|${p.x < -2.95}|${p.y > 2.75}`;
  if (key === wallShellKey) return;
  wallShellKey = key;
  for (const s of WALL_SHELLS) s.obj.visible = !s.outside(p);
}

renderer.setAnimationLoop((timestamp) => {
  timer.update(timestamp);
  const dt = Math.min(timer.getDelta(), 0.1); // 切标签页回来时 dt 会很大，钳一下防止姿态瞬间跳到位
  partner.update(dt);
  viewer.update();
  daylight.apply(currentDayMinutes());
  hideFacingWalls();
  if (clockGroup) {
    const remain = clockShakeUntil - performance.now();
    clockGroup.rotation.z = remain > 0 ? Math.sin((performance.now() / 1000) * 40) * 0.06 * (remain / 1800) : 0;
  }
  hud.tick();
  renderer.render(scene, viewer.camera);
});

// 调试入口：开发期在控制台可直接改场景
// （F12 → __xiaoqi.scene.getObjectByName('room')）
// 只在开发期挂载 —— 生产构建带上它等于把内部对象对外暴露。
if (import.meta.env.DEV) {
  window.__xiaoqi = { THREE, scene, renderer, viewer, hud, partner };
}


// ---- 挂载小栖 3D 资产与场景工作室 (Studio) ----
// 开发者工具（多物件变换/导出 scene-layout.json），**默认隐藏**：
// 界面原型原则二「入口 = 物件」，演示画面里不该挂着编辑面板。
// ?studio=1 显式打开（调布局时用）。
if (params.get('studio') === '1') {
  setupStudio({
    scene,
    viewer,
    partner,
    room,
    onSave: (config) => {
      console.log('[Studio] 保存最新场景配置:', config);
    }
  });
}


// ============================================================
// 物件点击交互（界面原型原则二「入口 = 物件」；导航 = 镜头推近/拉远）
// ============================================================
// 电脑屏浮窗（用户定稿：不再把内容投影贴到屏幕 mesh 上——点击后镜头见屏
// 正面，内容用带电脑边框的浮窗承载；屏幕 mesh 本身只作 3D 里的「亮屏」）
const screenPanel = createScreenPanel({ onClose: () => fadePartnerForMonitor(false) });

/** 物件 → 动作：推近机位 + 浮卡/浮窗/提示（对齐界面原型 §二 物件×功能表）。
 *  点水杯只推近 + 出数据卡，「记一杯」是卡内显式动作——点击≠记录
 *  （点水杯可能只想看今日数据）。 */
const PICK_ACTIONS = {
  mug: { view: 'mug', card: 'drink' },
  monitor: { view: 'monitor', panel: 'computer' },
  calendar: { view: 'calendar', toast: 'calendar' },
  mirror: { view: 'mirror', card: 'calibrate' },
  'web-camera': { view: 'camera', card: 'privacy' },
  // （pulse 删后 target 已是死字段：全表不再带 target）
};

/** 当前机位名；工具条 / 点物件 / 拉远 都经 goView 更新（空白点击据此判断要不要拉远） */
let currentView = 'default';

function goView(name) {
  const v = VIEWS[name];
  if (!v) return;
  viewer.flyTo(v.pos, v.tgt);
  if (name === 'default') restorePolar(); // 拉远：恢复天花板线极角口径
  else relaxPolar(name);
  if (name === 'monitor') fadePartnerForMonitor(true); // 工具条/视角循环进 monitor 同样淡出
  else fadePartnerForMonitor(false);
  currentView = name;
}

/** 拉远回房间 + 收起所有浮层（界面原型：点空白 / Esc = 拉远） */
function pullBack() {
  screenPanel.close();
  hud.hideCard();
  goView('default');
}

async function refreshCalibrateState() {
  try {
    const s = await fetch('/api/state').then((r) => r.json());
    hud.setCalibrateState(
      s.capabilities_ready?.calibrated
        ? '已校准（换座位/换摄像头后可重置）'
        : '未校准（重置后保持端坐重新采样）'
    );
  } catch {
    hud.setCalibrateState('后端未连接，无法读取校准状态');
  }
}

/** 镜子卡「重新校准」：POST /api/calibration/reset（后端真实端点） */
async function handleCalibrate() {
  hud.setCalibrateState('已发送重置 · 保持端坐，系统将重新采样…');
  try {
    const resp = await fetch('/api/calibration/reset', { method: 'POST' }).then((r) => r.json());
    hud.setCalibrateState(resp.ok ? '基准已清空 · 保持端坐，等待重新采样' : '重置失败（后端返回异常）');
  } catch {
    hud.setCalibrateState('后端未连接，重置失败');
  }
}

createInteract(canvas, {
  camera: viewer.camera,
  scene,
  onPick(name) {
    const action = PICK_ACTIONS[name];
    if (!action) {
      pullBack();
      return;
    }
    if (action.view) goView(action.view);
    if (action.panel === 'computer') {
      fadePartnerForMonitor(true); // 桌前正视位相机在伙伴头侧，特写期间淡出（pi 三验方案 A）
      screenPanel.open();
    } else if (action.card) {
      hud.showCard(action.card);
      if (action.card === 'calibrate') refreshCalibrateState();
      if (action.card === 'drink') hud.setDrinkCard(normalizeDrink(drink));
    }
    // 日历 toast 不走 action.toast（那里是 null 占位）：按物件名直接念快照——
    // 12-15 pi 审核：判 action.toast==='calendar' 恒 false，点日历不出 toast
    if (name === 'calendar') hud.showToast(calendarToast());
    else if (action.toast) hud.showToast(action.toast);
  },
  onBlank() {
    if (currentView !== 'default') pullBack();
  },
});

// Esc：拉远回房间 + 收起浮层（与 HUD 的 Esc 恢复隐形并存，互不干扰）
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') pullBack();
});

// ---- 昼夜光照（界面原型：落地窗「昼夜光线 + 外部景观」）----
// 默认跟系统真实时间；?time=HH:MM 固定时刻（成片取晚霞/夜景用，是环境状态不是数据造假）。
const daylight = createDaylight(scene, renderer);
const timeParam = /^(\d{1,2}):(\d{2})$/.exec(params.get('time') || '');
const fixedMinutes = timeParam
  ? Math.min(23, Number(timeParam[1])) * 60 + Number(timeParam[2])
  : null;

function currentDayMinutes() {
  if (fixedMinutes !== null) return fixedMinutes;
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
}

// ============================================================
// 后端 WebSocket 实时姿态驱动（XQ-004 闭环链路）
// ============================================================
const wsUrl = params.get('ws') || 'ws://127.0.0.1:8000/ws';
let ws = null;
let reconnectTimer = null;

function connectWs() {
  try {
    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      console.log(`[xiaoqi:ws] 已连接后端姿态链路: ${wsUrl}`);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        // 兼容全量快照 (hello) 与实时事件 (state)
        let poseState = null;
        if (msg.type === 'state' && msg.pose?.state) {
          poseState = msg.pose.state;
        } else if (msg.type === 'hello' && msg.pose?.state) {
          poseState = msg.pose.state;
        } else if (msg.pose_state) {
          poseState = msg.pose_state;
        }

        if (poseState) {
          console.log(`[xiaoqi:ws] 收到姿态变更: ${poseState}`);
          partner.setState(poseState);
          hud.setState(poseState);
        }
      } catch (err) {
        console.warn('[xiaoqi:ws] 解析消息失败:', err);
      }
    };

    ws.onclose = () => {
      // 断流兜底：角色保持当前姿态，不弹窗、不报错，静默尝试重连
      scheduleReconnect();
    };

    ws.onerror = () => {
      // 静默处理，避免打断界面
    };
  } catch (e) {
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWs();
  }, 3000);
}

// 启动 WebSocket 监听。?live=0 是纯离线演示：不连 WS，姿态停在 ?state= 初值
//（此前无条件连接，服务端推送会覆盖初值，README 承诺的离线模式失效）。
if (liveEnabled) connectWs();
