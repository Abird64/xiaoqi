/**
 * exit-app.js 单测 —— 网页上的「退出小栖」出口。
 * 重点：确认框取消就不该调接口；后端拒绝时不能假装退出了；成功才收尾。
 * 跑法：cd frontend && node --test test/
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { EXIT_CONFIRM_TEXT, quitApp, requestShutdown } from '../src/exit-app.js';

/** 记录调用参数的假 fetch */
function makeFetch(result = { ok: true, status: 200, body: { ok: true, stopping: true } }) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    if (result.throws) throw new Error('network down');
    return {
      ok: result.ok,
      status: result.status,
      json: async () => result.body,
    };
  };
  impl.calls = calls;
  return impl;
}

/** 假 window：只保留 close 与 document.body.innerHTML */
function makeWindow() {
  return {
    closed: false,
    document: { body: { innerHTML: '' } },
    close() {
      this.closed = true;
    },
  };
}

test('requestShutdown 用 POST + JSON 头调后端', async () => {
  const f = makeFetch();
  const result = await requestShutdown({ fetchImpl: f });

  assert.equal(result.ok, true);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, '/api/shutdown');
  assert.equal(f.calls[0].init.method, 'POST');
  assert.equal(f.calls[0].init.headers['Content-Type'], 'application/json');
});

test('后端拒绝时把 error 字段带回来（局域网点不动）', async () => {
  const f = makeFetch({ ok: false, status: 403, body: { ok: false, error: 'LOOPBACK_ONLY' } });
  const result = await requestShutdown({ fetchImpl: f });

  assert.equal(result.ok, false);
  assert.equal(result.error, 'LOOPBACK_ONLY');
});

test('网络不通时返回 NETWORK 而不是抛异常', async () => {
  const f = makeFetch({ throws: true });
  const result = await requestShutdown({ fetchImpl: f });

  assert.equal(result.ok, false);
  assert.equal(result.error, 'NETWORK');
});

test('确认框取消：不调接口，不关页面', async () => {
  const f = makeFetch();
  const win = makeWindow();
  const stopped = [];

  const done = await quitApp({
    fetchImpl: f,
    confirm: () => false,
    onStopped: () => stopped.push(1),
    window: win,
  });

  assert.equal(done, false);
  assert.equal(f.calls.length, 0, '取消后不该发请求');
  assert.equal(win.closed, false);
  assert.equal(stopped.length, 0);
});

test('退出成功：调接口、收尾、关页面并给出提示', async () => {
  const f = makeFetch();
  const win = makeWindow();
  const stopped = [];

  const done = await quitApp({
    fetchImpl: f,
    confirm: () => true,
    onStopped: () => stopped.push(1),
    window: win,
  });

  assert.equal(done, true);
  assert.equal(f.calls.length, 1);
  assert.equal(stopped.length, 1, '成功后才收尾（断 WS）');
  assert.equal(win.closed, true);
  assert.match(win.document.body.innerHTML, /小栖已退出/);
});

test('后端拒绝时不算退出：不关页面、不收尾', async () => {
  const f = makeFetch({ ok: false, status: 403, body: { ok: false, error: 'LOOPBACK_ONLY' } });
  const win = makeWindow();
  const stopped = [];

  const done = await quitApp({
    fetchImpl: f,
    confirm: () => true,
    onStopped: () => stopped.push(1),
    window: win,
  });

  assert.equal(done, false);
  assert.equal(stopped.length, 0, '失败时不该断 WS，否则页面永远连不上');
  assert.equal(win.closed, false);
  assert.equal(win.document.body.innerHTML, '', '失败时不该替换成「已退出」');
});

test('确认框文案说清退出范围', () => {
  assert.match(EXIT_CONFIRM_TEXT, /退出/);
  assert.match(EXIT_CONFIRM_TEXT, /手机/);
});
