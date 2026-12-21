/**
 * 物件点击拾取 —— 界面原型原则二「入口 = 物件」（房间就是首页，没有菜单）
 * owner: A（张鹏）
 *
 * Raycaster 命中 mesh 后沿 parent 链上爬，找到第一个在 PICKABLE 集合里的
 * group 名（room.js/materials.js 的 NAME 命名体系），交给 main.js 的
 * PICK_ACTIONS 分发动作（推近 / 浮卡 / 屏内应用窗）。
 *
 * 与 OrbitControls 共存：按下/抬起位移 > 6px 视为拖拽，不触发点击；
 * 悬停命中时把光标换成 pointer，给出「可点」暗示。
 */
import * as THREE from 'three';

/**
 * 可交互物件（界面原型 §二 物件×功能表中有入口功能的 5 件）：
 *   mug 水杯 → UC-03 喝水 | monitor 显示器 → 电脑屏 | calendar 日历本 → UC-04
 *   mirror 镜子 → UC-07 校准
 * 盆栽（常驻观察）、闹钟（到点自响）、吊灯（氛围）按原型**不做入口**，点了算空白。
 */
const PICKABLE = new Set(['mug', 'monitor', 'calendar', 'mirror']);

/** 射线只进这 5 组的子树：全场景 raycast 会扫到 28MB 蒙皮伙伴
 *  （SkinnedMesh 射线要逐顶点骨骼采样），拖视角时每 80ms 一次 = 掉帧源。 */
function collectPickTargets(scene) {
  const targets = [];
  for (const name of PICKABLE) {
    const obj = scene.getObjectByName(name);
    if (obj) targets.push(obj);
  }
  return targets;
}

export function createInteract(canvas, { camera, scene, onPick, onBlank, canPet } = {}) {
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let targets = collectPickTargets(scene);
  // 只对头部包围球求交，不遍历所有羽毛网格。
  const head = scene.getObjectByName('owl-head');
  const sphere = new THREE.Sphere();
  const contact = new THREE.Vector3();
  let downX = 0;
  let downY = 0;
  let lastHover = 0;

  function pickAt(clientX, clientY) {
    if (!targets.length) targets = collectPickTargets(scene); // room 晚于本模块建好时兜底
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(targets, true);
    if (head && canPet?.()) {
      sphere.center.setFromMatrixPosition(head.matrixWorld);
      sphere.radius = .26 * head.matrixWorld.getMaxScaleOnAxis();
      if (raycaster.ray.intersectSphere(sphere, contact) &&
          (!hits.length || contact.distanceTo(raycaster.ray.origin) < hits[0].distance)) return 'owl';
    }
    for (const hit of hits) {
      let o = hit.object;
      while (o) {
        if (PICKABLE.has(o.name)) return o.name;
        o = o.parent;
      }
    }
    return null;
  }

  const hint = document.createElement('span');
  hint.className = 'room-hint';
  hint.hidden = true;
  document.body.appendChild(hint);
  const labels = {owl:'小栖 · 摸摸头', mug:'水杯 · 记一杯', monitor:'电脑 · 小结与设置', mirror:'镜子 · 坐姿抽检', calendar:'挂历 · 今日记录'};
  canvas.addEventListener('pointerleave', () => { hint.hidden=true; });
  canvas.addEventListener('pointerdown', (e) => {
    hint.hidden = true;
    downX = e.clientX;
    downY = e.clientY;
  });

  canvas.addEventListener('pointerup', (e) => {
    // OrbitControls 的拖拽/滚轮不算点击；多指（双指缩放）也不算
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
    const name = pickAt(e.clientX, e.clientY);
    if (name) {
      onPick?.(name);
    } else {
      onBlank?.(); // 点空白 = 拉远回房间（界面原型导航模型）
    }
  });

  // 悬停暗示：命中可点物件时 pointer 光标（节流 80ms，raycast 有成本）
  canvas.addEventListener('pointermove', (e) => {
    const now = performance.now();
    if (now - lastHover < 80) return;
    lastHover = now;
    const name = pickAt(e.clientX,e.clientY);
    canvas.style.cursor = name ? 'pointer' : '';
    hint.hidden = !name || e.buttons !== 0 || e.pointerType==='touch';
    if (!hint.hidden) {
      if (hint.textContent !== labels[name]) hint.textContent=labels[name];
      hint.style.left=Math.min(e.clientX+16,innerWidth-hint.offsetWidth-10)+'px';
      hint.style.top=Math.max(8,e.clientY-42)+'px';
    }
  });

  return { pickAt };
}
