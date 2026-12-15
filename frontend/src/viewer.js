/**
 * 相机与轨道控制 —— XQ-003 机位对齐基准图 + XQ-009 flyTo
 * owner: A（张鹏）
 *
 * 交互：OrbitControls 拖拽旋转 / 滚轮缩放 / 右键平移。
 * 约束：不许钻到地板下（maxPolarAngle）、距离有上下限，免得演示时一滚轮钻进墙里出不来。
 *
 * M3-1 机位调整（依据 04-视觉参考/房间-建模基准.jpeg）：
 *   原 (4.4, 3.2, 4.8) fov 50 → 视点过高、房间在画面里偏小，桌面看不到物件细节。
 *   新机位视点约 1.55m（略高于桌面 0.75m 与椅子座面 0.45m），fov 42。
 *
 * ── 朝向要点（踩过一次坑才写对）──
 *   房间只有**左墙 x=-3** 与**窗墙 z=-3**（落地窗整面）。
 *   基准图是「站在敞口侧往房间里看」：**左墙占画面左 1/3、落地窗占右 2/3**。
 *   所以机位必须在 **+x 一侧**、镜头朝 **-x** 方向。
 *   第一版把相机放在 (3.1, 1.55, 3.2) 却沿用旧朝向，镜头朝 -x-z 看左后角，
 *   结果落地窗整个在画面外，右侧全是空背景色 —— 窗景消失。
 *   现用 spherical 直接给出「方位角 + 距离」，不再靠 position 试。
 *
 * 初始机位可用 URL 参数覆盖（验收与录像要固定机位，见 README）：
 *   ?az=42&el=15&dist=3.8
 *
 * XQ-009 新增 flyTo：HUD 演示工具条的镜头快捷跳转（easeInOutQuad，
 * 飞行期间临时禁用 controls，避免 damping 与直接写 position 相互打架）。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/**
 * 默认机位（单一真相源：main.js 的 VIEWS.default 也引用这里）。
 * 口径与 README 的 ?az/?el/?dist 一致；target 是视线落点。
 */
export const DEFAULT_CAM = {
  // 观察点 = 房间中心（2026-12-14 张鹏定稿「在正方形里画一个圆」：轨道圆心
  // = 房间中心，相机贴 3.6–4.6m 环带绕房间转，取代 12-07 的「target=伙伴
  // 胸口」机位与一切逐帧钳制）。默认机位下伙伴在中轴线上仅偏 ~3°，构图
  // 不丢；推近看角色走 HUD「椅位」机位或点物件 flyTo。
  // y=0.9 ≈ 伙伴胸口/桌面上方，视线自然落在生活区。
  // distance 3.8：保证默认机位 (2.85, 1.69, 2.39) 严格在墙内侧面之内，
  // 首帧不会被箱体钳制拉跳（见下方 CLAMP 注释）。
  target: [0, 0.9, 0],
  azimuth: 50, elevation: 12, distance: 3.8,
};

export function createViewer(canvas, { azimuth, elevation, distance, free } = {}) {
  // fov 42：基准图的构图是「近一点、广一点」，50 会把房间压小、边缘拉出畸变
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  // 圆轨道环带（张鹏「正方形里画圆」）：滚轮只在 3.3–4.2m 窄带内微调，
  // 永远贴墙绕房间转，绝不滚进虚空。
  // 墙限制（2026-12-14 张鹏：不要能穿墙）：相机箱体钳制——
  //   相机位置每帧收进房间内壁 (±3.05, 0.35–2.75) 构成的箱子内。
  //   与 12-07 那版「穿越检测 + 冻结」不同：这不是对位移做拒绝，而是
  //   位置本身出箱即沿 target→相机方向整体收回（一步到位）。钳制只改
  //   距离分量、不改角度，且越界量单调收敛（damping 衰减下每帧更小），
  //   不会出现「输入动量 vs 钳制」的逐帧拉锯 → 无抖动。
  //   环带内限 3.3 > 房间内接半径≈3.0？不对：3.3 在斜方位会出墙（z 或
  //   x 分量 > 3.05），所以箱钳负责兜底，minDistance 只防怼脸。
  //   默认机位 3.8 落 (2.85,·,2.39) 严格在箱内（验算过），首帧零跳变。
  controls.minDistance = 2.2;
  controls.maxDistance = 4.2;
  // 俯仰死限制（此前注释声称有 maxPolarAngle 实则从未设置——钻地板的根源）。
  // 角度按几何反推（地板/顶由箱钳 FLOOR_Y/CEIL_Y 兜底，角度是第一道闸）：
  //   y = target.y + d·cos(polar)。地板线 0.35（踢脚线 0.15 之上、椅面 0.45
  //   之下）：d 最小 2.2 时最危险 → polarMax = acos((0.35-0.9)/2.2) = 1.823。
  //   天花板 2.75：d 最大 4.2 时最危险 → polarMin = acos((2.75-0.9)/4.2) = 1.115。
  //   （首版随手写的 0.35 rad 在 d=4.2 时 y 冲到 4.85 直接穿顶——教训：
  //   极角限制必须按距离极值反推，不能拍脑袋。）
  controls.maxPolarAngle = 1.823; // 相机最低贴到 y≈0.35（地板线上）
  controls.minPolarAngle = 1.115; // 相机最高顶到 y≈2.75（天花板下）
  if (free) {
    controls.minDistance = 0.1;
    controls.maxDistance = 20;
    controls.maxPolarAngle = Math.PI - 0.01;
    controls.minPolarAngle = 0.01;
  }

  // ── 机位：圆轨道 + 箱体钳墙（张鹏「正方形里画圆」定稿）──
  //   相机绕房间中心 (0,0) 贴墙环带转；拖拽 = 绕房间换墙观察，配合
  //   hideFacingWalls（main.js）相机面向哪面墙就隐哪面，画面永远是房间内部。
  //   出墙由下方 applyBoxClamp 收回（见上段注释：只收距离不改角度，无拉锯）。
  //   az=50° 时相机在 (+x,+z) 墙角：x=-3 实体墙落画面左、z=-3 窗墙落画面右
  //   （几何验算见 room.js「布局定稿」），基准构图（左墙 1/3 + 窗 2/3）不变。
  //   ?free=1 解除环带（调试/取证用，README 有记录）。
  controls.target.set(...DEFAULT_CAM.target);
  applyOrbit(camera, controls.target, DEFAULT_CAM);
  camera.lookAt(controls.target);
  if (azimuth !== undefined || elevation !== undefined || distance !== undefined) {
    applyOrbit(camera, controls.target, { azimuth, elevation, distance });
  }
  controls.update();

  // ── 相机飞行（XQ-009 HUD 工具条用）──
  let flight = null;

  /**
   * 平滑飞向指定机位。durationMs 默认 900ms，easeInOutQuad。
   * 飞行期间禁用 controls（用户输入在飞行结束后恢复生效），
   * 结束后交还 controls 并 update 一次，让 damping 状态连续。
   */
  const BASE_MIN_DISTANCE = 2.2; // 与构造处的环带内限一致（轨道常态下限）
  function flyTo(position, target, durationMs = 900) {
    flight = {
      t0: performance.now(),
      dur: Math.max(1, durationMs),
      fromPos: camera.position.clone(),
      toPos: new THREE.Vector3(position[0], position[1], position[2]),
      fromTgt: controls.target.clone(),
      toTgt: new THREE.Vector3(target[0], target[1], target[2]),
    };
    controls.enabled = false;
  }

  // 箱体钳制（?free=1 解除）。房间内壁 0.05m 缓冲；除四面竖墙外，
  // 地板（0.35，张鹏 12-14：抬高点，别贴穿地面）与天花板（2.75）
  // 一并钳——俯仰角限制管「拖拽方向」，这里管「最终位置」，双保险。
  const BOX = 3.05;
  const FLOOR_Y = 0.35;
  const CEIL_Y = 2.75;
  function applyBoxClamp() {
    if (free) return;
    const p = camera.position;
    const out = Math.max(Math.abs(p.x), Math.abs(p.z)) - BOX;
    const below = FLOOR_Y - p.y;
    const above = p.y - CEIL_Y;
    const excess = Math.max(out, below, above);
    if (excess <= 0) return;
    // 沿 target→相机方向收回越界量：距离变短、角度不变 → 不与 damping 拉锯。
    // 竖墙越界收水平分量对应的径向量；地板/顶越界同理沿径向收（球坐标下
    // 等效于把俯仰往回推一点），一步到位，damping 残留单调衰减。
    // 位置钳完用 saveState 把 controls 的内部球坐标同步过来——不碰私有
    // _sphericalDelta（12-15 pi 审核：three 升级随时改名），update() 下帧
    // 会按 saveState 后的 target/position 重算 spherical，残留动量自然衰减。
    const dir = p.clone().sub(controls.target).normalize();
    p.addScaledVector(dir, -excess);
    controls.saveState();
  }

  function update() {
    if (flight) {
      const k = Math.min(1, (performance.now() - flight.t0) / flight.dur);
      const e = k < 0.5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2;
      camera.position.lerpVectors(flight.fromPos, flight.toPos, e);
      controls.target.lerpVectors(flight.fromTgt, flight.toTgt, e);
      camera.lookAt(controls.target);
      if (k >= 1) {
        // 特写机位半径可小于轨道下限 2.2（点物件推近）：update() 下一帧会把
        // radius 钳回 minDistance，相机被弹出去。按本程落点半径放宽下限，
        // 拉远回房间（default，3.8）时自然恢复 2.2 的防怼脸口径。
        // ?free=1 调试模式下 minDistance=0.1，不覆盖。
        if (!free) {
          controls.minDistance = Math.min(
            BASE_MIN_DISTANCE,
            Math.max(0.3, flight.toPos.distanceTo(flight.toTgt)),
          );
        }
        flight = null;
        controls.enabled = true;
      }
      return;
    }
    controls.update();
    applyBoxClamp(); // 出墙即沿视线方向收回（只收距离，无拉锯）
  }

  return {
    camera,
    controls,
    flyTo,
    resize(width, height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    update,
  };
}

/**
 * 把相机摆到指定球面机位。走的是与 OrbitControls 同一套球面坐标，
 * 所以这里转得对，拖拽就一定转得对。
 * azimuth：绕 y 轴方位角，度；0 = 从 +z 方向看，90 = 从 +x 方向看
 * elevation：仰角，度；0 = 与目标同高，90 = 正上方俯视
 * distance：与目标的距离，米
 */
export function applyOrbit(camera, target, { azimuth, elevation, distance }) {
  if (azimuth === undefined && elevation === undefined && distance === undefined) return;

  const spherical = new THREE.Spherical().setFromVector3(
    camera.position.clone().sub(target)
  );
  if (Number.isFinite(azimuth)) spherical.theta = THREE.MathUtils.degToRad(azimuth);
  if (Number.isFinite(elevation)) spherical.phi = THREE.MathUtils.degToRad(90 - elevation);
  if (Number.isFinite(distance)) spherical.radius = distance;
  spherical.makeSafe();

  camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(spherical));
}
