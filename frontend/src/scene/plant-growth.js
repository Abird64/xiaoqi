/**
 * 盆栽步数养成系统 —— 界面原型场景 8「步数的拟物载体」（UC-04 / FR-13）
 * owner: A（张鹏）
 *
 * 定位（原型原文）：一个独立养成系统，**只绑步数**。姿态归伙伴、喝水归水杯、
 * 步数归盆栽——一物一职责；盆栽不参与坐姿与喝水的评分。
 *
 * 形态：离散阶段，不连续长高（原型明确：low-poly 预算有限，「达标 → 升级」
 * 的成就感比连续长高更明确）：
 *   seed 种子 → sprout 发芽 → seedling 小苗 → bloom 开花
 *
 * 成长值 = 含今天的七个自然日，每日只计最新一次累计步数。
 *   - 历史部分走 GET /api/history（协议 §4.1 真链路），按 **UTC+8 墙钟**分日
 *     （review.md 时区红线：用 UTC 分组会跨天算错）；
 *   - 今日部分来自 WS phone 实时快照；
 *   - 没有数据时保留书架原有的装饰叶片，不虚构成长值。
 */
import * as THREE from 'three';

/** 阶段阈值（成长值 = 近 7 天累计步数）。日均 4k+ 一周即可开花，可调。 */
const STAGES = [
  { key: 'seed', min: 0, label: '种子' },
  { key: 'sprout', min: 2000, label: '发芽' },
  { key: 'seedling', min: 12000, label: '小苗' },
  { key: 'bloom', min: 30000, label: '开花' },
];
/** 各阶段可见叶片数与整体缩放（书架上的 9 片叶） */
const LEAF_COUNT = { seed: 0, sprout: 2, seedling: 5, bloom: 9 };
const LEAF_SCALE = { seed: 0.45, sprout: 0.55, seedling: 0.75, bloom: 1 };
const DAY = 86400_000;
const TZ8 = 8 * 3600_000; // UTC+8 墙钟口径（项目时间戳红线）

export function createPlantGrowth(plantGroup, { onStageChange } = {}) {
  // ---- 收集 书架盆栽的叶片支点，记初始 scale（切阶段按比例回设，防重复乘） ----
  const leaves = [];
  for (let i = 0; i < 9; i++) {
    const m = plantGroup.getObjectByName(`plant-leaf-${i}`);
    if (m) leaves.push({ mesh: m, rest: m.scale.clone() });
  }

  // ---- 种子粒（seed 阶段土面上的一个小凸起，叶全隐时不至于空盆） ----
  const seed = new THREE.Mesh(
    new THREE.SphereGeometry(0.012, 8, 6),
    new THREE.MeshStandardMaterial({ color: 0x8a6b4f, roughness: 0.9, flatShading: true })
  );
  seed.name = 'plant-seed';
  seed.position.set(0.005, 0.145, 0.004);
  seed.visible = false;
  plantGroup.add(seed);

  // ---- 小花 ×3（bloom 专属：白/粉小球点缀叶丛顶部，low-poly 够用） ----
  const flowerMat = new THREE.MeshStandardMaterial({ color: 0xf2d8e4, roughness: 0.8, flatShading: true });
  const flowerMatB = new THREE.MeshStandardMaterial({ color: 0xf7f4ec, roughness: 0.8, flatShading: true });
  const flowers = [];
  [[-0.02, 0.343, 0.012, flowerMat], [0.018, 0.334, -0.014, flowerMatB], [0.008, 0.352, 0.02, flowerMat]].forEach(
    ([x, y, z, mat], i) => {
      const f = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6), mat);
      f.name = `plant-flower-${i}`;
      f.position.set(x, y, z);
      f.visible = false;
      plantGroup.add(f);
      flowers.push(f);
    }
  );

  let stageKey = null;
  let progress = null;
  let history = [];
  let live = null;
  const dayOf = ts => Math.floor((ts + TZ8) / DAY);

  function stageFor(total) {
    let s = STAGES[0];
    for (const st of STAGES) if (total >= st.min) s = st;
    return s;
  }

  function applyStage(stage, total, notify) {
    if (stage.key === stageKey) return;
    const previous = STAGES.find(s=>s.key === stageKey);
    stageKey = stage.key;

    const n = LEAF_COUNT[stage.key];
    const k = LEAF_SCALE[stage.key];
    leaves.forEach(({ mesh, rest }, i) => {
      mesh.visible = i < n;
      mesh.scale.set(rest.x * k, rest.y * k, rest.z * k); // 绝对回设，不 multiply（防累乘）
    });
    seed.visible = stage.key === 'seed';
    flowers.forEach((f) => { f.visible = stage.key === 'bloom'; });

    if (notify && previous && stage.min > previous.min && typeof onStageChange === 'function') {
      onStageChange(stage.label, total);
    }
  }

  function recompute(notify=false) {
    const today = dayOf(Date.now());
    const days = new Map();
    for (const sample of [...history,live]) {
      if (!Number.isFinite(sample?.ts) || !Number.isFinite(sample.steps) || sample.steps < 0) continue;
      const day = dayOf(sample.ts);
      if (day < today-6 || day > today) continue;
      if (!days.has(day) || days.get(day).ts <= sample.ts) days.set(day,sample);
    }
    if (!days.size) {
      progress = null;
      stageKey = null;
      leaves.forEach(({mesh,rest}) => { mesh.visible = true; mesh.scale.copy(rest); });
      seed.visible = false;
      flowers.forEach(f => { f.visible = false; });
      return;
    }
    let total = 0;
    for (const sample of days.values()) total += sample.steps;
    const stage = stageFor(total);
    const next = STAGES.find(s=>s.min>total);
    progress = {label:stage.label,total,next:next?.label,remaining:next ? next.min-total : 0};
    applyStage(stage,total,notify);
  }

  return {
    updateFromSteps(steps,ts,notify=false) {
      if (Number.isFinite(steps) && Number.isFinite(ts) && (!live || ts >= live.ts)) {
        live = {steps,ts};
      }
      recompute(notify);
    },
    async refreshFromHistory() {
      const to = Date.now();
      const from = (dayOf(to)-6)*DAY-TZ8;
      try {
        const r = await fetch(`/api/history?kind=phone&limit=20000&from=${from}&to=${to}`);
        if (!r.ok) return;
        const data = await r.json();
        if (!Array.isArray(data.samples)) return;
        // 接口按时间升序，只留每天最后一次有效上报。
        const latest = new Map();
        for (const sample of data.samples) {
          if (Number.isFinite(sample.ts) && Number.isFinite(sample.steps) && sample.steps >= 0) {
            latest.set(dayOf(sample.ts),sample);
          }
        }
        history = [...latest.values()];
        recompute();
      } catch {
        // 网络异常时保留上一次成功同步的记录。
      }
    },
    get progress() { return progress; },
    /** 当前阶段（调试/测试用） */
    get stage() {
      return stageKey;
    },
  };
}
