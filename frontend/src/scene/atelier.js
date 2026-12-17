import { furnishStudy, cityMotion } from './study-details.js';
import * as THREE from 'three';
import { clay, NAME, roundedBox } from './materials.js';

// 保持原有家具、拾取对象和昼夜控制器，只在装配时处理材质。
function canvasTexture(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function landscape(wall) {
  const print = canvasTexture(384, 480, ctx => {
    ctx.fillStyle = '#fff4da';
    ctx.fillRect(0,0,384,480);
    ctx.beginPath();
    ctx.roundRect(30,30,324,420,[162,162,0,0]);
    ctx.clip();
    ctx.fillStyle = '#efdfbc';
    ctx.fillRect(0,0,384,480);
    ctx.fillStyle = '#dc8152';
    ctx.beginPath();
    ctx.arc(235,171,53,0,Math.PI*2);
    ctx.fill();
    for (const [x,y,color] of [[30,461,'#acb09a'],[335,510,'#779487'],[90,607,'#385e5b']]) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x,y,255,0,Math.PI*2);
      ctx.fill();
    }
  });
  const frame = roundedBox(.42,.52,.036,.009,clay(0xab7249));
  frame.position.set(1.02,.29,.022);
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(.386,.486),clay(0xffffff,{map:print}));
  paper.position.z = .019;
  frame.add(paper);
  wall.add(frame);
}

function oak() {
  return canvasTexture(512, 1024, (ctx) => {
    ctx.fillStyle = '#dab18c';
    ctx.fillRect(0, 0, 512, 1024);
    for (let i = -4; i < 175; i++) {
      const x = i * 3 + 3 * Math.sin(i * 5);
      const bend = 11 * Math.sin(i * 0.18);
      ctx.strokeStyle = i % 3 ? 'rgba(117,60,32,.10)' : 'rgba(255,238,190,.26)';
      ctx.lineWidth = 0.8 + Math.cos(i * 7) ** 2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.bezierCurveTo(x + bend, 350, x - bend, 770, x, 1024);
      ctx.stroke();
    }
  });
}

function rug() {
  const map = canvasTexture(768, 1024, (ctx) => {
    ctx.beginPath();
    ctx.roundRect(2, 2, 764, 1020, 134);
    ctx.fillStyle = '#889583';
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = 'rgba(255,248,210,.09)';
    for (let i = 0; i < 1024; i += 3) {
      ctx.fillRect(i, 0, 1, 1024);
      ctx.fillRect(0, i, 768, 1);
    }
    ctx.strokeStyle = '#e0d2af';
    ctx.lineWidth = 3;
    for (const pad of [23, 34]) {
      ctx.beginPath();
      ctx.roundRect(pad, pad, 768 - 2 * pad, 1024 - 2 * pad, 134 - pad);
      ctx.stroke();
      ctx.setLineDash([7, 5]);
    }
    const shade = ctx.createRadialGradient(260, 535, 10, 260, 535, 206);
    shade.addColorStop(0, 'rgba(35,27,21,.42)');
    shade.addColorStop(1, 'rgba(35,27,21,0)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 768, 1024);
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.04, 2.72),
    clay(0xffffff, { map, alphaTest: 0.5, roughness: 1 }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(-1.85, 0.003, -1.4);
  mesh.receiveShadow = true;
  mesh.raycast = () => {};
  return mesh;
}

// 共享渐变贴图，局部坐标跟随 Studio 的物件摆位。
function addContactShadows(get) {
  const map = canvasTexture(128, 128, ctx => {
    const shade = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    shade.addColorStop(0, 'rgba(60,31,21,.58)');
    shade.addColorStop(0.52, 'rgba(60,31,21,.34)');
    shade.addColorStop(1, 'rgba(60,31,21,0)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 128, 128);
  });
  const material = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
  const plane = new THREE.PlaneGeometry();
  for (const [name, width, depth, base] of [
    [NAME.monitor, 0.49, 0.35, 0], [NAME.keyboard, 0.69, 0.24, -0.01],
    [NAME.mouse, 0.11, 0.16, -0.018], [NAME.clock, 0.27, 0.17, 0],
    [NAME.plant, 0.24, 0.24, 0], [NAME.mug, 0.19, 0.19, 0],
  ]) {
    const shadow = new THREE.Mesh(plane, material);
    shadow.scale.set(width, depth, 1);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = base + 0.0006;
    shadow.raycast = () => {};
    get(name).add(shadow);
  }
}

export function styleStudy(room) {
  const get = (name) => room.getObjectByName(name);
  addContactShadows(get);
  furnishStudy(get);
  landscape(get(NAME.wallLeft));
  for (const frame of get(NAME.window).children) {
    if (frame.name.startsWith(NAME.windowFrame)) frame.castShadow = true;
  }
  const top = get('desk-top-long');
  top.material = clay(0xffffff, { map: oak(), roughness: 0.69 });
  get('chair-seat').material.color.setHex(0xeadac6);
  // 支架与屏幕交叠少许，避免侧视时露出缝隙。
  const stem = get('monitor-stem');
  stem.scale.y = 1.15;
  stem.position.y += 0.012;
  const monitor = get('monitor-body');
  monitor.material = clay(0xeee1cc);
  const leafShape = new THREE.SphereGeometry(1, 24, 16);
  for (const side of [-1, 1]) {
    const leaf = new THREE.Mesh(leafShape, clay(side < 0 ? 0x698575 : 0x96a477));
    leaf.scale.set(0.016, 0.034, 0.003);
    leaf.rotation.z = -side * 0.72;
    leaf.position.set(side * 0.022, side * 0.006, -0.016);
    monitor.add(leaf);
  }

  const fill = new THREE.DirectionalLight(0xffebdc, 0.65);
  fill.position.set(2, 0.6, 3);
  fill.name = 'study-bounce';
  room.add(fill);
  room.add(rug());
  // 盆沿为封顶圆柱，土面需高于端盖才能看见种子周围的泥土。
  const soil = get('plant-soil');
  soil.position.y = 0.1105;
  soil.scale.setScalar(0.9);
  get(NAME.plantPot).material.color.setHex(0xcc896b);

  const coaster = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.058, 0.004, 40),
    clay(0xbc7654));
  coaster.position.y = 0.001;
  coaster.receiveShadow = true;
  get(NAME.mug).add(coaster);

  // 将暖光从正上方移向窗侧，保留日照程序对光强的控制。
  const key = get('light-spot');
  key.position.set(-0.85, 2.84, -2.55);
  key.target.position.set(-1.92, 0.72, -1.28);
  key.penumbra = 1;
  key.color.setHex(0xffcca0);
  get('light-lamp').color.setHex(0xfce6ce);

  // 远景只做一次柔化，不在每帧做全屏后处理。
  for (const [phase, texture] of Object.entries(get('window-city').userData.cityTextures)) {
    const canvas = texture.image;
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.filter = 'blur(2px)';
    ctx.drawImage(canvas, -4, -4, canvas.width + 8, canvas.height + 8);
    ctx.restore();
    if (phase === 'dusk') {
      const haze = ctx.createLinearGradient(0, 0, 0, canvas.height);
      haze.addColorStop(0, 'rgba(145,145,203,.27)');
      haze.addColorStop(0.38, 'rgba(255,192,155,.72)');
      haze.addColorStop(0.85, 'rgba(148,148,193,.36)');
      ctx.fillStyle = haze;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    texture.needsUpdate = true;
  }
  return cityMotion(get('window-city'));
}
