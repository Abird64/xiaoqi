/**
 * 手机应用时长的展示语义 —— 纯函数，不碰 DOM / three.js，可直接 node --test。
 *
 * 数据来自手机端（Android 的 UsageStatsManager）经 `/api/ingest/health` 上报的
 * phone 快照：`screen_minutes`（当日累计分钟）、`screen_hourly`（24 个小时桶）、
 * `top_apps`（当日排行）和 `hour_apps`（逐小时应用明细）。缺字段 / 类型不对时
 * 一律当作「无数据」，绝不补 0（A-04）。
 */
import { STALE_MS, toMs } from './steps.js';

export const HOURS = 24;
export const MAX_TOTAL_MINUTES = 24 * 60;
const TOP_APPS_LIMIT = 8;
const HOUR_APPS_LIMIT = 8;
const PHASE_APPS_LIMIT = 8;

/**
 * 24 小时的时间段。背景渐变、柱顶图标与时段标签都按这张表对齐，
 * 每个小时只属于一个时段，0–23 连续覆盖、不重不漏。
 */
export const PHASES = [
  { key: 'midnight', label: '半夜', from: 0, to: 2 },
  { key: 'predawn', label: '凌晨', from: 3, to: 5 },
  { key: 'early', label: '清晨', from: 6, to: 7 },
  { key: 'morning', label: '上午', from: 8, to: 10 },
  { key: 'noon', label: '中午', from: 11, to: 13 },
  { key: 'afternoon', label: '下午', from: 14, to: 16 },
  { key: 'dusk', label: '傍晚', from: 17, to: 18 },
  { key: 'evening', label: '夜晚', from: 19, to: 21 },
  { key: 'latenight', label: '深夜', from: 22, to: 23 },
];

const PHASE_BY_HOUR = new Array(HOURS).fill(null);
for (const phase of PHASES) {
  for (let hour = phase.from; hour <= phase.to; hour++) {
    PHASE_BY_HOUR[hour] = phase;
  }
}

const PHASE_LABEL = Object.fromEntries(PHASES.map((phase) => [phase.key, phase.label]));

/** 分钟数 → 人话。0 是有效的 0 分钟；非法/缺失返回空串。 */
export function formatDuration(minutes) {
  if (!Number.isInteger(minutes) || minutes < 0) return '';
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`;
}

/** 东八区墙钟 HH:MM；用于「数据截至」而不是倒计时。 */
export function formatClock(ts) {
  const ms = toMs(ts);
  if (ms === null) return '';
  const shifted = new Date(ms + 8 * 3600000);
  return `${String(shifted.getUTCHours()).padStart(2, '0')}:${String(shifted.getUTCMinutes()).padStart(2, '0')}`;
}

/**
 * 小时 → 九个时段之一：半夜 / 凌晨 / 清晨 / 上午 / 中午 / 下午 / 傍晚 / 夜晚 / 深夜。
 * 与柱状图背景的分段渐变、时段标签和柱顶图标对齐。
 */
export function hourPhase(hour) {
  if (!Number.isInteger(hour) || hour < 0 || hour >= HOURS) return null;
  return PHASE_BY_HOUR[hour]?.key ?? null;
}

/** 每个时辰的图标名；九张图标表在 screen-panel.js 中按这个名字取 SVG。 */
export function hourIcon(hour) {
  return hourPhase(hour);
}

/** 时段键 → 中文标签（半夜、凌晨、清晨…）。 */
export function phaseLabel(phase) {
  return PHASE_LABEL[phase] ?? '';
}

/** 柱高百分比：满格 60 分钟；无效/未上报返回 null（与真实的 0 分钟区分）。 */
export function barPercent(minutes) {
  if (!Number.isInteger(minutes) || minutes < 0) return null;
  return Math.min(100, (minutes / 60) * 100);
}

function normalizeHourly(value) {
  if (!Array.isArray(value) || value.length !== HOURS) return null;
  if (!value.every((v) => Number.isInteger(v) && v >= 0 && v <= 60)) return null;
  return value.slice();
}

function normalizeTotal(value) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_TOTAL_MINUTES) return null;
  return value;
}

function pkgTail(pkg) {
  const parts = pkg.split('.');
  return parts[parts.length - 1] || pkg;
}

/** 应用列表校验；label 缺失时退回包名尾段，与手机端 labelOf 的兜底一致。 */
function normalizeApps(value, limit, maxMinutes) {
  if (!Array.isArray(value) || value.length > limit) return null;
  const out = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const pkg = typeof item.pkg === 'string' ? item.pkg.trim() : '';
    if (!pkg) return null;
    if (!Number.isInteger(item.minutes) || item.minutes < 0 || item.minutes > maxMinutes) {
      return null;
    }
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    out.push({ pkg, label: label || pkgTail(pkg), minutes: item.minutes });
  }
  return out;
}

function normalizeHourApps(value) {
  if (!Array.isArray(value) || value.length !== HOURS) return null;
  const out = [];
  for (const list of value) {
    const apps = normalizeApps(list, HOUR_APPS_LIMIT, 60);
    if (apps === null) return null;
    out.push(apps);
  }
  return out;
}

function sumMinutes(list) {
  return Array.isArray(list) ? list.reduce((sum, value) => sum + value, 0) : null;
}

function percentOf(minutes, total) {
  return total > 0 ? Math.round((minutes / total) * 100) : 0;
}

/**
 * phone 快照 → 应用时长展示。
 * @param {{screen_minutes?: any, screen_hourly?: any, top_apps?: any, hour_apps?: any,
 *          screen_updated_ts?: any, updated_ts?: any, stale?: any, steps?: any}|null} phone
 * @param {{now?: number, staleMs?: number}} [opts]
 */
export function describeUsage(phone, { now = Date.now(), staleMs = STALE_MS } = {}) {
  const present = Boolean(phone && typeof phone === 'object');
  const totalMinutes = present ? normalizeTotal(phone.screen_minutes) : null;
  const hourly = present ? normalizeHourly(phone.screen_hourly) : null;
  const topApps = present ? normalizeApps(phone.top_apps, TOP_APPS_LIMIT, MAX_TOTAL_MINUTES) : null;
  const hourApps = present ? normalizeHourApps(phone.hour_apps) : null;
  const screenTs = present
    ? (toMs(phone.screen_updated_ts) ?? toMs(phone.updated_ts))
    : null;
  const day = (ms) => Math.floor((ms + 8 * 3600000) / 86400000);
  const outdated = screenTs !== null && day(screenTs) < day(now);
  const hasApps = Array.isArray(topApps) && topApps.length > 0;
  const hasHourApps = Array.isArray(hourApps) && hourApps.some((list) => list.length > 0);
  const hasData = !outdated
    && (totalMinutes !== null || hourly !== null || hasApps || hasHourApps);
  const hasUsageShape = present
    && ['screen_minutes', 'screen_hourly', 'top_apps', 'hour_apps']
      .some((key) => Object.prototype.hasOwnProperty.call(phone, key));

  if (!hasData) {
    let note = '等待手机同步';
    if (present && phone.steps != null) {
      note = hasUsageShape
        ? '手机端未上报应用时长'
        : '后端未返回应用时长字段（请重启后端）';
    }
    return {
      state: 'none',
      totalMinutes: null,
      totalText: '',
      hourly: null,
      topApps: null,
      hourApps: null,
      updatedTs: null,
      clock: '',
      stale: false,
      note,
    };
  }

  const age = screenTs === null ? null : Math.max(0, now - screenTs);
  const stale = (age !== null && age > staleMs)
    || (screenTs === null && Boolean(phone.stale));
  const clock = formatClock(screenTs);
  let note;
  if (totalMinutes === null) note = '手机端未上报总时长';
  else if (stale) note = clock ? `待同步 · 数据截至 ${clock}` : '待同步';
  else note = clock ? `手机端今日累计 · 截至 ${clock}` : '手机端今日累计';

  return {
    state: stale ? 'pending' : 'synced',
    totalMinutes,
    totalText: formatDuration(totalMinutes),
    hourly,
    topApps,
    hourApps,
    updatedTs: screenTs,
    clock,
    stale,
    note,
  };
}

/**
 * 当日使用排行：应用分钟数 + 占今日总时长的百分比；未进排行的部分合成「其他」。
 * topApps 不存在返回 null（手机端未上报应用级明细）。
 */
export function dailyRanking(usage) {
  if (!usage || !Array.isArray(usage.topApps)) return null;
  const apps = usage.topApps.filter((app) => app.minutes > 0);
  const appSum = apps.reduce((sum, app) => sum + app.minutes, 0);
  let denominator = usage.totalMinutes;
  if (denominator === null || denominator === undefined) {
    denominator = sumMinutes(usage.hourly);
  }
  if (denominator === null || denominator === undefined) {
    denominator = appSum;
  }
  denominator = Math.max(denominator, appSum);
  const otherMinutes = Math.max(0, denominator - appSum);
  return {
    totalMinutes: denominator,
    items: apps.map((app) => ({
      ...app,
      percent: percentOf(app.minutes, denominator),
    })),
    other: otherMinutes > 0 ? {
      minutes: otherMinutes,
      percent: percentOf(otherMinutes, denominator),
    } : null,
  };
}

/**
 * 把逐小时应用明细合并进九个时段。每个时段的百分比以该时段的总使用分钟
 * （小时柱之和，缺失时退回应用分钟之和）为分母；超过前 5 名的应用合成「其他」。
 * 没有 hour_apps 返回 null。
 */
export function phaseUsage(usage) {
  if (!usage || !Array.isArray(usage.hourApps)) return null;
  const hourly = Array.isArray(usage.hourly) ? usage.hourly : null;
  return PHASES.map((phase) => {
    const totals = new Map();
    let appSum = 0;
    let barSum = 0;
    for (let hour = phase.from; hour <= phase.to; hour++) {
      if (hourly) barSum += hourly[hour] ?? 0;
      for (const app of usage.hourApps[hour] ?? []) {
        if (app.minutes <= 0) continue;
        const current = totals.get(app.pkg);
        if (current) {
          current.minutes += app.minutes;
          if (!current.label) current.label = app.label;
        } else {
          totals.set(app.pkg, { pkg: app.pkg, label: app.label, minutes: app.minutes });
        }
        appSum += app.minutes;
      }
    }
    const denominator = Math.max(barSum, appSum);
    const apps = [...totals.values()].sort(
      (a, b) => b.minutes - a.minutes || a.pkg.localeCompare(b.pkg),
    );
    const shown = apps.slice(0, PHASE_APPS_LIMIT);
    const shownSum = shown.reduce((sum, app) => sum + app.minutes, 0);
    const otherMinutes = Math.max(0, denominator - shownSum);
    return {
      ...phase,
      minutes: denominator,
      apps: shown.map((app) => ({
        ...app,
        percent: percentOf(app.minutes, denominator),
      })),
      other: otherMinutes > 0 ? {
        minutes: otherMinutes,
        percent: percentOf(otherMinutes, denominator),
      } : null,
    };
  });
}
