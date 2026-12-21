/**
 * 前端入口 —— XQ-003「M3-1 房间骨架补齐」+ XQ-009「视觉精修 + HUD 重设计」
 * owner: A（张鹏）
 *
 * 装配顺序：渲染器 → 场景 → 相机/控制器 → 房间 → HUD → 渲染循环。
 * 渲染循环用 setAnimationLoop（而不是 rAF 裸调用），方便以后接 XR / 统一暂停。
 *
 * M3-1 本轮改动：
 *   1. 开 shadowMap（PCFShadowMap）—— XQ-008 时只铺了 receiveShadow，没开阴影，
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
import { activityAt, roomAudio } from './companion.js';
import { createRoomGuide, shouldWelcome } from './room-guide.js';
import { styleStudy } from './scene/atelier.js';
import { NAME } from './scene/materials.js';
import { createRoom } from './scene/room.js';
import { createOwl } from './scene/owl.js';
import { createPartner, PARTNER_STATES } from './scene/partner.js';
import { createViewer, DEFAULT_CAM } from './viewer.js';
import { createHud } from './hud.js';
import { createCalendarFace } from './scene/calendarFace.js';
import { createLive } from './live.js';
import { describePhone } from './steps.js';
import { normalizeDrink, remainingWater } from './drink-day.js';
import { createInteract } from './interact.js';
import { createDaylight } from './daylight.js';
import { createScreenPanel } from './screen-panel.js';
import { createPlantGrowth } from './scene/plant-growth.js';

const params = new URLSearchParams(location.search);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sounds = roomAudio();
let guide;
let autonomous = false;
let activeSeconds = 0;
let resumeAt = 0;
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

// M3-1：开阴影。PCFShadowMap —— 基准图阴影柔和无强反射（渲染图反推）。
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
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
const study = params.has('art') ? params.get('art') === '1' : params.get('studio') !== '1';
const room = createRoom({ grid: study ? params.get('grid') === '1' : params.get('grid') !== '0' });
const animateCity = study ? styleStudy(room) : null;
if (study) {
  document.body.classList.add('study');
}
scene.add(room);

// ---- 健康伙伴（XQ-004）----
// 工作角默认使用森林猫头鹰。保留旧模型用于对照与 Studio 编辑。
const partner = study && params.get('character') !== 'monster'
  ? createOwl({ reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches })
  : createPartner({ height: 1.15, study });
partner.group.position.set(-2.024, 0.25, -1.45);
partner.group.rotation.set(0, 1.571, 0);
room.add(partner.group);


// ---- 挂历正面：当日步数卡面（XQ-006） ----
// 日历是「当日健康概览」的物件位（UC-04），文字只能走贴图 —— 相机一动 HTML 覆盖层就穿帮。
const calendarFace = createCalendarFace();
const calendarGroup = room.getObjectByName(NAME.calendar);
if (calendarGroup) calendarGroup.add(calendarFace.mesh);

// ---- 盆栽步数养成（界面原型场景 8：步数的拟物载体，FR-13） ----
// 离散 4 阶段（种子/发芽/小苗/开花），成长值 = 含今日的七个自然日每日最新步数之和。
// 历史走 GET /api/history（UTC+8 墙钟分日）；没有步数时保留装饰叶片。
const plantGrowth = createPlantGrowth(room.getObjectByName(NAME.plant), {
  onGoal(goal) {
    hud.showToast(`今天走满 ${goal.toLocaleString()} 步，叶子在向你招手`);
  },
  onStageChange(label, total) {
    sounds.play('plant');
    partner.celebrate?.();
    hud.showToast(`盆栽成长 → ${label}（近 7 天累计 ${total.toLocaleString()} 步）`);
  },
});
plantGrowth.refreshFromHistory();
setInterval(() => plantGrowth.refreshFromHistory(), 10 * 60_000); // 历史部分 10 分钟刷新一次

// ---- HUD ----
const initialState = params.get('state') || 'upright';
const hud = createHud({
  onTool: handleTool,
  onSound: () => sounds.toggle(),
  onCalibrate: handleCalibrate,
  onDrink: markDrank, // 水杯卡「记一杯」：显式动作才 POST（点击水杯≠记录）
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
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  const idx = Number(e.key) - 1;
  if (!Number.isInteger(idx) || idx < 0 || idx >= PARTNER_STATES.length) return;
  guide?.close();
  resumeAt = performance.now()+15000;
  const next = PARTNER_STATES[idx];
  clearTimeout(sipTimer);
  sipTimer = null;
  lastPoseState = next;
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
function renderPhone(notify=false) {
  const view = describePhone(phone, { now: Date.now(), connected: connectedForDisplay() });
  hud.setSteps(view);
  calendarFace.update(view);
  plantGrowth.updateFromSteps(view.steps, view.updatedTs, notify, view.state === 'synced'); // 盆栽只绑步数（一物一职责）
  return view;
}

/** 最近一次服务端姿态：伙伴「举杯」动画结束后回到真状态（不写死坐直） */
let lastPoseState = initialState;
let sipTimer = null;
function applyPose(pose) {
  if (pose && typeof pose === 'object' && pose.state) {
    lastPoseState = pose.state;
    if (sipTimer === null && !guide?.active) {
      partner.setState(pose.state);
      hud.setState(pose.state);
    }
  }
}

function applySitting(msg) {
  // 坐姿抽检：单帧分类结果，只喂 HUD 的抽检行，不进伙伴状态
  hud.setSitting(msg);
  if (msg.type === 'sitting' && currentView === 'mirror') refreshCalibrateState();
}

function applyHello(msg) {
  // 重连后用新服务的快照替换旧读数，缺字段也要清空。
  hud.setConnected(true, msg.pose_source);
  plantGrowth.setGoal(msg.step_goal);
  phone = msg.phone ?? null;
  drink = msg.drink ?? null;
  autonomous = msg.pose_source === 'spot_check' || msg.pose_source === null;
  applyPose(autonomous ? {state:activityAt(activeSeconds)} : msg.pose);
  applySitting(msg);
  renderCalendarDrink();
  renderPhone();
}

function applyState(msg) {
  if (msg.phone_history_changed) plantGrowth.refreshFromHistory({ historyChanged: true });
  if (msg.phone) phone = msg.phone; // 增量帧只带变化字段
  if (msg.drink) drink = msg.drink; // 增 2：POST 后服务端广播的当日次数
  applyPose(msg.pose);
  renderPhone(Boolean(msg.phone));
  renderCalendarDrink();
}

const REMINDER_TEXT = { water: '该喝水了', standup: '该起身活动一下', focus: '专注时段结束' };

/** 闹钟「到点作响/跳起」（原型场景 3）：摇铃 1.8s 衰减，渲染循环里驱动 */
let clockShakeUntil = 0;
let lastReminder = null;
function ringClock() {
  clockShakeUntil = performance.now() + 1800;
}

function handleReminder(msg) {
  const kind = msg.kind;
  if (guide?.active) return;
  if (!msg.quiet) sounds.play(kind);
  if (autonomous && !guide?.active) {
    resumeAt = performance.now()+5500;
    applyPose({state:'upright'});
  }
  const combined = kind === 'standup' && performance.now() < clockShakeUntil && lastReminder === 'water';
  hud.showToast(combined ? '该喝水了，也起来活动一下吧' : msg.text || REMINDER_TEXT[kind] || '伙伴有提醒');
  lastReminder = kind;
  partner.remind?.(kind);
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
  POSE_LOST: '坐姿抽检失败，请打开镜子查看提示',
  POSE_UNAVAILABLE: '坐姿抽检未就绪，请查看摄像头设置',
};

function handleWsError(msg) {
  if (msg.code === 'POSE_LOST') {
    hud.setSitting({ok:false, error:msg.message});
    if (currentView === 'mirror') refreshCalibrateState();
  }
  hud.showToast(WS_ERROR_TEXT[msg.code] || '连接异常，请稍后重试');
}

function handleStatus(status) {
  const was = liveConnected;
  liveConnected = status === 'open';
  if (liveConnected) everOpened = true;
  hud.setConnected(liveConnected);
  if (was !== liveConnected) {
    hud.showToast(liveConnected ? '已连接' : '连接中断，正在重连');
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
setInterval(() => { renderPhone(); renderCalendarDrink(); }, 10_000);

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
  keyboard: { pos: [-2.04,1.46,-1.31], tgt: [-1.65,.625,-1.31] },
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
  // 特写向日历方向留出右侧空间，给预览卡让位。
  mirror:   { pos: [-1.22, 1.44, -0.735], tgt: [-2.9, 1.44, -0.735] },
  // calendar：板心 (-2.97,1.92,-1.693)（此前 tgt z=-1.85 偏了 0.16）
  calendar: { pos: [-1.95, 1.95, -1.69], tgt: [-2.9, 1.92, -1.69] },
};
const VIEW_CYCLE = ['default', 'desk', 'chair']; // 「视角方式」循环序
let viewIdx = 0;

const COMPUTER_TABS = { pc: 'overview', config: 'settings', import: 'import', quit: 'exit' };

// 直达机位：?view=calendar / desk / ... —— 截图取证与演示脚本用（工具条之外的第二个入口）
if (study) {
  VIEWS.chair = { pos: [-0.98, 1.31, -0.22], tgt: [-2.02, .97, -1.45] };
  const pot = room.getObjectByName(NAME.plant).getWorldPosition(new THREE.Vector3());
  VIEWS.plant = {pos:pot.clone().add(new THREE.Vector3(1.08,.39,.23)).toArray(),
    tgt:pot.add(new THREE.Vector3(-.06,.22,0)).toArray()};
  const portrait = innerWidth < innerHeight;
  VIEWS.default = {
    pos: portrait ? [-0.42, 1.55, 1.9] : [0.06, 1.65, 1.26],
    tgt: [-1.65, 1.04, -1.44],
  };
}
const startView = params.get('view') ?? (study && !['az', 'el', 'dist'].some(k => params.has(k)) ? 'default' : null);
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
      m.opacity = m.userData._baseOpacity ?? m.opacity;
      m.needsUpdate = true;
    });
  } else {
    list.forEach((m) => {
      if (m.userData._wasTransparent === undefined) m.userData._wasTransparent = m.transparent;
      m.transparent = true;
      m.userData._baseOpacity ??= m.opacity;
      m.opacity = target * m.userData._baseOpacity;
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
  list.forEach((m) => m.emissive.setHex(0x60431b));
  setTimeout(() => list.forEach((m, i) => m.emissive.setHex(prev[i])), ms);
}

/** 点「日历」时把当日步数念出来 —— 让演示现场不必凑近墙上的卡面 */
function calendarToast() {
  const v = renderPhone();
  const head = v.state === 'none' ? '今日步数：无数据' : `今日 ${v.value} 步`;
  const count = normalizeDrink(drink)?.count_today;
  const cups = count > 0 ? ` · 喝水 ${count} 杯` : '';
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

async function markDrank(entry) {
  if (drinkPosting) return;
  drinkPosting = true;
  try {
    const t = await fetch('/api/token').then((r) => r.json());
    const undo = entry.undo_id != null;
    const resp = await fetch(undo ? '/api/ingest/drink/undo' : '/api/ingest/drink', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Xiaoqi-Token': t.token },
      body: JSON.stringify({ device_id: 'frontend-mug', ...entry }),
    }).then((r) => r.json());
    if (resp.drink) {
      drink = resp.drink;
      renderCalendarDrink();
    }
    if (resp.error === 'DRINK_CHANGED') {
      hud.showToast('记录已变化，已刷新今日杯数');
      return;
    }
    if (resp.ok) {
      if (undo) {
        hud.showToast(`已撤销 · 今日 ${drink.count_today} 杯`);
        return;
      }
      if (resp.deduped) {
        hud.showToast(`刚才已记过一杯 · 今日 ${resp.count_today} 杯`);
        return;
      }
      sounds.play('drink');
      hud.hideCard();
      goView('chair');
      const drinkingShot = viewRevision;
      partner.setState('drinking');
      hud.setState('drinking');
      clearTimeout(sipTimer);
      sipTimer = setTimeout(() => {
        sipTimer = null;
        if (!guide?.active) {
          partner.setState(lastPoseState);
          hud.setState(lastPoseState);
          if (viewRevision === drinkingShot) goView('default');
        }
      }, 2600);
      hud.showToast(`已记录 · 今日第 ${resp.count_today} 杯`);
    } else {
      hud.showToast('未能保存喝水记录，请稍后重试');
    }
  } catch {
    hud.showToast('未能记录喝水，请检查连接');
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
function renderCalendarDrink() {
  const d = normalizeDrink(drink);
  hud.setDrink(d);
  hud.setDrinkCard(d);
  calendarFace.setDrink(d);
  updateMugWater(d);
}

/**
 * 杯中水位承载当日次数（原型场景 4「杯中水位表示今日喝了几杯」）：
 * 0 杯满水、每杯减少 1/4，4 杯及以上见底。drink 为 null（后端未连接/未实现）时
 * 保持建模初值，不假装空杯也不假装满杯（A-04：不造假数据）。
 * 水柱 local y ∈ [0.005, 0.063]（room.js buildMug，组内未缩放前）。
 */
function updateMugWater(d) {
  const water = scene.getObjectByName('mug-water');
  const surface = scene.getObjectByName('mug-surface');
  if (!water || !surface) return;
  const f = remainingWater(d);
  water.visible = surface.visible = f !== null && f > 0;
  if (!water.visible) return;
  water.scale.y = f;
  water.position.y = 0.005 + (0.058 * f) / 2; // 底面钉在 0.005，液面随余量变化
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
  hud.hideCard();
  if (screenPanel.isOpen) screenPanel.close();
  if (tool === 'guide' || tool === 'demo') {
    guide?.start(tool === 'demo');
    return;
  }
  if (tool === 'camera') {
    hud.showCard('privacy');
    return;
  }
  if (tool === 'stealth') {
    hud.setStealth(true);
    return;
  }
  if (tool === 'view') {
    viewIdx = (viewIdx + 1) % VIEW_CYCLE.length;
    // 统一走 goView：pi 终验抓的漏网——手改 currentView 绕过淡出管理，
    // monitor→「视角方式」回房间后残留一只 8% 半透明怪兽
    goView(VIEW_CYCLE[viewIdx]);
    hud.showToast(['房间全景', '桌面近景', '伙伴特写'][viewIdx]);
    return;
  }
  openObject(COMPUTER_TABS[tool] ? 'monitor' : tool, COMPUTER_TABS[tool]);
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
const desktop = room.getObjectByName(NAME.screen);
const clockGroup = room.getObjectByName(NAME.clock);
const hourHand = clockGroup.getObjectByName('clock-hand-hour');
const minuteHand = clockGroup.getObjectByName('clock-hand-minute');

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
  const dt = THREE.MathUtils.clamp(timer.getDelta(), 0, 0.1); // 切标签页回来时 dt 会很大，钳一下防止姿态瞬间跳到位
  if (autonomous && !guide?.active && !document.hidden && timestamp >= resumeAt) {
    activeSeconds += dt;
    const activity = activityAt(activeSeconds);
    if (activity !== lastPoseState) applyPose({state:activity});
  }
  partner.update(dt, canPet());
  plantGrowth.tick(reducedMotion ? 2 : dt);
  viewer.update();
  partner.setDetail?.(viewer.camera.position.distanceTo(partner.group.position));
  const minutes = currentDayMinutes();
  daylight.apply(minutes);
  desktop.userData.updateTime(minutes);
  hourHand.rotation.z = -minutes*Math.PI/360;
  minuteHand.rotation.z = -minutes*Math.PI/30;
  animateCity?.(timestamp / 1000);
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


// ============================================================
// 物件点击交互（界面原型原则二「入口 = 物件」；导航 = 镜头推近/拉远）
// ============================================================
// 电脑屏浮窗（用户定稿：不再把内容投影贴到屏幕 mesh 上——点击后镜头见屏
// 正面，内容用带电脑边框的浮窗承载；屏幕 mesh 本身只作 3D 里的「亮屏」）
const screenPanel = createScreenPanel({
  onClose: () => goView('default'),
  onQuit: () => live?.close(),   // 退出前先断 WS，免得页面还在时疯狂重连
  getAction: () => partner.getState(),
  getPlantProgress: () => plantGrowth.progress,
  getStreak: () => plantGrowth.streak,
  setStepGoal: value => plantGrowth.setGoal(value),
});

/** 物件 → 动作：推近机位 + 浮卡/浮窗/提示（对齐界面原型 §二 物件×功能表）。
 *  点水杯只推近 + 出数据卡，「记一杯」是卡内显式动作——点击≠记录
 *  （点水杯可能只想看今日数据）。 */
const PICK_ACTIONS = {
  mug: { view: 'mug', card: 'drink' },
  monitor: { view: 'monitor', panel: 'computer' },
  calendar: { view: 'calendar', toast: 'calendar' },
  plant: { view: 'plant', toast: 'plant' },
  mirror: { view: 'mirror', card: 'calibrate' },
  // （pulse 删后 target 已是死字段：全表不再带 target）
};

/** 当前机位名；工具条 / 点物件 / 拉远 都经 goView 更新（空白点击据此判断要不要拉远） */
let currentView = startView || 'default';
let viewRevision = 0;
viewer.controls.addEventListener('start', () => { viewRevision++; });

function goView(name) {
  const v = VIEWS[name];
  if (!v) return;
  viewRevision++;
  viewer.flyTo(v.pos, v.tgt, reducedMotion ? 1 : 900);
  if (name === 'default') restorePolar(); // 拉远：恢复天花板线极角口径
  else relaxPolar(name);
  if (name === 'monitor') fadePartnerForMonitor(true); // 工具条/视角循环进 monitor 同样淡出
  else fadePartnerForMonitor(false);
  currentView = name;
}

/** 拉远回房间 + 收起所有浮层（界面原型：点空白 / Esc = 拉远） */
function pullBack() {
  hud.hideCard();
  if (screenPanel.isOpen) screenPanel.close();
  else goView('default');
}

let mirrorMode;
let mirrorRevision = 0;
async function refreshCalibrateState() {
  const revision = ++mirrorRevision;
  mirrorMode = null;
  hud.setCalibrateState('读取设备状态…');
  try {
    const [response, latest] = await Promise.all([
      fetch('/api/health'),
      fetch('/api/sitting/latest').then(r => r.ok ? r.json() : null).catch(() => null),
    ]);
    if (!response.ok) throw Error();
    const status = await response.json();
    if (revision !== mirrorRevision) return;
    mirrorMode = status.pose_source;
    hud.enablePreview(mirrorMode === "spot_check");
    if (mirrorMode === 'sim') {
      hud.setCalibrateState('模拟模式下摄像头已关闭。', '重置模拟校准');
    } else if (mirrorMode === 'spot_check') {
      if (latest) hud.setSitting({ sitting: latest.result ?? {}, pose_source: mirrorMode });
      const interval = status.sitting.interval_sec;
      hud.setCalibrateState(`每 ${interval} 秒自动抽检一次。`, '立即抽检');
    } else {
      hud.setCalibrateState(status.sitting?.enabled
        ? '坐姿识别未就绪，请检查模型文件。'
        : '请在设置中启用摄像头，然后重启小栖。');
    }
  } catch {
    if (revision === mirrorRevision) {
      hud.enablePreview(false);
      hud.setCalibrateState('连接失败，请稍后重试');
    }
  }
}

async function handleCalibrate() {
  if (!mirrorMode) return;
  const revision = ++mirrorRevision;
  const sim = mirrorMode === 'sim';
  const label = sim ? '重置模拟校准' : '立即抽检';
  hud.setCalibrateState('正在发送请求…');
  try {
    const url = sim ? '/api/calibration/reset' : '/api/sitting/check';
    const response = await fetch(url, {method:'POST'});
    if (!response.ok || !(await response.json()).ok) throw Error();
    if (revision !== mirrorRevision) return;
    hud.setCalibrateState(sim ? '模拟校准已重置' : '正在抽检，请保持自然坐姿。', label);
  } catch {
    if (revision === mirrorRevision) hud.setCalibrateState('请求失败，请检查设备和连接。', label);
  }
}

function openObject(name, tab) {
  const action = PICK_ACTIONS[name];
  if (!action) return pullBack();
  hud.hideCard();
  goView(action.view);
  if (action.panel) screenPanel.open(tab);
  if (action.card) {
    hud.showCard(action.card);
    if (action.card === 'calibrate') refreshCalibrateState();
    if (action.card === 'drink') hud.setDrinkCard(normalizeDrink(drink));
  }
  if (action.toast === 'plant') {
    const v = renderPhone();
    const p = plantGrowth.progress;
    const note = v.state !== 'synced' ? '待同步' : v.steps >= plantGrowth.goal
      ? '今日达标' : `距今日目标还差 ${(plantGrowth.goal-v.steps).toLocaleString()} 步`;
    hud.showToast(p ? `${p.label} · 近七天 ${p.total.toLocaleString()} 步 · ${note}` : '同步手机步数，近 7 天累计 3 万步就开花');
  }
  if (action.toast === 'calendar') hud.showToast(calendarToast());
}

function canPet() {
  return !!partner.attention && !reducedMotion && !guide?.active && !document.hidden &&
    (currentView === 'default' || currentView === 'chair') &&
    !['drinking','away'].includes(partner.getState());
}

canvas.addEventListener('pointermove', e => {
  if (!canPet() || e.buttons || e.pointerType === 'touch') return;
  const rect = canvas.getBoundingClientRect();
  partner.attention.point(2*(e.clientX-rect.left)/rect.width-1, 1-2*(e.clientY-rect.top)/rect.height);
});

createInteract(canvas, {
  canPet,
  camera: viewer.camera,
  scene,
  onPick(name) {
    if (guide?.active) return guide.close();
    if (name === 'owl') return partner.attention.tap();
    openObject(name);
  },
  onBlank() {
    if (guide?.active) return guide.close();
    if (currentView !== 'default') pullBack();
    else hud.hideCard();
  },
});

// Esc：拉远回房间 + 收起浮层（与 HUD 的 Esc 恢复隐形并存，互不干扰）
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') guide?.active ? guide.close() : pullBack();
});

// ---- 昼夜光照（界面原型：落地窗「昼夜光线 + 外部景观」）----
// 默认跟系统真实时间；?time=HH:MM 固定时刻（成片取晚霞/夜景用，是环境状态不是数据造假）。
const daylight = createDaylight(scene, renderer);
const timeParam = /^(\d{1,2}):(\d{2})$/.exec(params.get('time') || '');
const fixedMinutes = timeParam
  ? Math.min(23, Number(timeParam[1])) * 60 + Math.min(59, Number(timeParam[2]))
  : null;

function currentDayMinutes() {
  if (fixedMinutes !== null) return fixedMinutes;
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
}

// ---- 挂载小栖 3D 资产与场景工作室 (Studio) ----
// 开发者工具（多物件变换/导出 scene-layout.json），**默认隐藏**：
// 界面原型原则二「入口 = 物件」，演示画面里不该挂着编辑面板。
// ?studio=1 显式打开（调布局时用）。
if (params.get('studio') === '1') {
  const { setupStudio } = await import('./studio.js');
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


if (study) {
  guide = createRoomGuide({
    visit(view,state,gesture) {
      hud.hideCard();
      goView(view);
      if (state) partner.setState(state);
      if (gesture === 'hello') partner.greet?.();
      else if (gesture) partner.remind?.(gesture);
    },
    leave() {
      partner.setState(sipTimer === null ? lastPoseState : 'drinking');
      hud.setState(partner.getState());
      pullBack();
    },
  });
  if (params.get('demo') === '1') guide.start(true);
  else if (shouldWelcome(params)) guide.start();
}
