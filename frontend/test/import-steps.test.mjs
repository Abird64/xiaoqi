import test from 'node:test';
import assert from 'node:assert/strict';
import {sumToday} from '../src/import-steps.js';

test('XML 只取东八区今天的记录，缺失和零步分开处理',()=>{
  const now = Date.parse('2026-12-17T12:00:00+08:00');
  const record = (startDate,value)=>({getAttribute:k=>({startDate,value})[k]});
  const old = record('2026-12-16 15:59:59 +0000','7000');
  const first = record('2026-12-16 16:00:00 +0000','0');
  assert.throws(()=>sumToday([old],now));
  assert.equal(sumToday([old,first],now),0);
  assert.equal(sumToday([old,first,record('2026-12-17 10:01:00 +0800','42')],now),42);
  assert.throws(()=>sumToday([record('2026-12-17 10:01:00 +0800','')],now));
});
