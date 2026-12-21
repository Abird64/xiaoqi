/**
 * 家具与陈设 —— XQ-003「M3-1 房间骨架补齐」+ XQ-009「视觉精修」
 * owner: A（张鹏）
 *
 * ══════ 布局定稿（照 04-视觉参考/房间-建模基准.jpeg 数出来，不是猜的）══════
 *
 * 参考图构图：
 *   画面左 1/3 = 实体墙（椭圆镜 + 挂历）
 *   画面右 2/3 = 整面落地窗（两扇大窗 + 上部气窗）
 *   桌椅在中段、地板占下部、吊灯在桌面上方
 *
 * 相机站在 (+x, +z) 的墙角外侧时（房间唯一合理的机位）：
 *   x = -3 那面墙 → 落画面左
 *   z = -3 那面墙 → 落画面右
 *   ⇒ 实体墙开 x = -3，落地窗开 z = -3
 *
 * ── 坐标约定（1 单位 = 1 米，y 向上，地面 y = 0，房间 6×6×3）──
 *   **实体墙 x = -3**  椭圆镜 + 挂历           （画面左 1/3）
 *   **窗墙   z = -3**  整面落地窗 + 城市景观     （画面右 2/3，光源）
 *   **敞口   z = +3 / x = +3**  留机位，不立任何东西
 *
 * ⚠️ XQ-009 只改视觉层（贴图 / 窗外景观 / 光晕 / 闹钟造型 / 绿植造型），
 *    几何布局、坐标、机位、6 光源结构一律不动（XQ-003 定稿）。
 *
 * 五个坑（小栖 界面原型.md §六）：
 *   1. 实体墙只放镜子 + 日历两件
 *   2. 盆栽是唯一「能读数的植物」，窗外剪影不许同款
 *   3. 显示器朝房间内（+z），它是唯一 2D 容器
 *   4. away 不能设计成出门，窗前看风景就是去处
 *   5. 摄像头放显示器顶
 */
import * as THREE from 'three';
import { PALETTE, clay, glow, roundedBox, NAME } from './materials.js';
import { makeWallpaperTexture, makeFloorTexture, makeCityTexture } from './textures.js';

export const ROOM = { size: 6, wallHeight: 3 };

/** 桌高 0.75m；矮柜 0.62m；椅座 0.45m。改这几个数要同步 README。 */
const DESK_H = 0.75;
const CABINET_H = 0.62;
const SEAT_H = 0.45;
const DESK_L = 2.5;    // 桌长（沿 x）
const DESK_D = 0.68;   // 桌深（沿 z）
const WALL = -ROOM.size / 2;   // = -3

// ============================================================
// 地面 / 实体墙
// ============================================================

function buildFloor() {
  // G2：长条木地板程序化贴图（textures.js，repeat 6×6 → 板宽 0.25m）。
  // color 用白色 tint：贴图本身已含基色，再乘 PALETTE.floor 会双重变暗。
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(ROOM.size, ROOM.size),
    clay(0xffffff, { roughness: 0.88, map: makeFloorTexture() })
  );
  floor.name = NAME.floor;
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  return floor;
}

/** x = -3 → 实体墙：镜子 + 日历本挂这面 */
function buildSolidWall() {
  // G1：暖米白底 + 菱形网格暗纹（textures.js，repeat 3×3 → 12 纹样周期/墙）
  // side 用默认 FrontSide（法线朝房内）：房间六面密封后，从房外拖拽视角时
  // 靠近镜头的墙是背面 → 被 GPU 剔除 → 永远透视进房间（剖面图式）；
  // DoubleSide 会把外墙渲染出来挡视线，所以不能开。
  const wall = new THREE.Mesh(
    new THREE.PlaneGeometry(ROOM.size, ROOM.wallHeight),
    clay(0xffffff, { roughness: 0.9, map: makeWallpaperTexture() })
  );
  wall.name = NAME.wallLeft;
  wall.position.set(WALL, ROOM.wallHeight / 2, 0);
  wall.rotation.y = Math.PI / 2;
  wall.receiveShadow = true;
  return wall;
}

// 右墙（x = +3）与前墙（z = +3）：补齐六面（2026-12-07 密封）。同壁纸、
// 同 FrontSide 单面——默认机位（+x,+z 外侧）看它们是背面，自动剔除，
// 画面与只建三面时完全一致；拖到对侧则看到完整内面。
function buildWallRight() {
  const wall = new THREE.Mesh(
    new THREE.PlaneGeometry(ROOM.size, ROOM.wallHeight),
    clay(0xffffff, { roughness: 0.9, map: makeWallpaperTexture() })
  );
  wall.name = NAME.wallRight;
  wall.position.set(-WALL, ROOM.wallHeight / 2, 0);
  wall.rotation.y = -Math.PI / 2; // 法线朝 -x（房内）
  wall.receiveShadow = true;
  return wall;
}

function buildWallFront() {
  const wall = new THREE.Mesh(
    new THREE.PlaneGeometry(ROOM.size, ROOM.wallHeight),
    clay(0xffffff, { roughness: 0.9, map: makeWallpaperTexture() })
  );
  wall.name = NAME.wallFront;
  wall.position.set(0, ROOM.wallHeight / 2, -WALL);
  wall.rotation.y = Math.PI; // 法线朝 -z（房内）
  wall.receiveShadow = true;
  return wall;
}

// ============================================================
// 落地窗（z = -3）—— 光源 + 景观
// ============================================================

function buildWindow() {
  const group = new THREE.Group();
  group.name = NAME.window;
  group.position.set(0, 0, WALL);

  const H = ROOM.wallHeight;
  // 窗铺满整面墙 x ∈ [-3, +3]（2026-12-07 密封补齐：此前 +x 侧留 1.2m 敞口，
  // 露出背景色像破洞）。XQ-003 的坑仍在：右缘**不加竖梃**（当年竖梃杵在
  // 镜头旁把画面穿一道），只在 x=0.75 补一根匀距梃保持窗格节奏。
  const X_BACK = -ROOM.size / 2;
  const X_FRONT = ROOM.size / 2;
  const W = X_FRONT - X_BACK;
  const X_MID = (X_FRONT + X_BACK) / 2;

  // G3：城市景观贴图（天空渐变 + 3 层楼群，远浅近深大气透视）。
  // 一张大 plane 取代 XQ-003 的「单色天 + 6 块纯色矩形」；
  // MeshBasicMaterial（自表现，不受房间灯光影响——窗外是另一个光源世界）。
  // 1280×640 = 窗 6m×3m 的 2:1 宽高比，不变形（213px/m 与旧 4.8m 版同密度）。
  // 昼/黄昏/夜三张贴图一次生成存在 userData，daylight.js 按时段换 map。
  const city = new THREE.Mesh(
    new THREE.PlaneGeometry(W, H),
    new THREE.MeshBasicMaterial({ map: makeCityTexture() })
  );
  // 单面即够：窗墙整组由 main.js hideFacingWalls 按相机侧动态隐藏，
  // 从墙外侧不会看到本组（此前 DoubleSide 的镜像城市方案废弃）。
  city.name = 'window-city';
  city.position.set(X_MID, H / 2, -0.05);
  city.userData.cityTextures = {
    day: city.material.map,
    dusk: makeCityTexture({ phase: 'dusk' }),
    night: makeCityTexture({ phase: 'night' }),
  };
  group.add(city);

  // 窗框：上下横梁 + 上部气窗分隔 + 两根竖梃（参考图是两扇大窗 + 气窗）
  const frameMat = clay(PALETTE.windowFrame);
  const T = 0.07, BAR = 0.05;
  const addFrame = (name, len, h, y, x) => {
    const m = roundedBox(len, h, T, 0.02, frameMat);
    m.name = name;
    m.position.set(x, y, 0.02);
    m.castShadow = false;
    group.add(m);
  };
  addFrame(`${NAME.windowFrame}-beam-top`, W, BAR, H - BAR / 2, X_MID);
  addFrame(`${NAME.windowFrame}-beam-bottom`, W, BAR, BAR / 2, X_MID);
  addFrame(`${NAME.windowFrame}-beam-mid`, W, BAR * 0.8, H * 0.68, X_MID);
  addFrame(`${NAME.windowFrame}-post-l`, BAR, H, H / 2, X_BACK + BAR / 2);
  // 右缘竖梃当年杵在镜头旁（XQ-003），不恢复；x=0.75 补一根匀距梃，
  // 窗格分段 [-3,-1.5] [ -1.5,0.75 ] [0.75,+3]，节奏均匀且不穿画面。
  addFrame(`${NAME.windowFrame}-post-mid`, BAR * 0.8, H, H / 2, X_MID - 0.9);
  addFrame(`${NAME.windowFrame}-post-mid-r`, BAR * 0.8, H, H / 2, 0.75);

  return group;
}

// ============================================================
// 桌子（贴窗墙 z = -3，L 型）
// ============================================================

function buildDesk() {
  const group = new THREE.Group();
  group.name = NAME.desk;
  group.position.set(0, -0.166, -0.031);
  group.rotation.set(0, 0, 0);
  const woodMat = clay(PALETTE.wood);

  // 长边桌面：沿 z 延伸、平行于左侧实体墙 x=-3
  // 桌面长 2.1m (沿 z)，宽 0.7m (沿 x)，中心 x = -1.50, z = -1.45
  const top = roundedBox(DESK_D, 0.05, DESK_L, 0.02, woodMat);
  top.name = 'desk-top-long';
  top.position.set(-1.50, DESK_H, -1.45);
  top.castShadow = true;
  top.receiveShadow = true;
  group.add(top);

  // 桌腿：靠近落地窗侧 (z = -2.45)
  const legNorth = roundedBox(DESK_D - 0.08, DESK_H - 0.05, 0.06, 0.02, woodMat);
  legNorth.name = 'desk-leg-north';
  legNorth.position.set(-1.50, (DESK_H - 0.05) / 2, -2.45);
  legNorth.castShadow = true;
  group.add(legNorth);

  // 桌腿：靠内侧 (z = -0.45)
  const legSouth = roundedBox(DESK_D - 0.08, DESK_H - 0.05, 0.06, 0.02, woodMat);
  legSouth.name = 'desk-leg-south';
  legSouth.position.set(-1.50, (DESK_H - 0.05) / 2, -0.45);
  legSouth.castShadow = true;
  group.add(legSouth);

  // 横撑（加固梁）
  const brace = roundedBox(0.04, 0.05, DESK_L - 0.2, 0.015, woodMat);
  brace.name = 'desk-brace';
  brace.position.set(-1.50, DESK_H - 0.16, -1.45);
  group.add(brace);

  return group;
}

function buildDeskCabinet() {
  const group = new THREE.Group();
  group.name = NAME.deskCabinet;
  group.position.set(-1.475, 0, 0.05);
  group.rotation.set(3.142, -1.568, 3.142);

  const woodMat = clay(PALETTE.wood);
  const W = 0.6, H = CABINET_H, D = 0.6;

  const body = roundedBox(W, H, D, 0.02, woodMat);
  body.name = 'cabinet-body';
  body.position.set(0, H / 2, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  for (let i = 0; i < 3; i++) {
    const drawer = roundedBox(W - 0.06, H / 3 - 0.02, 0.03, 0.015, clay(PALETTE.wood, { roughness: 0.85 }));
    drawer.name = `cabinet-drawer-${i}`;
    drawer.position.set(0, H / 6 + i * (H / 3), D / 2 + 0.005);
    drawer.castShadow = true;
    group.add(drawer);

    const handle = roundedBox(0.14, 0.02, 0.02, 0.008, clay(PALETTE.silver));
    handle.name = `cabinet-handle-${i}`;
    handle.position.set(0, H / 6 + i * (H / 3), D / 2 + 0.03);
    group.add(handle);
  }
  return group;
}

// ============================================================
// 椅子（桌前，面朝 -z 即朝桌子/窗）
// ============================================================

function buildChair() {
  const group = new THREE.Group();
  group.name = NAME.chair;
  group.position.set(-2.18, 0, -1.45);
  group.rotation.set(0, -1.571, 0);

  const seatMat = clay(PALETTE.chair);
  const metalMat = clay(0x7f8286, { roughness: 0.75 });

  const seat = roundedBox(0.46, 0.06, 0.44, 0.03, seatMat);
  seat.name = 'chair-seat';
  seat.position.set(0, SEAT_H, 0);
  seat.castShadow = true;
  group.add(seat);

  const backRest = roundedBox(0.44, 0.46, 0.06, 0.03, seatMat);
  backRest.name = 'chair-back';
  backRest.position.set(0, SEAT_H + 0.26, 0.2);
  backRest.rotation.x = -0.12;
  backRest.castShadow = true;
  group.add(backRest);

  const lumbar = roundedBox(0.32, 0.20, 0.05, 0.02, seatMat);
  lumbar.name = 'chair-lumbar';
  lumbar.position.set(0, 0.59, 0.245);
  lumbar.rotation.x = -0.12;
  lumbar.castShadow = true;
  group.add(lumbar);

  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.34, 12), metalMat);
  column.name = 'chair-column';
  column.position.set(0, SEAT_H - 0.21, 0);
  column.castShadow = true;
  group.add(column);

  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = roundedBox(0.24, 0.03, 0.04, 0.012, metalMat);
    leg.name = `chair-leg-${i}`;
    leg.position.set(Math.cos(a) * 0.12, 0.07, Math.sin(a) * 0.12);
    leg.rotation.y = -a;
    leg.castShadow = false;
    group.add(leg);

    const caster = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.03, 10), clay(0x3a3a3c));
    caster.name = `chair-caster-${i}`;
    caster.rotation.z = Math.PI / 2;
    caster.position.set(Math.cos(a) * 0.23, 0.03, Math.sin(a) * 0.23);
    group.add(caster);
  }
  return group;
}

// ============================================================
// 显示器组（贴窗墙，面朝 +z 房间内）
// ============================================================

function buildMonitor() {
  const group = new THREE.Group();
  group.name = NAME.monitor;
  group.position.set(-1.3, 0.609, -1.45); // 底座落在桌面顶面 0.609（此前悬空 1.1cm）
  group.rotation.set(0, -1.571, 0);
  group.scale.setScalar(1.2);

  const frameMat = clay(PALETTE.frameSilver, { roughness: 0.7, metalness: 0.35 });

  const base = roundedBox(0.28, 0.02, 0.2, 0.01, frameMat);
  base.name = 'monitor-base';
  base.position.set(0, 0.01, 0);
  base.castShadow = true;
  group.add(base);

  const stem = roundedBox(0.05, 0.16, 0.05, 0.015, frameMat);
  stem.name = 'monitor-stem';
  stem.position.set(0, 0.1, 0);
  stem.castShadow = true;
  group.add(stem);

  const body = roundedBox(0.6, 0.36, 0.03, 0.012, frameMat);
  body.name = 'monitor-body';
  body.position.set(0, 0.37, 0);
  body.castShadow = true;
  group.add(body);

  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.3), glow(PALETTE.screen, 0.32));
  screen.name = NAME.screen;
  screen.position.set(0, 0.37, 0.017);
  group.add(screen);

  const anchor = new THREE.Object3D();
  anchor.name = NAME.screenAnchor;
  anchor.position.set(0, 0.37, 0.02);
  group.add(anchor);

  // 摄像头放显示器顶（坑 5）
  const camBody = roundedBox(0.1, 0.045, 0.05, 0.02, clay(0x40444a));
  camBody.name = NAME.webCamera;
  camBody.position.set(0, 0.575, 0);
  camBody.castShadow = true;
  group.add(camBody);

  const lens = new THREE.Mesh(
    new THREE.CylinderGeometry(0.013, 0.013, 0.02, 12),
    clay(0x1c1f24, { roughness: 0.4 })
  );
  lens.name = 'web-camera-lens';
  lens.rotation.x = Math.PI / 2;
  lens.position.set(0, 0.575, 0.033);
  group.add(lens);

  return group;
}

function buildKeyboard() {
  const group = new THREE.Group();
  group.name = NAME.keyboard;
  group.position.set(-1.65, 0.619, -1.45); // 键盘底 = 组原点-0.01，落在桌面 0.609
  group.rotation.set(0, -1.571, 0);
  const base = roundedBox(0.42, 0.02, 0.14, 0.008, clay(0x6f7378, { roughness: 0.75 }));
  base.name = 'keyboard-base';
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 10; c++) {
      const key = roundedBox(0.032, 0.008, 0.028, 0.003, clay(0xa8acb0, { roughness: 0.8 }));
      key.name = `key-${r}-${c}`;
      key.position.set(-0.185 + c * 0.041, 0.014, -0.045 + r * 0.042);
      group.add(key);
    }
  }
  return group;
}

function buildMouse() {
  const mouse = roundedBox(0.06, 0.035, 0.1, 0.026, clay(0x6f7378, { roughness: 0.7 }));
  mouse.name = NAME.mouse;
  mouse.position.set(-1.65, 0.627, -0.999); // 鼠标底 = 组 y-0.0175，落在桌面 0.609
  mouse.rotation.set(0, -1.771, 0);
  mouse.castShadow = true;
  return mouse;
}

// ============================================================
// G6 桌面闹钟（双铃）—— XQ-009 整体重做
// ============================================================

/**
 * XQ-003 旧版被组长判「建的很失败」（银色圆柱 + 两片半球铃直愣愣插在顶上、表盘无刻度）；
 * XQ-009 重做为「双铃 + 刻度表盘」后，组长仍判「不像」（2026-10-14，XQ-010）：
 * 金属银 + 0.55 metalness 在暖环境光下发冷发暗、铃小、主体扁。
 * 本版照参考图收敛：
 *   - 粘土奶油白主体与铃（metalness 0、roughness 0.9，对齐美术规格「亚光无高光」）
 *   - 双铃放大外张（双铃闹钟第一识别特征）、主体加厚圆鼓、提手加粗
 *   - 刻度/指针深棕，白盘柔和对比
 *   - 读法结构保留：白表盘 + 12 刻度 + 时针分针 + 铃锤 + 拱形提手 + 双脚
 */
function buildClock() {
  const group = new THREE.Group();
  group.name = NAME.clock;
  group.position.set(-1.3, 0.61, -2.15);
  group.rotation.set(0, 0.696, 0);
  // XQ-014：表盘朝向 65°→0°，法线 (0,0,1) 纯 +z，与显示器屏幕同向、正对椅子。
  // 65° 是 XQ-011 为消「默认机位饼读感」设的斜角；XQ-013 盘体竖正后结构已成立，
  // 组长要求朝向对齐场景逻辑（闹钟/显示器都面朝使用者），故归零同向。
  group.rotation.y = 0;

  // 粘土奶油白（亚光无高光，对齐 materials.js 美术规格）
  const creamMat = clay(0xf2ead8, { roughness: 0.9 });
  const darkMat = clay(0x6b543a, { roughness: 0.8 });  // 深棕：刻度/指针/轴帽/铃锤
  const faceMat = clay(0xfefdfa, { roughness: 0.7 }); // 表盘白（提亮，与奶油白主体拉开色差）

  // 脚（先落地，后盖上头）
  [[-0.055, 'clock-foot-0'], [0.055, 'clock-foot-1']].forEach(([x, name]) => {
    const foot = roundedBox(0.038, 0.024, 0.055, 0.008, creamMat);
    foot.name = name;
    foot.position.set(x, 0.012, 0);
    group.add(foot);
  });

  // XQ-012 A1：主体改「盘式」——圆盘厚 0.05（直径 0.185，直径:厚度 ≈ 3.7:1）
  // 参考图为「圆盘即表盘」结构；XQ-011 的桶式（厚 0.075 + 小盘贴桶面）在斜俯视角
  // 下贴盘边缘与刻度圈层层投影成环纹，读作「贴表的桶」。
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.0925, 0.0925, 0.05, 24), creamMat);
  body.name = 'clock-body';
  // XQ-013 A1：盘体竖正——CylinderGeometry 默认轴向 Y（圆面朝上下），表盘置局部 z 即埋主体内。
  // rotation.x = π/2 把轴向扳到 Z：圆面朝 +z（观众），表盘部件贴盘面。
  body.rotation.x = Math.PI / 2;
  // 盘中心 = 脚顶 0.024 + 盘半径 0.0925，盘底缘坐两脚顶
  body.position.y = 0.1165;
  body.castShadow = true;
  group.add(body);

  // XQ-012 A2：表盘覆盖全盘面（半径 0.090，贴主体 0.0925 内侧 2.5mm）
  // 盘面即表盘面，刻度/指针直接读在盘面上，对齐参考图结构
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.090, 28), faceMat);
  face.name = 'clock-face';
  face.position.set(0, 0.1165, 0.027);
  group.add(face);

  // 表盘外圈深棕环（贴盘缘勾边）
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.090, 0.005, 8, 28), darkMat);
  ring.name = 'clock-face-ring';
  ring.position.set(0, 0.1165, 0.027);
  group.add(ring);

  // 12 刻度：3/6/9/12 位加长
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const tick = roundedBox(0.007, i % 3 === 0 ? 0.016 : 0.009, 0.003, 0.001, darkMat);
    tick.name = `clock-tick-${i}`;
    tick.position.set(Math.sin(a) * 0.056, 0.1165 + Math.cos(a) * 0.056, 0.030);
    tick.rotation.z = -a;
    group.add(tick);
  }

  // XQ-019 指针重修：几何体 translate 让枢轴落在指针底端，再放到轴心 (0, 0.1165) 绕轴转。
  // 旧版指针以自身中心为枢轴且中心偏离轴心 13~19mm —— 尾部悬空、不接轴帽；
  // 长度也短（时针 0.032 / 分针 0.045，仅为半径 0.090 的 36%/50%）。
  // 新比例：时针 0.045（半径 50%）、分针 0.065（72%，略过刻度圈外缘 0.064）；
  // 角度取经典 10:10：时针 +0.96 rad（逆时针 55°）、分针 −1.05 rad（顺时针 60°），两侧对称。
  const hour = roundedBox(0.008, 0.045, 0.003, 0.001, darkMat);
  hour.name = 'clock-hand-hour';
  hour.geometry.translate(0, 0.0225, 0); // 枢轴 = 底端，转动中心回到轴帽
  hour.position.set(0, 0.1165, 0.0295);
  hour.rotation.z = 0.96;
  group.add(hour);

  const minute = roundedBox(0.006, 0.065, 0.003, 0.001, darkMat);
  minute.name = 'clock-hand-minute';
  minute.geometry.translate(0, 0.0325, 0); // 枢轴 = 底端
  minute.position.set(0, 0.1165, 0.032);   // 抬升避开刻度片（刻度顶 0.0315）
  minute.rotation.z = -1.05;
  group.add(minute);

  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.0065, 8, 6), darkMat);
  cap.name = 'clock-hand-cap';
  cap.position.set(0, 0.1165, 0.033);
  group.add(cap);

  // 双铃：短柄外倾 0.42rad → 大半球铃 → 铃下铃锤
  [-1, 1].forEach((s, i) => {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.04, 10), creamMat);
    stem.name = `clock-bell-stem-${i}`;
    // XQ-013 回修（审核非阻塞项）：柄长 0.03→0.04、心上移 0.150→0.185，
    // 柄 [0.165,0.205] 底埋盘面（x=0.058 处盘面上缘 0.1886）、顶贴铃赤道 0.205，恢复柄-铃连接
    stem.position.set(s * 0.058, 0.185, 0);
    stem.rotation.z = -s * 0.42;
    stem.castShadow = true;
    group.add(stem);

    const bell = new THREE.Mesh(
      new THREE.SphereGeometry(0.046, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      creamMat
    );
    bell.name = `clock-bell-${i}`;
    bell.position.set(s * 0.082, 0.205, 0);
    bell.rotation.z = -s * 0.42;
    bell.castShadow = true;
    group.add(bell);

    const hammer = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 6), darkMat);
    hammer.name = `clock-hammer-${i}`;
    hammer.position.set(s * 0.066, 0.185, 0);
    group.add(hammer);
  });

  // 提手：两铃之间的半拱（加粗，与放大后的铃匹配）
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.01, 8, 18, Math.PI), creamMat);
  handle.name = 'clock-handle';
  handle.position.set(0, 0.205, 0);
  handle.castShadow = true;
  group.add(handle);

  return group;
}

// ============================================================
// G7 盆栽（显示器旁）—— XQ-009 整体重做
// ============================================================

/**
 * XQ-003 旧版被组长判「建的很失败」：白圆柱盆 + 7 根圆锥呈刺球，读不出是植物。
 * 本版照参考图重做：
 *   - 梯形盆（上口 0.164、底 0.116、高 0.1）+ 盆沿 + 土面
 *   - 桨形叶 7 片：球形缩成扁长透镜；内 3 片高而直、外 4 片矮而张，扇形排布
 *   - 两色绿交替 + flatShading，保留「硬边 low-poly」的美术规格（原型 §8.2）
 */
function buildPlant() {
  const group = new THREE.Group();
  group.name = NAME.plant;
  // 摆位以场景定稿为准（2026-12-15 用户拍板恢复）：矮柜顶 y=0.62、柜面中心
  // z=0.026。（原型文档写的「盆栽在桌面」不采用。）
  group.position.set(-1.508, 0.62, 0.026); // 盆沿底=组y+0.10，坐实柜顶 0.62（pi：0.611 沉 9mm）

  // 梯形盆 + 盆沿
  const potMat = clay(0xe8e6e0, { roughness: 0.85 });
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.058, 0.1, 16), potMat);
  pot.name = NAME.plantPot;
  pot.position.y = 0.05;
  pot.castShadow = true;
  pot.receiveShadow = true;
  group.add(pot);

  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.089, 0.083, 0.02, 16), potMat);
  rim.name = 'plant-pot-rim';
  rim.position.y = 0.1;
  rim.castShadow = true;
  group.add(rim);

  const soil = new THREE.Mesh(new THREE.CircleGeometry(0.08, 16), clay(0x4a3d33));
  soil.name = 'plant-soil';
  soil.rotation.x = -Math.PI / 2;
  soil.position.y = 0.101;
  group.add(soil);

  // 桨形叶：单位球缩成 (宽 0.034, 长 h, 厚 0.018) 的圆透镜，长轴对齐生长方向
  const leafGeo = new THREE.SphereGeometry(1, 12, 8);
  const leafMat = new THREE.MeshStandardMaterial({
    color: PALETTE.leafLight, roughness: 0.85, metalness: 0, flatShading: true,
  });
  const leafMatDark = new THREE.MeshStandardMaterial({
    color: PALETTE.leafDark, roughness: 0.85, metalness: 0, flatShading: true,
  });

  // [方位角°, 叶长 m, 外张角°, 基部半径 m] —— 非等差错开、内高外垂、基部散开
  // XQ-015：原 7 片等差 52° 全竖直同点出发读作「放射绿刺」；
  // 改 8 片非等差，外叶 42~62° 下垂，基部沿盆内 0.02~0.05 圆周错开
  const leaves = [
    [0, 0.165, 12, 0.020], [38, 0.150, 24, 0.030], [91, 0.158, 15, 0.020],
    [133, 0.128, 48, 0.045], [180, 0.145, 20, 0.025], [227, 0.118, 62, 0.050],
    [281, 0.122, 55, 0.045], [330, 0.135, 30, 0.035],
  ];
  const UP = new THREE.Vector3(0, 1, 0);
  leaves.forEach(([deg, len, tilt, base], i) => {
    const a = (deg / 180) * Math.PI;
    const t = (tilt * Math.PI) / 180;
    // 生长方向：竖直方向绕方位角外张 tilt
    const dir = new THREE.Vector3(
      Math.cos(a) * Math.sin(t), Math.cos(t), Math.sin(a) * Math.sin(t)
    ).normalize();

    const leaf = new THREE.Mesh(leafGeo, i % 2 === 0 ? leafMat : leafMatDark);
    leaf.name = `plant-leaf-${i}`;
    leaf.scale.set(0.034, len, 0.018);
    leaf.quaternion.setFromUnitVectors(UP, dir);
    leaf.position
      .set(Math.cos(a) * base, 0.101, Math.sin(a) * base)
      .addScaledVector(dir, len * 0.42);
    leaf.castShadow = true;
    group.add(leaf);
  });

  return group;
}

// ============================================================
// 水杯（桌面左前角）——盆栽占着矮柜顶（场景定稿），杯子落桌面南端：
// 桌面顶面 y=0.609，x=-1.7、z=-0.55 在桌板 footprint（x∈[-1.85,-1.15]、
// z∈[-2.53,-0.43]）内，避开鼠标（z∈[-1.05,-0.95]）。
// 此前 z=-0.651 悬空在桌与柜之间的半空（两件家具都盖不到）。
// ============================================================

function buildMug() {
  const group = new THREE.Group();
  group.name = NAME.mug;
  group.position.set(-1.7, 0.609, -0.55);
  group.scale.setScalar(1.4);

  // 2026-12-15 用户定稿：陶瓷杯 → 玻璃杯。白瓷不透明壁是水位读数的根因
  // 遮挡（视线被内壁挡住，pi 复核 58° 俯角仍只见白壁）；玻璃壁透水柱，
  // 侧面也能读水位。玻璃 = 低不透明度 + 低粗糙 + depthWrite:false
  // （透明壳不写深度，避免和水体抢深度），renderOrder 晚于水体做混合。
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xdfeef2, roughness: 0.08, metalness: 0,
    transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false,
  });

  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.035, 0.1, 18, 1, true),
    glassMat
  );
  body.name = 'mug-body';
  body.position.y = 0.05;
  body.renderOrder = 3;
  body.castShadow = false; // pi 三验：透明壳投实影，桌面上出现一坨假杯影
  group.add(body);

  // pi 终验：杯底与玻璃壳共用 glassMat（transparent+DoubleSide+depthWrite:false）
  // 时俯视出扇形伪影。杯底单独用不透明瓷白厚底（FrontSide + depthWrite:true），
  // 玻璃杯底常有磨砂厚底，视觉也成立。
  const bottomMat = new THREE.MeshStandardMaterial({ color: 0xf3f6f8, roughness: 0.6, metalness: 0 });
  const bottom = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.008, 18), bottomMat);
  bottom.name = 'mug-bottom';
  bottom.position.y = 0.004;
  bottom.castShadow = false;
  group.add(bottom);

  // pi 复核（PR#20）：淡蓝在白杯+暖光下读作近白。加深 + emissive——
  // 液面在杯内深处、主光进不去，不吃光照的自发光才读得出「这是水」。
  // 初始隐藏：没拿到后端 drink 事实前不对杯数做主张（A-04），
  // main.js updateMugWater 拿到数据才显示。
  const water = new THREE.Mesh(
    new THREE.CylinderGeometry(0.034, 0.032, 0.058, 18),
    new THREE.MeshStandardMaterial({
      color: 0x3f7fb5, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.88,
      emissive: 0x1d4f7a, emissiveIntensity: 0.4,
    })
  );
  water.name = 'mug-water';
  water.position.y = 0.034;
  water.renderOrder = 1; // 水体先画并写深度，玻璃壳后画罩在外面
  water.visible = false;
  group.add(water);

  // 杯口厚沿：玻璃杯的透明厚边（XQ-016 结构保留）
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.0035, 8, 20), glassMat);
  rim.name = 'mug-rim';
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.1;
  rim.renderOrder = 3;
  rim.castShadow = true;
  group.add(rim);

  // 陶瓷版的第二层内壁（XQ-016）随玻璃化移除：玻璃单层壁，双层透明壳
  // 叠在一起只产生深度排序噪声，不读出「壁厚」。

  // 液面：水面圆盘置于水柱 cap（y=0.063）上方 0.2mm，更亮更实（XQ-016）
  const surface = new THREE.Mesh(
    new THREE.CircleGeometry(0.0335, 20),
    new THREE.MeshStandardMaterial({
      color: 0x5b9fce, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.95,
      emissive: 0x2a6a9a, emissiveIntensity: 0.4,
    })
  );
  surface.name = 'mug-surface';
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = 0.0632;
  surface.renderOrder = 2;
  surface.visible = false;
  group.add(surface);

  // XQ-019 把手重修：旧版 rotation.y=π/2 把环面转进 YZ 平面（与杯壁相切竖直），
  // 环心 x=0.046 又超出杯壁最大半径 0.04 —— 整个环悬空浮在杯外、两端不沾杯身。
  // 新版：环面回 XY 竖直平面（径向-竖直），半圆弧开口朝 −x 贴杯，
  // 环心 x=0.036 让两端管口埋进杯壁（该高度壁半径 0.0362~0.0397），凸出杯壁约 0.031。
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.007, 8, 20, Math.PI), glassMat);
  handle.name = 'mug-handle';
  handle.position.set(0.036, 0.053, 0);
  handle.rotation.z = -Math.PI / 2;
  handle.renderOrder = 3;
  handle.castShadow = true;
  group.add(handle);

  return group;
}

// ============================================================
// 实体墙件（x = -3）：镜子 + 日历
// ============================================================

function buildMirror() {
  const group = new THREE.Group();
  group.name = NAME.mirror;
  group.position.set(-2.96, 1.42, -0.356);
  group.rotation.y = Math.PI / 2;

  const frame = new THREE.Mesh(
    new THREE.TorusGeometry(0.4, 0.04, 8, 26),
    clay(PALETTE.mirrorFrame, { roughness: 0.65 })
  );
  frame.name = 'mirror-frame';
  frame.scale.set(1, 1.35, 1);
  frame.castShadow = true;
  group.add(frame);

  // 镜面：场景无 envMap，metalness 0.6→0.35 保亮度、roughness 0.1→0.06 收紧高光（XQ-018）
  const glass = new THREE.Mesh(
    new THREE.CircleGeometry(0.385, 26),
    new THREE.MeshStandardMaterial({ color: 0xdde8f0, roughness: 0.06, metalness: 0.35 })
  );
  glass.name = 'mirror-glass';
  glass.scale.set(1, 1.35, 1);
  glass.position.x = -0.014;
  group.add(glass);

  // 镜面反光 streak：窗光在镜面上的两道斜向高光（XQ-018）
  // 自绘将向 alpha 渐变（两端淡出），避免硬边白带读作贴纸
  const sheenTex = () => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 16;
    const ctx = c.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 128, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.5, 'rgba(255,255,255,1)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 16);
    return new THREE.CanvasTexture(c);
  };
  const sheenMat = (op) => new THREE.MeshBasicMaterial({
    map: sheenTex(), transparent: true, opacity: op, depthWrite: false,
  });
  const sheen0 = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.05), sheenMat(0.55));
  sheen0.name = 'mirror-sheen-0';
  sheen0.position.set(0, 0.10, 0.002);
  sheen0.rotation.z = -0.55;
  group.add(sheen0);

  const sheen1 = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.035), sheenMat(0.35));
  sheen1.name = 'mirror-sheen-1';
  sheen1.position.set(-0.05, -0.16, 0.002);
  sheen1.rotation.z = -0.55;
  group.add(sheen1);

  return group;
}

function buildCalendar() {
  const group = new THREE.Group();
  group.name = NAME.calendar;
  group.position.set(-2.97, 1.92, -1.693);
  group.rotation.y = Math.PI / 2;

  // 描边卡片：比 paper 大一圈垫在正后方（XQ-018）
  const border = roundedBox(0.47, 0.61, 0.018, 0.008, clay(0xb0a89a));
  border.name = 'calendar-border';
  border.position.z = -0.001;
  border.castShadow = true;
  group.add(border);

  const paper = roundedBox(0.46, 0.6, 0.02, 0.008, clay(PALETTE.white));
  paper.name = 'calendar-paper';
  paper.castShadow = true;
  group.add(paper);

  // 月份带：顶部暖橡木色横条，复用 PALETTE.wood（XQ-018）
  const month = roundedBox(0.40, 0.09, 0.006, 0.004, clay(PALETTE.wood));
  month.name = 'calendar-month';
  month.position.set(0, 0.245, 0.0135);
  group.add(month);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.006, 6, 12), clay(PALETTE.silver));
  ring.name = 'calendar-ring';
  ring.position.set(0, 0.32, 0.012);
  group.add(ring);

  // 挂绳：从装订环两侧斜向上汇到墙上一个钉点（XQ-018）
  const stringMat = clay(0x9a938a, { roughness: 0.95 });
  const UP = new THREE.Vector3(0, 1, 0);
  [-1, 1].forEach((s) => {
    const from = new THREE.Vector3(s * 0.02, 0.345, 0.012);
    const to = new THREE.Vector3(0, 0.46, -0.03);
    const dir = to.clone().sub(from);
    const str = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0018, 0.0018, dir.length(), 6),
      stringMat
    );
    str.name = `calendar-string-${s < 0 ? 0 : 1}`;
    str.position.copy(from).addScaledVector(dir, 0.5);
    str.quaternion.setFromUnitVectors(UP, dir.clone().normalize());
    group.add(str);
  });

  // 格子加深且行下移避让月份带（XQ-018）
  const gridMat = clay(0xb8b0a0, { roughness: 0.9 });
  for (let c = 0; c < 6; c++) {
    for (let r = 0; r < 5; r++) {
      const cell = new THREE.Mesh(new THREE.PlaneGeometry(0.056, 0.07), gridMat);
      cell.name = `calendar-cell-${c}-${r}`;
      cell.position.set(-0.16 + c * 0.064, 0.16 - r * 0.088, 0.013);
      group.add(cell);
    }
  }
  return group;
}

function buildSkirting() {
  const group = new THREE.Group();
  group.name = 'skirting';
  const mat = clay(0xe6dccb, { roughness: 0.9 });
  const H = 0.09, T = 0.035;
  const along = roundedBox(T, H, ROOM.size, 0.008, mat);
  along.name = 'skirting-solid-wall';
  along.position.set(WALL + T / 2, H / 2, 0);
  group.add(along);

  // 右墙与前墙的踢脚线（2026-12-07 密封补齐；窗墙是落地玻璃没有踢脚线）
  const right = along.clone();
  right.name = 'skirting-wall-right';
  right.position.set(-WALL - T / 2, H / 2, 0);
  group.add(right);

  const front = along.clone();
  front.name = 'skirting-wall-front';
  front.rotation.y = Math.PI / 2; // 长轴转沿 x
  front.position.set(0, H / 2, -WALL - T / 2);
  group.add(front);
  return group;
}

// ============================================================
// 照明：吊灯悬在桌面上方
// ============================================================

function buildLights() {
  const group = new THREE.Group();
  group.name = 'lights';

  const hemi = new THREE.HemisphereLight(PALETTE.skyCool, PALETTE.floor, 0.85);
  hemi.name = 'light-hemi';
  group.add(hemi);

  // 顶部柔光：不投影，只把地板从死黑里捞出来
  const fill = new THREE.DirectionalLight(0xfff2e2, 0.75);
  fill.name = 'light-fill-top';
  fill.position.set(1.5, 5.5, 2.5);
  group.add(fill);

  const ambient = new THREE.AmbientLight(0xdce6f0, 0.35);
  ambient.name = 'light-ambient';
  group.add(ambient);

  // 暖主光（无灯罩载体）：2026-12-07 张鹏定稿去掉吊灯模型（画面多余），
  // 光保留。位置从吊灯线端的 2.05m 抬到 2.6m——房间高 3m，更接近天花板
  // 的自然顶光；桌区照明焦点不变（桌面 y≈0.75、伙伴坐于桌前）。
  const lampPos = [-1.5, 2.6, -1.45];

  const point = new THREE.PointLight(PALETTE.lampWarm, 20, 7.5, 2);
  point.name = 'light-lamp';
  point.position.set(...lampPos);
  // 不投影：PointLight 阴影是 6 面 cubemap，每帧多 6 次场景 pass（蒙皮模型
  // CPU 蒙皮计算 ×6）。桌区影子由下方 spot（1 面）承担，视觉几乎无差。
  // 这是 2026-12-07 转动视角卡顿排查的主削减项：每帧 655 万 tris 中约 3/4
  // 来自阴影 pass。
  point.castShadow = false;
  point.shadow.mapSize.set(512, 512);
  point.shadow.bias = -0.003;
  point.shadow.normalBias = 0.02;
  point.shadow.radius = 3;
  group.add(point);

  const spot = new THREE.SpotLight(PALETTE.lampWarm, 26, 6.5, Math.PI / 4, 0.8, 2);
  spot.name = 'light-spot';
  spot.position.set(...lampPos);
  spot.target.position.set(lampPos[0], 0, lampPos[2] + 0.5);
  spot.castShadow = true;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.radius = 4;
  spot.shadow.bias = -0.004;
  spot.shadow.normalBias = 0.02;
  group.add(spot);
  group.add(spot.target);

  // 窗外冷光：从窗墙（z = -3）打进来。
  // 日照光斑（2026-12-15 张鹏「窗户的日照光照变化」）：castShadow 开启后，
  // 太阳方位由 daylight.js 随时间推移（晨东低 → 午高 → 昏西低），窗框投影
  // 在地板上真的从东向西扫——这是「日照」的体感来源。1 个方向光阴影 pass
  // 与现有 spot 同级（2026-12-07 卡顿排查的预算内：当时砍掉的是 6 面
  // cubemap 的 PointLight 阴影，这里只加 1 面）。
  const sky = new THREE.DirectionalLight(PALETTE.skyCool, 1.0);
  sky.name = 'light-sky';
  sky.position.set(1.2, 3.4, -7.5);
  sky.castShadow = true;
  sky.shadow.mapSize.set(1024, 1024);
  // 阴影相机罩住房间即可：6×6 地面 + 3m 高，正交半宽 4m 足够
  sky.shadow.camera.left = -4;
  sky.shadow.camera.right = 4;
  sky.shadow.camera.top = 4;
  sky.shadow.camera.bottom = -4;
  sky.shadow.camera.near = 0.5;
  sky.shadow.camera.far = 25;
  sky.shadow.bias = -0.002;
  sky.shadow.normalBias = 0.02;
  sky.shadow.radius = 3;
  group.add(sky);
  group.add(sky.target);            // target 默认 (0,0,0)，必须挂进场景才生效

  return group;
}

// ── 天花板（2026-12-07 补）：6×6 平面 y=3、法线朝下。此前机位视锥上缘
//    直接扫到 scene.background，房间看着像露天。墙高**不动**——6×6×3 是
//    XQ-008 定稿的空间口径（1 单位 = 1 米）。暖白 clay：受 hemi/ambient
//    照明，夜里随 daylight 自然压暗，白天是干净的顶面。
function buildCeiling() {
  const group = new THREE.Group();
  group.name = NAME.ceiling;
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(ROOM.size, ROOM.size),
    clay(PALETTE.white, { roughness: 0.95 })
  );
  plane.name = 'ceiling-plane';
  plane.rotation.x = Math.PI / 2; // PlaneGeometry 法线 +z → 转朝下，房内视角可见
  plane.position.y = ROOM.wallHeight;
  group.add(plane);
  return group;
}

// ============================================================
// 组装
// ============================================================

export function createRoom({ grid = true } = {}) {
  const room = new THREE.Group();
  room.name = 'room';

  room.add(buildFloor());
  room.add(buildCeiling());
  room.add(buildSolidWall());   // x = -3：镜子 + 日历（画面左）
  room.add(buildWallRight());   // x = +3：密封右墙（房外视角自动剔除）
  room.add(buildWallFront());   // z = +3：密封前墙（同上，机位侧）
  room.add(buildWindow());       // z = -3：整面落地窗（画面右）
  room.add(buildSkirting());

  room.add(buildDesk());
  room.add(buildDeskCabinet());
  room.add(buildChair());
  room.add(buildMonitor());
  room.add(buildKeyboard());
  room.add(buildMouse());
  room.add(buildClock());
  room.add(buildPlant());
  room.add(buildMug());

  room.add(buildMirror());
  room.add(buildCalendar());

  room.add(buildLights());

  if (grid) {
    const gridHelper = new THREE.GridHelper(ROOM.size, ROOM.size, 0x8d8375, 0x8d8375);
    gridHelper.name = 'grid';
    gridHelper.position.y = 0.002;
    gridHelper.material.opacity = 0.28;
    gridHelper.material.transparent = true;
    room.add(gridHelper);
  }

  // 伙伴占位（XQ-004 建几何体）：坐在椅子上
  const partnerAnchor = new THREE.Object3D();
  partnerAnchor.name = NAME.partner;
  partnerAnchor.position.set(-2.18, SEAT_H, -1.45);
  partnerAnchor.rotation.y = -Math.PI / 2;
  room.add(partnerAnchor);

  return room;
}

export { DESK_H, DESK_L, DESK_D, CABINET_H, SEAT_H };
