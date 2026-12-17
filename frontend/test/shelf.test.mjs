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
