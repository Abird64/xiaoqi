// 上报端点接收今天的累计步数。Apple Health 的记录按起始时间归入东八区自然日。
export function sumToday(records, now = Date.now()) {
  const day = ms => Math.floor((ms + 28800000) / 86400000);
  let sum = null;
  for (const record of records) {
    const start = record.getAttribute('startDate') || '';
    const iso = start.replace(' ', 'T').replace(/ ([+-]\d\d)(\d\d)$/, '$1:$2');
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts) || day(ts) !== day(now)) continue;
    const value = record.getAttribute('value');
    if (!value?.trim() || !Number.isFinite(Number(value)) || Number(value) < 0) {
      throw Error('今日步数记录有误，请检查文件');
    }
    sum = (sum ?? 0) + Number(value);
  }
  if (sum === null) throw Error('没有找到今天的步数记录');
  return Math.round(sum);
}
