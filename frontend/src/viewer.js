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
 *   ?az=42&el=15&dist=7.9
 *
 * XQ-009 新增 flyTo：HUD 演示工具条的镜头快捷跳转（easeInOutQuad，
 * 飞行期间临时禁用 controls，避免 damping 与直接写 position 相互打架）。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ROOM } from './scene/room.js';

/**
 * 默认机位（单一真相源：main.js 的 VIEWS.default 也引用这里）。
 * 口径与 README 的 ?az/?el/?dist 一致；target 是视线落点。
 */
export const DEFAULT_CAM = {
  // 观察点 = 伙伴胸口（2026-12-07 张鹏：相机转动的中心是小角色）。
  // 伙伴 group 原点在 (-2.024, 0.25, -1.45)（椅面），身高 1.15 → 胸口 ≈0.85。
  target: [-2.02, 0.85, -1.45],
  azimuth: 50, elevation: 12, distance: 7.9,
};

export function createViewer(canvas, { azimuth, elevation, distance, free } = {}) {
  // fov 42：基准图的构图是「近一点、广一点」，50 会把房间压小、边缘拉出畸变
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 1.2;
  controls.maxDistance = 8.2; // 默认机位 7.9——拉远的极限≈「回到总览」，滚不出虚空感
  // 角度（方位/俯仰）不再做死限制（2026-12-07 张鹏：有位置穿墙钳制就够了，
  // 角度钳着手感差）。穿墙由 applyWallClamp 兜底：相机位置越过任一墙面
  // （含天花板 y=2.85 / 地板 y=0.15）即钳回墙面缓冲处，贴墙滑行。
  // ?free=1 解除墙钳与距离上限（调试/取证用，README 有记录）。
  if (free) {
    controls.minDistance = 0.1;
    controls.maxDistance = 20;
  }

  // ── 相机穿墙钳制（2026-12-07 张鹏设计：摄像机位置与墙面坐标重叠时就
  //    停止继续移动）── 每帧检测相机位移线段是否穿过任一墙平面（交点落在
  //    墙矩形内才算，从墙角外侧绕过不拦）；穿越轴钳回墙面缓冲处（0.15m），
  //    另两轴保留 → 贴墙滑行而非冻死。flyTo 飞行豁免（镜头调度要穿墙进
  //    房间，如点水杯/日历）；?free=1 解除。默认机位与物件机位分处墙两侧，
  //    各自区域内拖拽完全自由，跨墙只能走 flyTo。
  const WALL_BUF = 0.15;
  const HALF = ROOM.size / 2;
  const ROOM_H = ROOM.wallHeight;
  const WALL_PLANES = [
    { axis: 0, plane: HALF + WALL_BUF, min: -HALF, max: HALF }, // 右墙 x=+3
    { axis: 0, plane: -HALF - WALL_BUF, min: -HALF, max: HALF }, // 左墙 x=-3
    { axis: 2, plane: HALF + WALL_BUF, min: -HALF, max: HALF }, // 前墙 z=+3
    { axis: 2, plane: -HALF - WALL_BUF, min: -HALF, max: HALF }, // 窗墙 z=-3
    { axis: 1, plane: ROOM_H - WALL_BUF, min: -HALF, max: HALF }, // 天花板 y=3
    { axis: 1, plane: WALL_BUF, min: -HALF, max: HALF },          // 地板 y=0
  ];
  // 张鹏机制实现要点：OrbitControls 的 wheel/键盘回调会**立即内部 update**
  // 并改 position（一帧内可能连穿多面墙），渲染帧开头才记录 prev 会错过
  // 穿越瞬间。因此锚点是「上一个确认合法的位置 lastLegal」——每帧渲染时
  // 从锚点向当前位置做穿越检测：非法则钳回最早交点的墙（迭代收敛），
  // 合法则推进锚点。flyTo 落点视为合法（镜头调度本来就穿墙）。
  const wallClampOn = !free;
  const lastLegal = camera.position.clone();
  function applyWallClamp() {
    const p = camera.position;
    for (let iter = 0; iter < 3; iter++) {
      let bestT = Infinity;
      let bestAxis = -1;
      let bestPlane = 0;
      for (const w of WALL_PLANES) {
        const a = lastLegal.getComponent(w.axis);
        const b = p.getComponent(w.axis);
        // sign 判定（含等号边界）：锚点恰在墙面时（上帧钳过），往房间里走
        // 也算穿越；贴墙切向移动两侧同号放行
        const sa = Math.sign(a - w.plane);
        const sb = Math.sign(b - w.plane);
        if (sa === sb) continue;
        const t = (w.plane - a) / (b - a);
        const ix = lastLegal.x + (p.x - lastLegal.x) * t;
        const iy = lastLegal.y + (p.y - lastLegal.y) * t;
        const iz = lastLegal.z + (p.z - lastLegal.z) * t;
        // 交点的另两轴分量按墙朝向取：x 墙看 (y,z)、地板/顶看 (x,z)、z 墙看 (x,y)
        const [hitA, hitB] = w.axis === 0 ? [iy, iz] : w.axis === 1 ? [ix, iz] : [ix, iy];
        if (hitA < w.min || hitA > w.max || hitB < w.min || hitB > w.max) continue;
        if (t < bestT) {
          bestT = t;
          bestAxis = w.axis;
        }
      }
      if (bestAxis < 0) {
        lastLegal.copy(p); // 本帧位置合法，推进锚点
        return;
      }
      // 拒绝式冻结（张鹏原话「停止继续移动」）：穿越轴分量停在锚点值，
      // 而不是吸附到墙面——吸附会与 dolly 的 damping 残留每帧拉锯（抖动
      // 根源）。另一轴合法分量保留 → 沿墙切向仍可滑行。
      p.setComponent(bestAxis, lastLegal.getComponent(bestAxis));
      // 清掉残留输入动量：damping 会把 wheel 缩放的 radiusDelta 慢慢消耗
      // 几十帧，每帧用内部 spherical 重写 position，与墙面钳制打架。
      controls._sphericalDelta?.set(0, 0, 0);
      controls._panDelta?.set(0, 0, 0);
      // 锚点不推进（保持冻结前合法位置），穿越轴分量持续被拒直到不再穿墙
    }
  }

  // ── 机位：站在 (+x,+z) 墙角外侧，日历墙在左、窗墙在右 ──
  //   几何依据（验算）：机位在 (+x,+z) 时，x=-3 那面墙必然落画面左、z=-3 那面墙必然落画面右。
  //   所以实体墙开 x=-3、窗墙开 z=-3（见 room.js「布局定稿」）。
  //   参考图构图：实体墙占左 1/3（椭圆镜+挂历）、整面窗占右 2/3、桌椅在中段、地板占下部、吊灯在桌面上方。
  //   2026-12-07 复审：原 az≈57° 时视线与显示器共线，伙伴的脸被屏幕正挡
  //   （核心角色第一眼看不见）。az=50° 往侧面偏 7° 后显示器退到伙伴右侧，
  //   基准构图（左墙 1/3 + 窗 2/3）不受影响。机位口径与 README ?az/?el/?dist 一致。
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

  function update() {
    if (flight) {
      const k = Math.min(1, (performance.now() - flight.t0) / flight.dur);
      const e = k < 0.5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2;
      camera.position.lerpVectors(flight.fromPos, flight.toPos, e);
      controls.target.lerpVectors(flight.fromTgt, flight.toTgt, e);
      camera.lookAt(controls.target);
      if (k >= 1) {
        flight = null;
        controls.enabled = true;
      }
      lastLegal.copy(camera.position); // flyTo 落点即合法锚点（穿墙是合法调度）
      return;
    }
    controls.update();
    if (wallClampOn) applyWallClamp(); // 撞墙即停（贴墙滑行），合法则推进锚点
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
