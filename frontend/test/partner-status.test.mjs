import test from 'node:test';
import assert from 'node:assert/strict';
import {actions, describeCheck} from '../src/partner-status.js';

test('坐姿抽检按后端标签展示，不以置信度推断姿态',()=>{
  for (const state of ['upright','normal']) assert.equal(describeCheck({state}).text,'坐姿正常');
  for (const state of ['slouch','desk_hunch','abnormal']) {
    assert.equal(describeCheck({state,confidence:.95}).text,'坐姿异常');
  }
  for (const state of ['unknown','away','drinking','other']) {
    assert.equal(describeCheck({state,confidence:1}).text,'无法判断');
    assert.notEqual(describeCheck({state}).text,actions[state]?.text);
  }
  assert.equal(describeCheck(null).text,'等待首次抽检');
  assert.equal(describeCheck({ok:false,state:'upright'}).text,'抽检失败');
});

test('模拟和不可用的抽检源不显示等待或旧结论', () => {
  assert.equal(describeCheck(null, 'sim').text, '演示中未启用');
  assert.equal(describeCheck({state:'normal'}, null).text, '抽检未就绪');
  assert.equal(describeCheck(null, 'spot_check').text, '等待首次抽检');
});
