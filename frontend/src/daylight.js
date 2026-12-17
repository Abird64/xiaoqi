/**
 * 昼夜光照 —— 界面原型 §二「右墙落地窗：昼夜光线 + 外部景观」（UC-02 房间氛围）
 * owner: A（张鹏）
 *
 * 输入「一天内的分钟数」，对一组关键帧做线性插值，一次性写入：
 *   - 场景背景色（scene.background，与窗外天色衔接）
 *   - 五盏灯的强度/颜色（hemi / fill / ambient / 吊灯 point+spot / 窗外 sky）
 *   - 吊灯辉光 sprite 透明度（夜里灯是主角）
 *   - renderer.toneMappingExposure（夜压暗一档）
 *   - 窗外城市贴图（day / dusk / night 三张，离散切换）
 *
 * 只调强度与颜色、不动灯位：位置一动影子乱跳，房间立刻不像同一个房间。
 * 正午关键帧 = 现有基准值（XQ-009 视觉精修定稿的那组），白天画面不变。
 */
import * as THREE from 'three';

/** 关键帧：t=分钟数（0–1440）。首尾相接（0 与 1440 同值）保证跨零点插值连续。 */
const KEYS = [
  {
    t: 0, // 深夜
    bg: '#0c1420', hemi: 0.16, fill: 0.06, amb: 0.10, sky: 0.05, lamp: 1.0,
    hemiSky: '#1c2a44', fillC: '#8fa3c8', skyC: '#3a4a70', expo: 1.0,
    glow: 1.0, city: 'night',
    sunAz: 90, sunEl: 0,           // 夜里太阳在地平线下：方位占位，强度≈0 不可见
  },
  {
    t: 330, // 5:30 黎明前
    bg: '#1a2436', hemi: 0.26, fill: 0.10, amb: 0.14, sky: 0.12, lamp: 0.9,
    hemiSky: '#2a3854', fillC: '#98a4c4', skyC: '#5a6a90', expo: 1.04,
    glow: 0.9, city: 'night',
    sunAz: 90, sunEl: -6,
  },
  {
    t: 390, // 6:30 日出：暖橙低色温从窗进来（太阳在东，光斑斜长拉进房间）
    bg: '#7e6a62', hemi: 0.5, fill: 0.3, amb: 0.2, sky: 0.55, lamp: 0.5,
    hemiSky: '#9a7a68', fillC: '#ffc890', skyC: '#e8905a', expo: 1.1,
    glow: 0.5, city: 'dusk',
    sunAz: 68, sunEl: 10,
  },
  {
    t: 540, // 9:00 早晨过渡到白天（太阳升高，光斑变短）
    bg: '#8fa5bd', hemi: 0.72, fill: 0.58, amb: 0.3, sky: 0.85, lamp: 0.22,
    hemiSky: '#7e94b0', fillC: '#fff2e2', skyC: '#8fb2d8', expo: 1.13,
    glow: 0.3, city: 'day',
    sunAz: 55, sunEl: 32,
  },
  {
    t: 720, // 12:00 正午 = 基准值（XQ-009 定稿，白天观感不变；太阳最高、光斑最短）
    bg: '#8fa5bd', hemi: 0.85, fill: 0.75, amb: 0.35, sky: 1.0, lamp: 0.18,
    hemiSky: '#8fa5bd', fillC: '#fff2e2', skyC: '#9ab6d8', expo: 1.15,
    glow: 0.25, city: 'day',
    sunAz: 30, sunEl: 55,
  },
  {
    t: 1020, // 17:00 下午偏暖（太阳西斜，光斑往房间深处走）
    bg: '#93a0b4', hemi: 0.72, fill: 0.6, amb: 0.3, sky: 0.85, lamp: 0.25,
    hemiSky: '#8a94a8', fillC: '#ffedd2', skyC: '#9ab0cc', expo: 1.12,
    glow: 0.3, city: 'day',
    sunAz: -15, sunEl: 25,
  },
  {
    t: 1125, // 18:45 黄昏晚霞（太阳落向西地平线，暖橙长影）
    bg: '#8a6a70', hemi: 0.5, fill: 0.32, amb: 0.22, sky: 0.6, lamp: 0.55,
    hemiSky: '#8a6a74', fillC: '#ffc49a', skyC: '#e08050', expo: 1.1,
    glow: 0.55, city: 'dusk',
    sunAz: -35, sunEl: 6,
  },
  {
    t: 1230, // 20:30 入夜
    bg: '#26324a', hemi: 0.28, fill: 0.12, amb: 0.14, sky: 0.15, lamp: 0.92,
    hemiSky: '#2a3a58', fillC: '#9ab0d0', skyC: '#48587a', expo: 1.02,
    glow: 0.92, city: 'night',
    sunAz: -60, sunEl: -8,
  },
  {
    t: 1440, // 24:00 回到深夜（与 t=0 相同，跨零点连续）
    bg: '#0c1420', hemi: 0.16, fill: 0.06, amb: 0.10, sky: 0.05, lamp: 1.0,
    hemiSky: '#1c2a44', fillC: '#8fa3c8', skyC: '#3a4a70', expo: 1.0,
    glow: 1.0, city: 'night',
    sunAz: 90, sunEl: 0,
  },
];

const cA = new THREE.Color();
const cB = new THREE.Color();

/** 分钟数 → 区间 [a, b] 与插值系数 k（0-1440 环形） */
function bracket(minute) {
  const t = ((minute % 1440) + 1440) % 1440;
  for (let i = 1; i < KEYS.length; i++) {
    if (t <= KEYS[i].t) return [KEYS[i - 1], KEYS[i], (t - KEYS[i - 1].t) / (KEYS[i].t - KEYS[i - 1].t)];
  }
  return [KEYS[0], KEYS[1], 0];
}

export function createDaylight(scene, renderer) {
  const byName = (name) => scene.getObjectByName(name);
  const refs = {
    hemi: byName('light-hemi'),
    fill: byName('light-fill-top'),
    amb: byName('light-ambient'),
    lampPoint: byName('light-lamp'),
    lampSpot: byName('light-spot'),
    bounce: byName('study-bounce'),
    sky: byName('light-sky'),
    // lamp-glow 辉光 sprite 已随吊灯模型移除（2026-12-07）：byName 返回 null，
    // 下方 if (r.glow) 判空安全；glow 关键帧字段保留，以后有发光体可复用。
    glow: byName('lamp-glow'),
    city: byName('window-city'),
  };

  // 正午基准强度（room.js buildLights 的定稿值）—— lamp 关键帧是该基准的倍率
  const LAMP_BASE = { point: 20, spot: 26 };
  let lastCity = null;

  return {
    /** 把一天内的分钟数写进灯光/背景/窗景。渲染循环每帧调用，成本可忽略。 */
    apply(minute) {
      const [a, b, k] = bracket(minute);
      const lerp = (x, y) => x + (y - x) * k;
      const lerpC = (hexA, hexB, target) => {
        cA.set(hexA);
        cB.set(hexB);
        target.copy(cA).lerp(cB, k);
      };

      // 背景与天空色（scene.background 与窗外 city 贴图的天色衔接）
      lerpC(a.bg, b.bg, scene.background);

      const r = refs;
      if (r.hemi) r.hemi.intensity = lerp(a.hemi, b.hemi);
      if (r.fill) {
        r.fill.intensity = lerp(a.fill, b.fill);
        lerpC(a.fillC, b.fillC, r.fill.color);
      }
      if (r.amb) r.amb.intensity = lerp(a.amb, b.amb);
      if (r.sky) {
        // 夜里强度归零：关键帧的 sky 值是环境冷光底噪，但太阳在地平线下时
        //（sunEl<0，位置 y<0）方向光从地板下往上照——物理与视觉都不成立。
        // 12-15 pi 审核：README「夜里强度≈0」与代码不符。按仰角衰减，地面下→0。
        const elLerp = lerp(a.sunEl, b.sunEl);
        const sunUp = Math.max(0, Math.min(1, Math.sin((elLerp * Math.PI) / 180) * 6));
        r.sky.intensity = lerp(a.sky, b.sky) * sunUp;
        lerpC(a.skyC, b.skyC, r.sky.color);
        // 太阳方位（日照光斑的方向来源）：方位角 sunAz（°，0=正对窗内 -z→+z，
        // 正=偏东 +x 侧）+ 仰角 sunEl（°，地平线下为负）。方向光位置 = 球坐标
        // ×距离 12（远在阴影相机 far=25 内），target 固定房间中心 (0,0,0)——
        // 窗框/桌椅的影子随太阳走，光斑从东向西扫。
        const az = lerp(a.sunAz, b.sunAz);
        const el = lerp(a.sunEl, b.sunEl);
        const azR = (az * Math.PI) / 180;
        const elR = (el * Math.PI) / 180;
        const R = 12;
        r.sky.position.set(
          R * Math.cos(elR) * Math.sin(azR),
          R * Math.sin(elR),
          -R * Math.cos(elR) * Math.cos(azR)
        );
        // 太阳始终照向房间中心：target 已在场景里（room.js buildLights 挂的）
      }
      if (r.hemi && r.hemi.color) lerpC(a.hemiSky, b.hemiSky, r.hemi.color);
      if (r.lampPoint) r.lampPoint.intensity = LAMP_BASE.point * lerp(a.lamp, b.lamp);
      if (r.lampSpot) r.lampSpot.intensity = LAMP_BASE.spot * lerp(a.lamp, b.lamp);
      if (r.bounce) {
        // 夜间压低直射亮度，给背光侧保留冷调反光。
        const daylight = Math.min(1, r.sky.intensity);
        r.bounce.color.setHex(0xaabbff).lerp(r.fill.color, daylight);
        r.bounce.intensity = 0.48 + daylight * 0.32;
        r.sky.intensity *= 1.65;
        r.lampPoint.intensity *= 0.54;
        r.lampSpot.intensity *= 0.8;
      }
      if (r.glow) r.glow.material.opacity = 0.78 * lerp(a.glow, b.glow);
      if (renderer) renderer.toneMappingExposure = lerp(a.expo, b.expo);

      // 窗景贴图：离散三段，过渡段过半即切（贴图无法渐变，避免闪烁）
      const cityName = k < 0.5 ? a.city : b.city;
      if (r.city && cityName !== lastCity) {
        const tex = r.city.userData.cityTextures?.[cityName];
        if (tex) {
          r.city.material.map = tex;
          r.city.material.needsUpdate = true;
          lastCity = cityName;
        }
      }
    },
  };
}
