import test from 'node:test';
import assert from 'node:assert/strict';

import { parseCup, volumeText } from '../src/cup.js';

test('parseCup：接受 50~1500 的整数容量', () => {
  assert.equal(parseCup(50), 50);
  assert.equal(parseCup(1500), 1500);
  assert.equal(parseCup(250), 250);
  assert.equal(parseCup('250'), 250);
  assert.equal(parseCup(' 250 '), 250);
});

test('parseCup：拒绝区间外与非整数', () => {
  assert.equal(parseCup(49), null);
  assert.equal(parseCup(1501), null);
  assert.equal(parseCup(0), null);
  assert.equal(parseCup(-250), null);
  assert.equal(parseCup(250.5), null);
  assert.equal(parseCup('250.5'), null);
  assert.equal(parseCup(Number.NaN), null);
  assert.equal(parseCup(Number.POSITIVE_INFINITY), null);
});

test('parseCup：拒绝指数写法、单位后缀与非数字', () => {
  assert.equal(parseCup('1e2'), null);
  assert.equal(parseCup('1E2'), null);
  assert.equal(parseCup('2.5e2'), null);
  assert.equal(parseCup('100.0'), null);
  assert.equal(parseCup('250ml'), null);
  assert.equal(parseCup('abc'), null);
  assert.equal(parseCup(''), null);
  assert.equal(parseCup('   '), null);
});

test('parseCup：拒绝非字符串非数字的输入', () => {
  assert.equal(parseCup(null), null);
  assert.equal(parseCup(undefined), null);
  assert.equal(parseCup(true), null);
  assert.equal(parseCup([]), null);
  assert.equal(parseCup({}), null);
});

test('volumeText：杯量已知齐全时给出总量估算', () => {
  const text = volumeText({ count_today: 3, known_cups: 3, total_ml: 600 });
  assert.ok(text.includes('600'));
  assert.ok(text.includes('毫升'));
  assert.ok(text.includes('3'));
  assert.ok(!text.includes('未知'));
});

test('volumeText：已知杯数少于总杯数时不暗示总量', () => {
  const text = volumeText({ count_today: 5, known_cups: 3, total_ml: 450 });
  assert.ok(text.includes('450'));
  assert.ok(text.includes('已知'));
  assert.ok(text.includes('未知'));
  assert.ok(!text.includes('合计'));
  assert.ok(!text.includes('总量'));
  assert.ok(!text.includes('总计'));
});

test('volumeText：部分已知与全部已知给出不同文案', () => {
  const partial = volumeText({ count_today: 5, known_cups: 3, total_ml: 450 });
  const full = volumeText({ count_today: 5, known_cups: 5, total_ml: 750 });
  assert.notEqual(partial, full);
  assert.ok(full.includes('750'));
});

test('volumeText：缺字段或无有效数据时返回空串', () => {
  assert.equal(volumeText(null), '');
  assert.equal(volumeText(undefined), '');
  assert.equal(volumeText({}), '');
  assert.equal(volumeText({ count_today: 3 }), '');
  assert.equal(volumeText({ count_today: 3, known_cups: 3 }), '');
  assert.equal(volumeText({ known_cups: 3, total_ml: 600 }), '');
  assert.equal(volumeText({ count_today: 0, known_cups: 0, total_ml: 0 }), '');
  assert.equal(volumeText({ count_today: 3, known_cups: 0, total_ml: 0 }), '');
});
