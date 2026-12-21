import test from 'node:test';
import assert from 'node:assert/strict';
import { pairingLink } from '../src/pairing.js';

test('安卓配对深链保留自定义端口并编码令牌', () => {
  const url = new URL(pairingLink('192.168.12.8', 18000, 'a+b&c='));
  assert.equal(url.protocol, 'xiaoqi:');
  assert.equal(url.host, 'pair');
  assert.equal(url.searchParams.get('base'), 'http://192.168.12.8:18000');
  assert.equal(url.searchParams.get('token'), 'a+b&c=');
});

test('无效地址或缺少令牌时不提供扫码链接', () => {
  for (const ip of ['localhost','127.0.0.1','0.0.0.0','10.0.0.256','172.32.0.1','192.168.1.2/']) {
    assert.equal(pairingLink(ip, 8000, 'test'), '');
  }
  assert.equal(pairingLink('10.0.0.1', 0, 'test'), '');
  assert.equal(pairingLink('172.16.0.1', 8000, ''), '');
});
