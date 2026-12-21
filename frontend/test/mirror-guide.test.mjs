import test from 'node:test';
import assert from 'node:assert/strict';

import { mirrorTip } from '../src/mirror-guide.js';

/** 空结果类输入：没有拿到可用姿态，应提示头肩入镜 + 光线 */
const EMPTY_CASES = [
  null,
  undefined,
  { ok: false },
  { ok: false, reason: 'missing_face_kpts' },
  { ok: false, reason: 'edge_clipped' },
  { ok: false, reason: 'too_few_kpts:12' },
  { ok: false, reason: 'too_few_kpts' },
  { ok: false, reason: 'no_person' },
  { ok: false, reason: 'no_person_away' },
  { ok: false, state: 'unknown' },
  { ok: false, reason: 'brand_new_reason' },
];

const ERROR_CASES = [
  { error: 'camera_open_failed' },
  { ok: false, error: 'timeout' },
];

const ALL_CASES = [
  ...EMPTY_CASES,
  ...ERROR_CASES,
  { ok: true, state: 'normal' },
  { ok: true, state: 'abnormal' },
  { ok: true, state: 'away' },
  { ok: true, state: 'unknown' },
  { ok: true },
];

/** 不得出现的诊断式 / 光照测量式措辞 */
const BANNED_WORDS = ['光线不足', '光线过暗', '过暗', '逆光', '侧光', '测得', '光照条件', '因为', '导致'];

test('返回非空单行中文建议', () => {
  for (const input of ALL_CASES) {
    const tip = mirrorTip(input);
    assert.equal(typeof tip, 'string');
    assert.ok(tip.length > 0, `空建议: ${JSON.stringify(input)}`);
    assert.ok(!tip.includes('\n'), `建议应单行: ${tip}`);
    assert.ok(tip.length <= 48, `建议应简短: ${tip}`);
  }
});

test('空结果提示头肩入镜和光线', () => {
  for (const input of EMPTY_CASES) {
    const tip = mirrorTip(input);
    assert.match(tip, /头肩/, `应提示头肩入镜: ${JSON.stringify(input)} -> ${tip}`);
    assert.match(tip, /光线/, `应提示光线: ${JSON.stringify(input)} -> ${tip}`);
  }
});

test('错误提示排查占用或重试', () => {
  for (const input of ERROR_CASES) {
    const tip = mirrorTip(input);
    assert.match(tip, /占用|重试/, `应提示占用或重试: ${JSON.stringify(input)} -> ${tip}`);
  }
});

test('error 优先于 ok 与 state', () => {
  const tip = mirrorTip({ ok: true, state: 'normal', error: 'camera_open_failed' });
  assert.match(tip, /占用|重试/);
});

test('state 各自给出对应建议', () => {
  assert.match(mirrorTip({ ok: true, state: 'normal' }), /正常/);
  assert.match(mirrorTip({ ok: true, state: 'abnormal' }), /异常/);
  assert.match(mirrorTip({ ok: true, state: 'away' }), /座位|入镜/);
  assert.match(mirrorTip({ ok: true, state: 'unknown' }), /头肩/);
});

test('too_few_kpts 带上关键点数量', () => {
  assert.match(mirrorTip({ ok: false, reason: 'too_few_kpts:12' }), /12/);
  assert.match(mirrorTip({ ok: false, reason: 'too_few_kpts' }), /关键点/);
  assert.match(mirrorTip({ ok: false, reason: 'too_few_kpts:' }), /关键点/);
  assert.match(mirrorTip({ ok: false, reason: 'too_few_kpts:abc' }), /关键点/);
});

test('no_person 与 no_person_away 给出不同建议', () => {
  const tip = mirrorTip({ ok: false, reason: 'no_person' });
  const awayTip = mirrorTip({ ok: false, reason: 'no_person_away' });
  assert.notEqual(tip, awayTip);
  assert.match(awayTip, /座位/);
});

test('不诊断原因、不声称测得光线', () => {
  for (const input of ALL_CASES) {
    const tip = mirrorTip(input);
    for (const word of BANNED_WORDS) {
      assert.ok(!tip.includes(word), `不应出现「${word}」: ${tip}`);
    }
  }
});

test('纯函数：重复调用结果一致且不修改入参', () => {
  const input = { ok: false, reason: 'too_few_kpts:7' };
  const snapshot = JSON.stringify(input);
  assert.equal(mirrorTip(input), mirrorTip(input));
  assert.equal(JSON.stringify(input), snapshot);
});

test('非法入参不抛异常', () => {
  for (const input of ['', 0, false, [], 'normal', 42]) {
    assert.doesNotThrow(() => mirrorTip(input));
    assert.equal(typeof mirrorTip(input), 'string');
  }
});

test('成功执行但人物出画时仍给出具体调整建议', () => {
  assert.match(mirrorTip({ok:true,state:'unknown',reason:'edge_clipped'}), /边缘/);
  assert.match(mirrorTip({ok:true,state:'unknown',reason:'missing_face_kpts'}), /面部/);
});
