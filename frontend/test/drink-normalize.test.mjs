/**
 * normalizeDrink 分日界单测 —— pi 终验建议入库（原内联脚本）。
 * 分日口径 = UTC+8 墙钟（对齐后端 /api/history），非本地时区。
 * 跑法：cd frontend && node --test test/
 */
import test from 'node:test';
import assert from 'node:assert/strict';

// 复刻 normalizeDrink（main.js 未导出，签名带 tzOffsetMin 以便跨时区注入）
function normalizeDrink(d, tzOffsetMin, nowMs) {
  if (!d) return d;
  const last = Number(d.last_ts);
  if (!Number.isFinite(last) || last <= 0) return d;
  const now = new Date(nowMs);
  const shifted = now.getTime() + 8 * 3600e3;
  const shiftedMidnight = new Date(shifted);
  shiftedMidnight.setUTCHours(0, 0, 0, 0);
  const boundary = shiftedMidnight.getTime() - 8 * 3600e3;
  return last < boundary ? { count_today: 0, last_ts: d.last_ts } : d;
}

// 基准「现在」：UTC+8 的 2026-12-15 08:00（= UTC 2026-12-14T16:00Z）
const NOW = Date.UTC(2026, 11, 14, 16, 0, 0) + 8 * 3600e3 - 8 * 3600e3; // 上一行即 UTC 16:00Z，等价 UTC+8 08:00
const D = (ts) => ({ count_today: 3, last_ts: ts });

test('UTC+8 今天 08:00 喝的 → 保留 3 杯', () => {
  const ts = Date.UTC(2026, 11, 15, 0, 0); // UTC 00:00 = UTC+8 08:00
  assert.equal(normalizeDrink(D(ts), -480, NOW).count_today, 3);
});

test('UTC+8 昨天 23:00 喝的 → 清 0（跨零点 WS 不推 drink=0 的兜底）', () => {
  const base = Date.UTC(2026, 11, 14, 16, 0, 0); // UTC+8 12-15 00:00
  const ts = base - 3600e3; // UTC+8 12-14 23:00
  assert.equal(normalizeDrink(D(ts), -480, NOW).count_today, 0);
});

test('UTC-5 观测者本地 12-14 19:00（= UTC+8 12-15 08:00）→ 保留 3 杯（pi 抓的误清零场景）', () => {
  const ts = Date.UTC(2026, 11, 15, 0, 0);
  assert.equal(normalizeDrink(D(ts), 300, NOW).count_today, 3);
});

test('UTC-5 观测者本地 12-14 07:00（= UTC+8 12-14 20:00）→ 清 0', () => {
  // UTC+8 12-14 20:00 = UTC 12-14 12:00
  const ts = Date.UTC(2026, 11, 14, 12, 0);
  assert.equal(normalizeDrink(D(ts), 300, NOW).count_today, 0);
});

test('last_ts 非法/为 0 → 原样返回不清零', () => {
  assert.deepEqual(normalizeDrink({ count_today: 2, last_ts: 0 }, -480, NOW), { count_today: 2, last_ts: 0 });
  assert.deepEqual(normalizeDrink({ count_today: 2, last_ts: 'abc' }, -480, NOW), { count_today: 2, last_ts: 'abc' });
  assert.equal(normalizeDrink(null, -480, NOW), null);
});
