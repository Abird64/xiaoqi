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
