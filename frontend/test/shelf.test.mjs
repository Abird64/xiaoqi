import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { furnishShelf } from '../src/scene/study-details.js';
import { createPlantGrowth } from '../src/scene/plant-growth.js';

test('书架盆栽按东八区最近七天生长，实时步数和当日历史只计一次',async t=>{
  const wall = new Group();
  furnishShelf(wall);
  const plant = wall.getObjectByName('plant');
  const growth = createPlantGrowth(plant);
  const visible = () => plant.children.filter(o=>o.name.startsWith('plant-leaf-') && o.visible).length;
  assert.equal(visible(),9);
  const now = Date.parse('2026-12-17T00:02:00+08:00');
  t.mock.method(Date,'now',()=>now);
  const samples = [
    {ts:now-6*86400000-121000,steps:50000},
    {ts:now-121000,steps:30},
    {ts:now-120001,steps:1000},
    {ts:now-120000,steps:6000},
  ];
  t.mock.method(globalThis,'fetch',async url=>{
    const query = new URL(url,'http://localhost').searchParams;
    assert.equal(query.get('kind'),'phone');
    assert.equal(+query.get('from'),now-6*86400000-120000);
    return {ok:true,json:async()=>({samples})};
  });
  growth.updateFromSteps(6500,now);
  await growth.refreshFromHistory();
  assert.equal(growth.stage,'sprout');
  assert.deepEqual(growth.progress,{label:'发芽',total:7500,next:'小苗',remaining:4500});
  assert.equal(visible(),2);
  growth.updateFromSteps(11000,now);
  assert.equal(visible(),5);
  growth.updateFromSteps(29000,now);
  assert.equal(visible(),9);
  assert.ok(plant.getObjectByName('plant-flower-0').visible);
});

test('只在实时同步提升盆栽阶段时庆祝，初次载入、回落、同级更新均静默',()=>{
  const wall = new Group();
  furnishShelf(wall);
  const changes = [];
  const growth = createPlantGrowth(wall.getObjectByName('plant'),{
    onStageChange:(stage,total)=>changes.push([stage,total]),
  });
  const now = Date.now();
  growth.updateFromSteps(1000,now-5,true);
  growth.updateFromSteps(2300,now-4);
  growth.updateFromSteps(2500,now-3,true);
  growth.updateFromSteps(12000,now-2,true);
  growth.updateFromSteps(12000,now-2,true);
  growth.updateFromSteps(2000,now-1,true);
  assert.deepEqual(changes,[['小苗',12000]]);
});

test('今日达标只轻颤一次，断流冻结，低于目标的完整日使叶色渐黄，达标加快恢复',async t=>{
  const wall=new Group();
  furnishShelf(wall);
  const plant=wall.getObjectByName('plant');
  const goals=[];
  const growth=createPlantGrowth(plant,{onGoal:goal=>goals.push(goal)});
  const day=86400000;
  let now=Date.parse('2026-12-17T10:00:00+08:00');
  t.mock.method(Date,'now',()=>now);
  const samples=[2,1].map(n=>({ts:now-day*n,steps:1200}));
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({samples})}));
  growth.setGoal(4000);
  await growth.refreshFromHistory();
  growth.updateFromSteps(3500,now);
  assert.ok(Math.abs(growth.vitality-.68)<.001);
  growth.updateFromSteps(4000,now+1,true);
  growth.updateFromSteps(4100,now+2,true);
  assert.deepEqual(goals,[4000]);
  assert.equal(growth.vitality,1);
  assert.equal(growth.stage,'sprout');
  const leaf=plant.getObjectByName('plant-leaf-0');
  growth.tick(.1);
  assert.notEqual(leaf.rotation.x,0);
  growth.tick(2);
  assert.ok(Math.abs(leaf.rotation.x)<1e-8);
  now+=day*8;
  growth.updateFromSteps(null,null,false,false);
  assert.equal(growth.stage,'sprout');
  assert.equal(growth.vitality,1);
});

test('五天连走会换盆和花色，回填不触发开花动画',async t=>{
  const wall=new Group();
  furnishShelf(wall);
  const plant=wall.getObjectByName('plant');
  const growth=createPlantGrowth(plant);
  const now=Date.now();
  const samples=Array.from({length:5},(_,i)=>({ts:now-i*86400000,steps:6300}));
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({samples})}));
  await growth.refreshFromHistory();
  assert.equal(growth.streak,5);
  assert.equal(plant.getObjectByName('plant-pot').material.color.getHex(),0x79b6a4);
  const flower=plant.getObjectByName('plant-flower-0');
  assert.equal(flower.scale.x,1);
  assert.equal(flower.children[1].children[0].material.color.getHex(),0xb295ee);
});

test('昨日补传刷新已有盆栽，今日未同步时也能更新，今日上报后不重复计数', async t => {
  const wall = new Group();
  furnishShelf(wall);
  const growth = createPlantGrowth(wall.getObjectByName('plant'));
  const now = Date.parse('2026-12-18T00:01:00+08:00');
  t.mock.method(Date, 'now', () => now);
  const samples = [{ ts: now - 120000, steps: 8000 }];
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ samples }) }));
  await growth.refreshFromHistory();
  growth.updateFromSteps(null, null, false, false);
  samples.push({ ts: now - 61000, steps: 9000 });
  await growth.refreshFromHistory({ historyChanged: true });
  assert.equal(growth.progress.total, 9000);
  growth.updateFromSteps(100, now);
  samples.push({ ts: now, steps: 100 });
  await growth.refreshFromHistory();
  assert.equal(growth.progress.total, 9100);
});
