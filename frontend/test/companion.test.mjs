import test from 'node:test';
import assert from 'node:assert/strict';
import { activityAt } from '../src/companion.js';
import { showcase, welcome, shouldWelcome } from '../src/room-guide.js';
import { actions } from '../src/partner-status.js';

test('自主活动不自动记水，散步后会回到书桌',()=>{
  const states=Array.from({length:112},(_,i)=>activityAt(i));
  assert.ok(states.every(s=>actions[s] && s!=='drinking'));
  assert.ok(states.includes('away'));
  assert.equal(activityAt(112),'upright');
});
test('导览可跳过，演示序列只包含合法动作和镜头',()=>{
  assert.equal(shouldWelcome(new URLSearchParams('tour=0')),false);
  assert.equal(shouldWelcome(new URLSearchParams('view=mug')),false);
  assert.equal(shouldWelcome(new URLSearchParams('tour=1')),true);
  assert.equal(welcome.length*3,15);
  assert.equal(showcase.length*5,60);
  for (const [view,,,state] of showcase) {
    assert.ok(['default','mirror','chair','calendar','plant','mug'].includes(view));
    if (state) assert.ok(actions[state]);
  }
});
