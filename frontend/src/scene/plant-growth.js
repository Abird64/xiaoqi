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

export function createPlantGrowth(plantGroup, { onStageChange, onGoal } = {}) {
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

  // 花茎长过叶尖，花冠朝向房间，在默认机位也能看清。
  const flowers = [];
  const petalsByFlower = [];
  const pot = plantGroup.getObjectByName('plant-pot');
  const plain = pot?.material.color.clone();
  const glaze = new THREE.Color(0x79b6a4);
  let streak = 0, opening = 0;
  const sphere = new THREE.SphereGeometry(1, 12, 8);
  const pollen = new THREE.MeshStandardMaterial({color:0xffac32});
  const stem = new THREE.MeshStandardMaterial({color:0x618542});
  for (const [i,x] of [-.066, 0, .068].entries()) {
    const flower = new THREE.Group();
    flower.name = `plant-flower-${i}`;
    const h = i === 1 ? .455 : .386;
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(.004,.005,h-.14,8),stem);
    stalk.position.set(x,(h+.14)/2,0);
    flower.add(stalk);
    const head = new THREE.Group();
    head.position.set(x,h,0);
    head.rotation.set(-.35,(i-1)*.32,0);
    const petals = new THREE.MeshStandardMaterial({color:i===1 ? 0xfff2cf : 0xff8793});
    for (let n=0;n<5;n++) {
      const petal = new THREE.Mesh(sphere,petals);
      petal.rotation.z=n*2*Math.PI/5;
      petal.translateY(.028);
      petal.scale.set(.019,.027,.012);
      head.add(petal);
    }
    const center = new THREE.Mesh(sphere,pollen);
    center.position.z=.011;
    center.scale.setScalar(.018);
    petalsByFlower.push(petals);
    head.add(center);
    flower.add(head);
    flower.visible=false;
    plantGroup.add(flower);
    flowers.push(flower);
  }

  const colors = new Map();
  for (const {mesh} of leaves) mesh.traverse(o=>{
    if (o.material?.color) colors.set(o.material,o.material.color.clone());
  });
  let goal=6000, fresh=false, vitality=1, wave=0, celebratedDay=null;
  const gold=new THREE.Color(0xe3ad41);
  function tint(level) {
    vitality=level;
    for (const [material,green] of colors) material.color.copy(green).lerp(gold,1-level);
  }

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
      // 头两片叶子朝两侧展开，避免从正面看时重合。
      mesh.rotation.z = stage.key === 'sprout' ? (i === 0 ? .52 : -.36) : 0;
      mesh.scale.set(rest.x * k, rest.y * k, rest.z * k); // 绝对回设，不 multiply（防累乘）
    });
    seed.visible = stage.key === 'seed';
    const bloom = stage.key === 'bloom';
    opening = bloom && notify && previous ? 1.8 : 0;
    flowers.forEach(f => {
      f.visible = bloom;
      f.scale.setScalar(opening ? .01 : 1);
    });

    if (notify && previous && stage.min > previous.min && typeof onStageChange === 'function') {
      wave=1.6;
      onStageChange(stage.label, total);
    }
  }

  function recompute(notify=false, historyChanged=false) {
    // 断流时保留最后一次成功计算的形态和叶色，首次打开仍能回放本地历史。
    if (!fresh && progress && !historyChanged) return;
    const today = dayOf(Date.now());
    const days = new Map();
    for (const sample of [...history,live]) {
      if (!Number.isFinite(sample?.ts) || !Number.isFinite(sample.steps) || sample.steps < 0) continue;
      const day = dayOf(sample.ts);
      if (day < today-6 || day > today) continue;
      if (!days.has(day) || days.get(day).ts <= sample.ts) days.set(day,sample);
    }
    if (!days.size) {
      tint(1);
      streak = 0;
      if (pot) pot.material.color.copy(plain);
      progress = null;
      stageKey = null;
      leaves.forEach(({mesh,rest}) => { mesh.visible = true; mesh.rotation.z=0; mesh.scale.copy(rest); });
      seed.visible = false;
      flowers.forEach(f => { f.visible = false; });
      return;
    }
    let total = 0;
    for (const sample of days.values()) total += sample.steps;
    // 不给尚未结束的今天扣分。缺记录的日子不参与，恢复速度是衰减的两倍。
    let level=1;
    for (let d=today-6; d<=today; d++) {
      const sample=days.get(d);
      if (!sample) continue;
      if (sample.steps>=goal) level=Math.min(1,level+.32);
      else if (d<today) level=Math.max(.2,level-.16);
    }
    tint(level);
    // 只奖励有记录的连续达标日。今天尚未结束时，先保留截至昨天的连续天数。
    const last = days.get(today)?.steps >= goal ? today : today-1;
    streak = 0;
    while (days.get(last-streak)?.steps >= goal) streak++;
    if (pot) pot.material.color.copy(streak>=3 ? glaze : plain);
    petalsByFlower.forEach((mat,i)=>{
      mat.color.setHex(i===1 ? 0xfff2cf : streak>=5 ? 0xb295ee : 0xff8793);
    });
    const stage = stageFor(total);
    const next = STAGES.find(s=>s.min>total);
    progress = {label:stage.label,total,next:next?.label,remaining:next ? next.min-total : 0};
    applyStage(stage,total,notify);
  }

  return {
    setGoal(value) {
      if (!Number.isInteger(value) || value<100 || value>100000) return;
      goal=value;
      recompute();
    },
    get vitality() { return vitality; },
    get goal() { return goal; },
    get streak() { return streak; },
    tick(dt) {
      if (opening>0) {
        opening=Math.max(0,opening-dt);
        flowers.forEach((f,i)=>{
          const amount=THREE.MathUtils.smoothstep(1.8-opening,.24*i,1.2+.24*i);
          f.scale.setScalar(.01+.99*amount);
        });
      }
      if (wave<=0) return;
      wave=Math.max(0,wave-dt);
      for (const [i,{mesh}] of leaves.entries()) {
        mesh.rotation.x=.16*wave*Math.sin(12*wave+i*.75);
      }
    },
    updateFromSteps(steps,ts,notify=false,synced=true) {
      fresh=synced;
      const previous=live;
      if (Number.isFinite(steps) && Number.isFinite(ts) && (!live || ts >= live.ts)) {
        if (live && dayOf(ts)>dayOf(live.ts)) history.push(live);
        live = {steps,ts};
        const day=dayOf(ts);
        const met=steps>=goal && day===dayOf(Date.now());
        if (fresh && met && celebratedDay!==day) {
          celebratedDay=day;
          if (notify && (!previous || dayOf(previous.ts)!==day || previous.steps<goal)) {
            wave=1.6;
            onGoal?.(goal);
          }
        }
      }
      recompute(notify);
    },
    async refreshFromHistory({ historyChanged=false }={}) {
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
        recompute(false, historyChanged);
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
