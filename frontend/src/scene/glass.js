import * as THREE from 'three';

// 桌杯和伙伴手中的玻璃杯共用尺寸与材质，各自拥有独立的透明度和水位。
export function addGlassParts(group, handleVisible=true) {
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
  if (!handleVisible) return;
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.007, 8, 20, Math.PI), glassMat);
  handle.name = 'mug-handle';
  handle.position.set(0.036, 0.053, 0);
  handle.rotation.z = -Math.PI / 2;
  handle.renderOrder = 3;
  handle.castShadow = true;
  group.add(handle);

}

export function heldGlass(tilt) {
  const glass = new THREE.Group();
  addGlassParts(glass,false);
  const water = glass.getObjectByName('mug-water');
  const surface = glass.getObjectByName('mug-surface');
  water.visible = surface.visible = true;
  // 绕 x 轴倾杯时，只移动水柱上沿。底部仍贴着杯底，液面在空间中保持水平。
  const slope = Math.tan(tilt);
  const p = water.geometry.attributes.position;
  for (let i=0;i<p.count;i++) {
    if (p.getY(i)>0) p.setY(i,p.getY(i)+slope*p.getZ(i));
  }
  water.geometry.computeVertexNormals();
  surface.geometry.rotateX(-Math.PI/2);
  surface.rotation.x = 0;
  surface.geometry.applyMatrix4(new THREE.Matrix4().makeShear(0,0,0,0,0,slope));
  for (const child of glass.children) child.name = 'held-'+child.name;
  glass.scale.setScalar(1.55);
  glass.position.y = -.0775;
  return glass;
}
