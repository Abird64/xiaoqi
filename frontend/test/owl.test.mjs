import { Vector3 } from 'three';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOwl } from '../src/scene/owl.js';
import { PARTNER_STATES } from '../src/scene/partner.js';

test('森林猫头鹰覆盖协议状态，喝水道具和离座位移可复原', () => {
  const owl = createOwl();
  const body = owl.group.getObjectByName('owl-body');
  const cup = owl.group.getObjectByName('owl-cup');
  for (const state of [...PARTNER_STATES, 'upright']) {
    assert.ok(owl.setState(state));
    for (let i=0; i<120; i++) owl.update(1/60);
    owl.group.updateMatrixWorld();
    owl.group.traverse(node => assert.ok(node.matrixWorld.elements.every(Number.isFinite)));
    assert.equal(cup.visible, state === 'drinking');
    assert.equal(body.position.x > .8, state === 'away');
  }
  assert.equal(owl.setState('invalid'), false);
  assert.equal(owl.getState(), 'upright');
  assert.ok(Math.abs(body.position.y - .2) < .001);
});

test('减少动态效果时仍能响应状态，待机时不眨眼、不伸展', () => {
  const owl = createOwl({ reducedMotion: true });
  const head = owl.group.getObjectByName('owl-head');
  const rest = head.quaternion.clone();
  owl.remind('water');
  for (let i=0; i<120; i++) {
    owl.update(.1);
    assert.ok(rest.equals(head.quaternion));
    assert.ok(head.getObjectByName('eye1').visible);
  }
  owl.setState('desk_hunch');
  owl.update(.1);
  assert.ok(head.rotation.x > .1);
});

test('猫头鹰的眼睛保留虹膜渐变，远景只剔除短绒', () => {
  const owl = createOwl();
  const iris = owl.group.getObjectByName('eye1').children[0].geometry.attributes.color;
  assert.ok(iris.getX(0) < .2);
  assert.ok(iris.array.some(value => value > .35));
  const count = distance => {
    owl.setDetail(distance);
    let triangles = 0;
    owl.group.traverse(node => {
      if (!node.isMesh) return;
      const geometry = node.geometry;
      const drawn = Math.min(geometry.index.count,geometry.drawRange.count);
      assert.equal(drawn % 3, 0);
      assert.ok(drawn >= (node.userData.baseCount ?? geometry.index.count));
      triangles += drawn / 3;
    });
    return triangles;
  };
  const near = count(1);
  const mid = count(2.5);
  const far = count(4);
  assert.ok(near > mid && mid > far);
  assert.equal(count(1),near);
});

test('圆顶从眼线向上收拢，前脸和后脑共用头壳截面', async () => {
  const { skull, faceDepth } = await import('../src/scene/owl-shapes.js');
  const head = skull();
  head.computeBoundingBox();
  const {min,max} = head.boundingBox;
  assert.ok((max.y-min.y)/(max.x-min.x) > .79);
  assert.ok(max.y > .24);
  const p = head.attributes.position;
  for (let i=0;i<p.count;i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const error = Math.min(...[-1,1].map(side=>Math.abs(faceDepth(x,y,side)-z)));
    assert.ok(error < .0002);
  }
  head.dispose();
});

test('默认布局中双翼交替落在键帽上，首帧时间回退不会反向翻转', () => {
  const owl = createOwl();
  owl.group.position.set(-2.024,.25,-1.45);
  owl.group.rotation.y = 1.571;
  const wings = [-1,1].map(side=>owl.group.getObjectByName('wing'+side)
    .getObjectByName('flight-feathers'));
  const point = new Vector3();
  for (const state of ['upright','desk_hunch']) {
    const start = owl.getPose();
    owl.setState(state);
    owl.update(-.8);
    assert.deepEqual(owl.getPose(),start);
    owl.update(2);
    const lowest = [Infinity,Infinity];
    for (let frame=0; frame<18; frame++) {
      owl.update(1/30);
      owl.group.updateMatrixWorld();
      wings.forEach((mesh,side)=>{
        const p = mesh.geometry.attributes.position;
        for (let i=0; i<p.count; i++) {
          point.fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld);
          if (point.x < -1.85) continue;
          if (point.y < .609) assert.fail('羽片穿过桌面');
          if (point.x >= -1.72 && point.x <= -1.58 && Math.abs(point.z+1.45) <= .21) {
            lowest[side] = Math.min(lowest[side],point.y);
          }
        }
      });
    }
    // 键帽顶高 .637，允许短绒与键帽相交几毫米。
    for (const y of lowest) assert.ok(Math.abs(y-.637)<.006, state+' '+y);
  }
});

test('不同闭合程度下眼睑上沿和两个眼角均收进头壳', async () => {
  const {faceDepth} = await import('../src/scene/owl-shapes.js');
  const owl = createOwl();
  owl.setState('slouch');
  for (let frame=0;frame<12;frame++) {
    owl.update(.05);
    for (const side of [-1,1]) {
      const eye = owl.group.getObjectByName('eye'+side);
      const lid = eye.getObjectByName('upper-lid');
      assert.ok(lid.visible);
      const p = lid.geometry.attributes.position;
      const cols = lid.geometry.parameters.widthSegments;
      for (let i=0;i<p.count;i++) {
        const column = i%(cols+1);
        if (i>cols && column!==0 && column!==cols) continue;
        const z = faceDepth(eye.position.x+p.getX(i),eye.position.y+p.getY(i));
        assert.ok(p.getZ(i)<z);
      }
    }
  }
});

test('半闭眼时上眼缘收回，恢复睁眼后重新贴合眼窝', () => {
  const owl = createOwl({reducedMotion:true});
  for (const state of ['upright','slouch','upright']) {
    owl.setState(state);
    owl.update(3);
    for (const side of [-1,1]) {
      const eye = owl.group.getObjectByName('eye'+side);
      const lash = eye.getObjectByName('open-lash');
      assert.equal(lash.visible,state === 'upright');
      assert.equal(eye.getObjectByName('upper-lid').visible,state === 'slouch');
      if (lash.visible) assert.ok(Math.abs(lash.position.z)<1e-6);
    }
  }
});

test('喝水提醒先看杯再伸翼，随后回到实时姿态，不触发举杯计数', () => {
  const owl = createOwl();
  const head = owl.group.getObjectByName('owl-head');
  const wing = owl.group.getObjectByName('wing-1');
  owl.remind('water');
  owl.update(.15);
  assert.ok(head.rotation.y < -.4 && wing.rotation.y > 0);
  owl.update(.75);
  assert.ok(head.rotation.y < -1 && wing.rotation.y < -1);
  assert.equal(owl.getState(),'upright');
  assert.equal(owl.group.getObjectByName('owl-cup').visible,false);
  owl.setState('desk_hunch');
  owl.update(2);
  assert.ok(wing.rotation.y > 0);
  assert.equal(owl.getState(),'desk_hunch');
  owl.remind('water');
  owl.setState('drinking');
  owl.update(1);
  assert.ok(wing.rotation.y > 0);
  assert.ok(owl.group.getObjectByName('owl-cup').visible);
});

test('同到的喝水和起身提醒按顺序执行，离座取消后续动作', () => {
  const owl = createOwl();
  const wing = owl.group.getObjectByName('wing1');
  owl.remind('water');
  owl.remind('standup');
  owl.update(1);
  assert.equal(wing.rotation.z,0);
  owl.update(2.8);
  assert.ok(wing.rotation.z > 2);
  owl.setState('away');
  owl.update(1);
  assert.ok(Math.abs(wing.rotation.z)<.01);
  owl.remind('standup');
  owl.update(1.3);
  assert.ok(Math.abs(wing.rotation.z)<.01);
});

test('小栖从伏案转到喝水时液面保持水平，手中杯与桌杯独立', () => {
  const owl = createOwl();
  owl.setState('desk_hunch');
  owl.update(3);
  owl.setState('drinking');
  const cup = owl.group.getObjectByName('owl-cup');
  const surface = cup.getObjectByName('held-mug-surface');
  const water = cup.getObjectByName('held-mug-water');
  assert.equal(cup.getObjectByName('mug-water'),undefined);
  const point = new Vector3();
  for (let frame=0;frame<30;frame++) {
    owl.update(1/30);
    owl.group.updateMatrixWorld();
    const height = surface.getWorldPosition(new Vector3()).y;
    for (const mesh of [surface,water]) {
      const p = mesh.geometry.attributes.position;
      for (let i=0;i<p.count;i++) {
        if (mesh === water && p.getY(i)<0) continue;
        point.fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld);
        assert.ok(Math.abs(point.y-height) < (mesh === water ? .0004 : 1e-6));
      }
    }
  }
});

test('庆祝表情短暂出现，计时结束或开始喝水时恢复',()=>{
  const owl = createOwl();
  const jaw = owl.group.getObjectByName('lower-beak');
  const spark = owl.group.getObjectByName('eye-sparkle');
  assert.ok(!jaw.visible && !spark.visible);
  owl.celebrate();
  owl.update(.6);
  assert.ok(jaw.visible && spark.visible);
  assert.equal(owl.getState(),'upright');
  owl.update(1.3);
  assert.ok(!jaw.visible && !spark.visible);
  owl.celebrate();
  owl.update(.5);
  owl.setState('drinking');
  owl.update(.1);
  assert.ok(!jaw.visible && !spark.visible);
});

test('离座落地后支撑脚不滑动，中途返回恢复座位',()=>{
  const owl = createOwl();
  owl.group.position.y = .25;
  const body = owl.group.getObjectByName('owl-body');
  const feet = [-1,1].map(s=>body.getObjectByName('foot'+s));
  const start = body.position.clone();
  owl.setState('away');
  owl.update(.775);
  for (let step=0;step<4;step++) {
    const foot = feet[1-step%2];
    const anchor = foot.getWorldPosition(new Vector3());
    for (let frame=0;frame<10;frame++) {
      owl.update(.775/40);
      const p = foot.getWorldPosition(new Vector3());
      assert.ok(p.distanceTo(anchor)<.001);
      const mesh = foot.children[0];
      mesh.updateWorldMatrix(true,false);
      const positions = mesh.geometry.attributes.position;
      const vertex = new Vector3();
      let floor = Infinity;
      for (let i=0;i<positions.count;i++) {
        vertex.fromBufferAttribute(positions,i).applyMatrix4(mesh.matrixWorld);
        floor = Math.min(floor,vertex.y);
      }
      assert.ok(floor >= 0 && floor < .005);
    }
  }
  owl.setState('upright');
  owl.update(.45);
  const halfway = body.position.clone();
  owl.setState('away');
  owl.update(.01);
  assert.ok(body.position.distanceTo(halfway)<.015);
  owl.setState('upright');
  owl.update(2);
  assert.ok(start.distanceTo(body.position)<.001);
});

test('摸头带来短暂点头，不改变姿态，喝水时不叠加', () => {
  const owl = createOwl();
  const head = owl.group.getObjectByName('owl-head');
  owl.update(0, true);
  const baseline = head.rotation.x;
  owl.attention.tap();
  for (let i=0; i<12; i++) owl.update(1/60,true);
  assert.ok(head.rotation.x > baseline + .06);
  assert.equal(owl.getState(), 'upright');
  owl.setState('drinking');
  owl.update(1/60,true);
  assert.equal(owl.getState(), 'drinking');
  assert.equal(owl.attention.tick(0,false).roll, 0);
});
