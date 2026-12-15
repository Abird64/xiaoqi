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
 * 成长值 = 最近 7 天每日**最后一次上报**的步数之和 + 今日实时步数。
 *   - 历史部分走 GET /api/history（协议 §4.1 真链路），按 **UTC+8 墙钟**分日
 *     （review.md 时区红线：用 UTC 分组会跨天算错）；
 *   - 今日部分来自 WS phone 实时快照；
 *   - 历史拉不到时**停在种子阶段**（无数据不假装开花），拉到后立即升级。
 */
import * as THREE from 'three';

/** 阶段阈值（成长值 = 近 7 天累计步数）。日均 4k+ 一周即可开花，可调。 */
const STAGES = [
  { key: 'seed', min: 0, label: '种子' },
  { key: 'sprout', min: 2000, label: '发芽' },
  { key: 'seedling', min: 12000, label: '小苗' },
  { key: 'bloom', min: 30000, label: '开花' },
];
/** 各阶段可见叶片数与整体缩放（room.js 的 8 片桨形叶） */
const LEAF_COUNT = { seed: 0, sprout: 2, seedling: 5, bloom: 8 };
const LEAF_SCALE = { seed: 0.45, sprout: 0.55, seedling: 0.75, bloom: 1 };
const SEVEN_DAYS_MS = 7 * 86400_000;
const TZ8 = 8 * 3600_000; // UTC+8 墙钟口径（项目时间戳红线）

export function createPlantGrowth(plantGroup, { onStageChange } = {}) {
  // ---- 收集 room.js 建好的 8 片叶，记初始 scale（切阶段按比例回设，防重复乘） ----
  const leaves = [];
  for (let i = 0; i < 8; i++) {
    const m = plantGroup.getObjectByName(`plant-leaf-${i}`);
    if (m) leaves.push({ mesh: m, rest: m.scale.clone() });
  }

  // ---- 种子粒（seed 阶段土面上的一个小凸起，叶全隐时不至于空盆） ----
  const seed = new THREE.Mesh(
    new THREE.SphereGeometry(0.012, 8, 6),
    new THREE.MeshStandardMaterial({ color: 0x8a6b4f, roughness: 0.9, flatShading: true })
  );
  seed.name = 'plant-seed';
  seed.position.set(0.005, 0.108, 0.004);
  seed.visible = false;
  plantGroup.add(seed);

  // ---- 小花 ×3（bloom 专属：白/粉小球点缀叶丛顶部，low-poly 够用） ----
  const flowerMat = new THREE.MeshStandardMaterial({ color: 0xf2d8e4, roughness: 0.8, flatShading: true });
  const flowerMatB = new THREE.MeshStandardMaterial({ color: 0xf7f4ec, roughness: 0.8, flatShading: true });
  const flowers = [];
  [[-0.02, 0.255, 0.012, flowerMat], [0.018, 0.24, -0.014, flowerMatB], [0.008, 0.262, 0.02, flowerMat]].forEach(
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
  let historySum = null; // null = 历史未知（还没拉到/失败），已知后 ≥0
  let todaySteps = null;

  function stageFor(total) {
    let s = STAGES[0];
    for (const st of STAGES) if (total >= st.min) s = st;
    return s;
  }

  function applyStage(stage, total) {
    if (stage.key === stageKey) return;
    const first = stageKey === null;
    stageKey = stage.key;

    const n = LEAF_COUNT[stage.key];
    const k = LEAF_SCALE[stage.key];
    leaves.forEach(({ mesh, rest }, i) => {
      mesh.visible = i < n;
      mesh.scale.set(rest.x * k, rest.y * k, rest.z * k); // 绝对回设，不 multiply（防累乘）
    });
    seed.visible = stage.key === 'seed';
    flowers.forEach((f) => { f.visible = stage.key === 'bloom'; });

    if (!first && typeof onStageChange === 'function') {
      onStageChange(stage.label, total);
    }
  }

  function recompute() {
    if (historySum === null) {
      // 历史未知：保持种子阶段（无数据不猜），但不覆盖已有更高阶段
      if (stageKey === null) applyStage(STAGES[0], 0);
      return;
    }
    const total = historySum + (todaySteps ?? 0);
    applyStage(stageFor(total), total);
  }

  return {
    /** WS phone 快照更新时调用（steps 为 null = 今日无数据，不参与求和） */
    updateFromSteps(steps) {
      todaySteps = Number.isFinite(Number(steps)) ? Number(steps) : null;
      recompute();
    },
    /** 拉近 7 天历史算成长值；失败静默保持现状（不下调阶段） */
    async refreshFromHistory() {
      try {
        const from = Date.now() - SEVEN_DAYS_MS;
        const r = await fetch(`/api/history?from=${from}&to=${Date.now()}`);
        if (!r.ok) return;
        const data = await r.json();
        // 按 UTC+8 墙钟日分组，取每日最后一条非空 steps（当日累计口径）
        const perDay = new Map();
        for (const s of data.samples || []) {
          if (s.steps == null) continue;
          const day = new Date(s.ts + TZ8).toISOString().slice(0, 10);
          perDay.set(day, s.steps); // samples 按 ts 协议升序，后写覆盖 = 当日末值
        }
        historySum = 0;
        for (const v of perDay.values()) historySum += v;
        recompute();
      } catch {
        /* 历史拉不到：保持现状 */
      }
    },
    /** 当前阶段（调试/测试用） */
    get stage() {
      return stageKey;
    },
  };
}
