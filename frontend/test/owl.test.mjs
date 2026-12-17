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
