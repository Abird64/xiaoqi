import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HOURS, PHASES, barPercent, dailyRanking, describeUsage, formatClock, formatDuration,
  hourIcon, hourPhase, phaseLabel, phaseUsage,
} from '../src/app-usage.js';

test('formatDuration：0 是有效值，缺失/非法返回空串', () => {
  assert.equal(formatDuration(0), '0 分钟');
  assert.equal(formatDuration(1), '1 分钟');
  assert.equal(formatDuration(59), '59 分钟');
  assert.equal(formatDuration(60), '1 小时');
  assert.equal(formatDuration(61), '1 小时 1 分');
  assert.equal(formatDuration(409), '6 小时 49 分');
  assert.equal(formatDuration(null), '');
  assert.equal(formatDuration(undefined), '');
  assert.equal(formatDuration(-1), '');
  assert.equal(formatDuration(1.5), '');
  assert.equal(formatDuration('60'), '');
});

test('formatClock：按东八区墙钟输出 HH:MM', () => {
  assert.equal(formatClock(Date.parse('2026-12-26T14:56:00+08:00')), '14:56');
  assert.equal(formatClock(Date.parse('2026-12-26T00:05:00+08:00')), '00:05');
  assert.equal(formatClock(Date.parse('2026-12-25T23:59:00+08:00')), '23:59');
  assert.equal(formatClock(null), '');
  assert.equal(formatClock('not-a-time'), '');
});

test('hourPhase / hourIcon：24 小时按九个时段连续覆盖', () => {
  const expected = [
    [0, 'midnight', '半夜'], [2, 'midnight', '半夜'],
    [3, 'predawn', '凌晨'], [5, 'predawn', '凌晨'],
    [6, 'early', '清晨'], [7, 'early', '清晨'],
    [8, 'morning', '上午'], [10, 'morning', '上午'],
    [11, 'noon', '中午'], [13, 'noon', '中午'],
    [14, 'afternoon', '下午'], [16, 'afternoon', '下午'],
    [17, 'dusk', '傍晚'], [18, 'dusk', '傍晚'],
    [19, 'evening', '夜晚'], [21, 'evening', '夜晚'],
    [22, 'latenight', '深夜'], [23, 'latenight', '深夜'],
  ];
  for (const [hour, key, label] of expected) {
    assert.equal(hourPhase(hour), key, `${hour} 时应为 ${key}`);
    assert.equal(hourIcon(hour), key);
    assert.equal(phaseLabel(key), label);
  }
  assert.equal(hourPhase(24), null);
  assert.equal(hourPhase(-1), null);
  assert.equal(hourPhase('6'), null);
  assert.equal(phaseLabel('nope'), '');
});

test('PHASES：九个时段无空洞、无重叠，夜→昼→夜完整覆盖 24 小时', () => {
  assert.deepEqual(PHASES.map((phase) => phase.label),
    ['半夜', '凌晨', '清晨', '上午', '中午', '下午', '傍晚', '夜晚', '深夜']);
  const covered = new Array(HOURS).fill(0);
  for (const phase of PHASES) {
    assert.ok(phase.from <= phase.to);
    for (let hour = phase.from; hour <= phase.to; hour++) covered[hour]++;
  }
  assert.ok(HOURS === 24);
  assert.ok(covered.every((count) => count === 1), JSON.stringify(covered));
});

test('HOURS 固定 24，barPercent 满格 60 分钟并与「未上报」区分', () => {
  assert.equal(HOURS, 24);
  assert.equal(barPercent(0), 0);
  assert.equal(barPercent(30), 50);
  assert.equal(barPercent(60), 100);
  assert.equal(barPercent(61), 100);
  assert.equal(barPercent(-1), null);
  assert.equal(barPercent(null), null);
  assert.equal(barPercent(undefined), null);
  assert.equal(barPercent(1.5), null);
});

const NOW = Date.parse('2026-12-26T15:20:00+08:00');
const HOURS_24 = [2, 0, 0, 0, 0, 4, 8, 16, 25, 30, 21, 18,
  26, 23, 19, 17, 15, 13, 10, 7, 5, 3, 1, 0];

test('describeUsage：无 phone / 只有步数 → 无数据，不补 0', () => {
  for (const phone of [null, undefined, {}, { steps: 100 }, { screen_minutes: null }]) {
    const view = describeUsage(phone, { now: NOW });
    assert.equal(view.state, 'none');
    assert.equal(view.totalMinutes, null);
    assert.equal(view.totalText, '');
    assert.equal(view.hourly, null);
    assert.equal(view.stale, false);
  }
  assert.equal(describeUsage(null, { now: NOW }).note, '等待手机同步');
  // 旧后端返回的 phone 只有步数，没有应用时长字段；不能误报成手机端没上报
  assert.equal(describeUsage({ steps: 100 }, { now: NOW }).note,
    '后端未返回应用时长字段（请重启后端）');
  assert.equal(describeUsage({
    steps: 100, screen_minutes: null, screen_hourly: null,
    top_apps: null, hour_apps: null,
  }, { now: NOW }).note, '手机端未上报应用时长');
});

test('describeUsage：合法上报 → 总时长、24 个小时桶和截至时间', () => {
  const phone = {
    steps: 3210,
    screen_minutes: 409,
    screen_hourly: HOURS_24,
    updated_ts: NOW,
    screen_updated_ts: NOW,
    stale: false,
  };
  const view = describeUsage(phone, { now: NOW });
  assert.equal(view.state, 'synced');
  assert.equal(view.totalMinutes, 409);
  assert.equal(view.totalText, '6 小时 49 分');
  assert.deepEqual(view.hourly, HOURS_24);
  assert.notEqual(view.hourly, HOURS_24, '不把入参数组直接暴露给渲染层');
  assert.equal(view.clock, '15:20');
  assert.equal(view.updatedTs, NOW);
  assert.match(view.note, /^手机端今日累计 · 截至 15:20$/);
});

test('describeUsage：0 分钟是有效数据，显示 0 分钟而不是无数据', () => {
  const view = describeUsage({
    steps: 1, screen_minutes: 0, screen_hourly: new Array(24).fill(0),
    screen_updated_ts: NOW,
  }, { now: NOW });
  assert.equal(view.state, 'synced');
  assert.equal(view.totalMinutes, 0);
  assert.equal(view.totalText, '0 分钟');
  assert.deepEqual(view.hourly, new Array(24).fill(0));
});

test('describeUsage：超过 15 分钟未更新 → 待同步，数据仍保留', () => {
  const view = describeUsage({
    steps: 1, screen_minutes: 40, screen_hourly: new Array(24).fill(1),
    screen_updated_ts: NOW - 16 * 60 * 1000,
  }, { now: NOW });
  assert.equal(view.state, 'pending');
  assert.equal(view.stale, true);
  assert.equal(view.totalText, '40 分钟');
  assert.equal(view.note, '待同步 · 数据截至 15:04');
});

test('describeUsage：昨天的使用时长不在今天显示', () => {
  const view = describeUsage({
    steps: 1, screen_minutes: 100, screen_hourly: new Array(24).fill(2),
    screen_updated_ts: NOW - 24 * 3600 * 1000,
  }, { now: NOW });
  assert.equal(view.state, 'none');
  assert.equal(view.totalMinutes, null);
});

test('describeUsage：非法小时数组/总量当无数据，局部合法时仍展示', () => {
  const badHourly = describeUsage({
    steps: 1, screen_minutes: 60, screen_hourly: [1, 2],
    screen_updated_ts: NOW,
  }, { now: NOW });
  assert.equal(badHourly.totalMinutes, 60);
  assert.equal(badHourly.hourly, null);

  const badTotal = describeUsage({
    steps: 1, screen_minutes: '60', screen_hourly: new Array(24).fill(3),
    screen_updated_ts: NOW,
  }, { now: NOW });
  assert.equal(badTotal.totalMinutes, null);
  assert.equal(badTotal.totalText, '');
  assert.equal(badTotal.note, '手机端未上报总时长');
  assert.deepEqual(badTotal.hourly, new Array(24).fill(3));

  const onlyBad = describeUsage({
    steps: 1, screen_minutes: 1441, screen_hourly: new Array(24).fill(61),
    screen_updated_ts: NOW,
  }, { now: NOW });
  assert.equal(onlyBad.state, 'none');
});

function hourApps24(fill = []) {
  const hours = Array.from({ length: 24 }, () => []);
  for (const [hour, apps] of fill) hours[hour] = apps;
  return hours;
}

test('describeUsage：top_apps / hour_apps 带显示名，缺 label 时退回包名尾段', () => {
  const view = describeUsage({
    steps: 1, screen_minutes: 60, screen_hourly: new Array(24).fill(0),
    top_apps: [{ pkg: 'com.tencent.mm', label: '微信', minutes: 30 },
      { pkg: 'com.example.zhihu', minutes: 10 }],
    hour_apps: hourApps24([[9, [{ pkg: 'com.tencent.mm', label: '微信', minutes: 12 }]]]),
    screen_updated_ts: NOW,
  }, { now: NOW });
  assert.deepEqual(view.topApps, [
    { pkg: 'com.tencent.mm', label: '微信', minutes: 30 },
    { pkg: 'com.example.zhihu', label: 'zhihu', minutes: 10 },
  ]);
  assert.equal(view.hourApps[9][0].label, '微信');
  assert.equal(view.hourApps[0].length, 0);
});

test('describeUsage：非法 hour_apps 整段丢弃，不把它当 0', () => {
  for (const bad of [
    [],
    Array.from({ length: 23 }, () => []),
    hourApps24([[9, [{ pkg: 'com.a', minutes: 61 }]]]),
    hourApps24([[9, Array.from({ length: 9 }, (_, i) => ({
      pkg: `com.a${i}`, minutes: 1,
    }))]]),
  ]) {
    const view = describeUsage({
      steps: 1, screen_minutes: 60, screen_hourly: new Array(24).fill(0),
      hour_apps: bad, screen_updated_ts: NOW,
    }, { now: NOW });
    assert.equal(view.hourApps, null);
  }
});

test('dailyRanking：按今日总时长算百分比，余量合成其他', () => {
  const rank = dailyRanking({
    totalMinutes: 100,
    hourly: null,
    topApps: [
      { pkg: 'com.a', label: '微信', minutes: 40 },
      { pkg: 'com.b', label: '知乎', minutes: 25 },
    ],
  });
  assert.equal(rank.totalMinutes, 100);
  assert.deepEqual(rank.items.map((a) => [a.label, a.minutes, a.percent]),
    [['微信', 40, 40], ['知乎', 25, 25]]);
  assert.deepEqual(rank.other, { minutes: 35, percent: 35 });
  assert.equal(dailyRanking({ topApps: null }), null);
  // 没有当日总时长时退回小时柱之和；再没有就退回排行之和
  assert.equal(dailyRanking({
    totalMinutes: null, hourly: new Array(24).fill(2),
    topApps: [{ pkg: 'com.a', label: '微信', minutes: 20 }],
  }).totalMinutes, 48);
  assert.equal(dailyRanking({
    totalMinutes: null, hourly: null,
    topApps: [{ pkg: 'com.a', label: '微信', minutes: 20 }],
  }).totalMinutes, 20);
});

test('phaseUsage：逐小时应用合并进九个时段，给时长和占比', () => {
  const usage = {
    hourly: new Array(24).fill(0),
    hourApps: hourApps24([
      [9, [{ pkg: 'com.a', label: '微信', minutes: 8 },
        { pkg: 'com.b', label: '知乎', minutes: 4 }]],
      [10, [{ pkg: 'com.a', label: '微信', minutes: 6 },
        { pkg: 'com.c', label: '抖音', minutes: 12 }]],
    ]),
  };
  usage.hourly[9] = 12;
  usage.hourly[10] = 18;
  const phases = phaseUsage(usage);
  const morning = phases.find((p) => p.key === 'morning');
  assert.equal(morning.minutes, 30);
  assert.deepEqual(morning.apps.map((a) => [a.label, a.minutes, a.percent]),
    [['微信', 14, 47], ['抖音', 12, 40], ['知乎', 4, 13]]);
  assert.equal(morning.other, null);
  const empty = phases.find((p) => p.key === 'midnight');
  assert.equal(empty.minutes, 0);
  assert.deepEqual(empty.apps, []);
  assert.equal(empty.other, null);
  assert.equal(phaseUsage({ hourly: usage.hourly, hourApps: null }), null);
});

test('phaseUsage：超过前 8 名的应用合成其他，占比以时段总时长为分母', () => {
  const apps = Array.from({ length: 10 }, (_, i) => ({
    pkg: `com.a${i}`, label: `应用${i}`, minutes: 5,
  }));
  const usage = {
    hourly: new Array(24).fill(0),
    hourApps: hourApps24([[9, apps]]),
  };
  usage.hourly[9] = 40;
  const morning = phaseUsage(usage).find((p) => p.key === 'morning');
  assert.equal(morning.minutes, 50);
  assert.equal(morning.apps.length, 8);
  assert.equal(morning.apps[0].percent, 10);
  assert.deepEqual(morning.other, { minutes: 10, percent: 20 });
});
