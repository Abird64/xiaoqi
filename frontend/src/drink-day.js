/**
 * 喝水分日归一 —— UTC+8 墙钟口径（对齐后端 /api/history）。
 * pi 终验（0f845c6 复核）建议从 main.js 抽出：测试 import 真函数，
 * 不再复刻副本。跑法：cd frontend && node --test test/
 */

/**
 * 跨零点兜底：WS 不推 drink=0，last_ts 停在昨天时按 0 杯展示。
 * 分日界 = UTC+8 墙钟的今天 0 点对应的真实时刻。
 * 通用平移式（pi 抓的 offset+480 配对式只在 UTC+8 宿主成立）：
 * t + 8h 得 UTC+8 墙钟面 → setUTCHours(0) 清钟面零点 → − 8h 平移回真实时刻。
 * @param {null|{count_today:number,last_ts:number|string}} d
 * @returns 同形对象（昨天及更早 → count_today:0，last_ts 原样保留）
 */
export function normalizeDrink(d) {
  if (!d) return d;
  const last = Number(d.last_ts);
  if (!Number.isFinite(last) || last <= 0) return d;
  const shifted = Date.now() + 8 * 3600e3;
  const shiftedMidnight = new Date(shifted);
  shiftedMidnight.setUTCHours(0, 0, 0, 0);
  const boundary = shiftedMidnight.getTime() - 8 * 3600e3;
  return last < boundary ? { count_today: 0, last_ts: d.last_ts } : d;
}

// 未同步时不推断余量。重复上报同一计数不会二次扣水。
export function remainingWater(drink) {
  const n = drink?.count_today;
  return Number.isInteger(n) && n >= 0 ? Math.max(0, 1 - n / 4) : null;
}
