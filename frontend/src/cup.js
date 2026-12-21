/**
 * 杯子容量解析 + 今日饮水量文案。
 * 纯函数、无 DOM 依赖，前端页面与 node:test 共用。
 */

/** 合法容量下限（毫升，闭区间） */
const MIN_CUP_ML = 50;

/** 合法容量上限（毫升，闭区间） */
const MAX_CUP_ML = 1500;

/**
 * 合法容量写法：纯十进制整数字面量。
 * 小数（"250.5"）、指数（"1e2"、"2.5e2"）、单位后缀（"250ml"）一律拒绝。
 */
const INTEGER_LITERAL = /^\d+$/;

/**
 * 解析杯子容量（毫升）。
 *
 * @param {string|number} value 容量，如 250、"250"、" 250 "
 * @returns {number|null} 50~1500 的整数容量返回毫升数，其余返回 null
 */
export function parseCup(value) {
  let ml;
  if (typeof value === 'number') {
    ml = value;
  } else if (typeof value === 'string') {
    const text = value.trim();
    if (!INTEGER_LITERAL.test(text)) return null;
    ml = Number(text);
  } else {
    return null;
  }
  if (!Number.isInteger(ml)) return null;
  if (ml < MIN_CUP_ML || ml > MAX_CUP_ML) return null;
  return ml;
}

/**
 * 把统计字段转成数字，无法解析时返回 null。
 *
 * @param {unknown} value
 * @returns {number|null}
 */
function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * 今日饮水量的中文文案。
 *
 * 杯量已知齐全时给出总量估算；已知杯数少于总杯数时只描述已知量，
 * 并点明还有容量未知的杯，不把已知量说成当天总量。
 *
 * @param {{count_today?: number|string, known_cups?: number|string, total_ml?: number|string}} drink
 * @returns {string} 无数据返回空串
 */
export function volumeText(drink) {
  if (!drink || typeof drink !== 'object') return '';

  const count = toNumber(drink.count_today);
  const known = toNumber(drink.known_cups);
  const totalMl = toNumber(drink.total_ml);
  if (count === null || known === null || totalMl === null) return '';

  const cups = Math.round(count);
  const knownCups = Math.min(Math.round(known), cups);
  const ml = Math.round(totalMl);
  if (cups <= 0 || knownCups <= 0 || ml <= 0) return '';

  if (knownCups >= cups) {
    return `今日 ${cups} 杯饮水，合计约 ${ml} 毫升`;
  }
  return `今日 ${cups} 杯，部分容量未知：已知 ${knownCups} 杯约 ${ml} 毫升，另有 ${cups - knownCups} 杯未记录`;
}
