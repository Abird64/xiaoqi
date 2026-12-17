import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fitFace } from '../src/scene/partner-face.js';

test('工作角头像保留蒙皮躯干并跟随头骨，表情切换可逆', async () => {
  const bytes = await readFile(new URL('../public/assets/monster.glb', import.meta.url));
  const { scene } = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
  const head = scene.getObjectByName('Head');
  const body = scene.getObjectByProperty('isSkinnedMesh', true);
  assert.equal(body.material.name, 'MAT_Body');
  const update = fitFace(scene, head);
  assert.ok(body.geometry.drawRange.count > 0);
  assert.ok(body.geometry.drawRange.count < body.geometry.index.count);
  const face = head.children.find(child => child.isGroup);
  const eye = face.children.find(child => child.isGroup);
  update(1, 1, 0);
  assert.equal(eye.visible, false);
  update(0, 0, 1);
  assert.ok(eye.scale.y < 1);
  update(0, 0, 0);
  assert.equal(eye.visible, true);
  assert.equal(eye.scale.y, 1);
});
