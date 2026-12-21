/**
 * normalizeDrink 分日界单测 —— import 真函数（pi 终验建议，不再复刻副本）。
 * 分日口径 = UTC+8 墙钟（对齐后端 /api/history），与宿主时区无关。
 * 跑法：cd frontend && node --test test/
 */
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeDrink, remainingWater } from '../src/drink-day.js';

// pi 终验复核口径：任一时区算同一边界 —— UTC+8 的 2026-12-15 00:00
// （= UTC 2026-12-14T16:00Z；pi 指正：这才是 UTC+8 零点，不是 08:00）
const BOUNDARY = Date.UTC(2026, 11, 14, 16, 0, 0);

// 固定在样例当天中午，避免测试结果随运行日期改变。
beforeEach((t) => {
  t.mock.method(Date, 'now', () => BOUNDARY + 12 * 3600e3);
});
const D = (ts) => ({ count_today: 3, last_ts: ts });

test('UTC+8 今天 00:00 整喝的 → 保留 3 杯（边界含当日）', () => {
  assert.equal(normalizeDrink(D(BOUNDARY)).count_today, 3);
});

test('UTC+8 昨天 23:00 喝的 → 清 0（跨零点 WS 不推 drink=0 的兜底）', () => {
  assert.equal(normalizeDrink(D(BOUNDARY - 3600e3)).count_today, 0);
});

test('UTC+8 今天 08:00 喝的 → 保留 3 杯', () => {
  assert.equal(normalizeDrink(D(BOUNDARY + 8 * 3600e3)).count_today, 3);
});

test('last_ts 非法/为 0 → 原样返回不清零', () => {
  assert.deepEqual(normalizeDrink({ count_today: 2, last_ts: 0 }), { count_today: 2, last_ts: 0 });
  assert.deepEqual(normalizeDrink({ count_today: 2, last_ts: 'abc' }), { count_today: 2, last_ts: 'abc' });
  assert.equal(normalizeDrink(null), null);
});

test('水杯按当日计数递减，重复上报不重复扣水，四杯后保持见底', () => {
  assert.deepEqual([0,1,1,2,3,4,5].map(count_today=>remainingWater({count_today})),
    [1,.75,.75,.5,.25,0,0]);
  for (const d of [null,{}, {count_today:null},{count_today:-1}]) {
    assert.equal(remainingWater(d),null);
  }
  assert.equal(remainingWater(normalizeDrink({count_today:5,last_ts:Date.now()-86400000})),1);
});
