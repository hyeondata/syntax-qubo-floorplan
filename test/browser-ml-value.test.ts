import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initSync, refine } from '../public/sa3/sa3_ml.js';
import { lookup, valueDoor, valueScore, valueInput, valueProfile, type ValueRow } from '../src/browser/ml-value.ts';
import { measure } from '../src/browser/ml-score.ts';
import { placementModel } from '../src/browser/ml-stage2.ts';
import { wasmSolver } from '../src/browser/cpsat-solver.ts';
import { values as table } from '../src/browser/ml-value.ts';

initSync({module:fs.readFileSync(new URL('../public/sa3/sa3_ml_bg.wasm',import.meta.url))});
const rows:ValueRow[] = [...Object.values(table.rooms).flatMap(t=>t.cost),...Object.values(table.doors),table.unseen];

test('값별 확률은 두 꼬리를 포함해 합이 1이고 모든 꼬리의 벌점은 증가한다',()=>{
  for(const row of rows){
    const tails=[row.upper,...(row.lower?[row.lower]:[])];
    const mass=row.v.reduce((n,x)=>n+Math.exp(-x),0)+tails.reduce((n,[a,b])=>n+Math.exp(-a)/(-Math.expm1(-b)),0);
    assert.ok(Math.abs(mass-1)<1e-12);
    assert.ok(tails.every(([a,b])=>a>0 && b>0));
    const hi=row.start+row.v.length;
    assert.ok(lookup(row,hi+1)>lookup(row,hi));
    if(row.lower)assert.ok(lookup(row,row.start-2)>lookup(row,row.start-1));
    assert.equal(row.minimum,Math.min(...row.v,...tails.map(([v])=>v)));
  }
  assert.equal(valueDoor('현관','거실'),valueDoor('거실','현관'));
  assert.equal(valueDoor('없는유형','침실'),table.unseen);
});

test('구간 내부의 벌점은 일정하고 기하 꼬리에서 일정한 차이로 증가한다',()=>{
  const row=table.rooms.거실.cost[2];
  assert.equal(lookup(row,0),lookup(row,1));
  const first=row.start+row.v.length;
  assert.ok(Math.abs(lookup(row,first+2)-lookup(row,first)-2*row.upper[1])<1e-12);
});

test('긴 맞닿음과 많은 꼭짓점은 CP-SAT, TypeScript와 Rust에서 같은 값을 쓴다',async ()=>{
  const nx=42, ny=5;
  const cells=Array(nx*ny).fill(1);
  const lab=cells.map((_,i)=> i<nx ? 0 : i>=4*nx || (i>=3*nx && i%2===0) ? 2 : 1);
  const types=['현관','거실','침실'], edges=[[0,1],[1,2]];
  const g={nx,ny,lab,types,edges,band:'<52'};
  const geo=measure(g,types.length);
  assert.ok(geo.rooms[1].corners>44 && geo.contacts[0][1]===42);
  const x=valueScore(g,cells);
  const native=JSON.parse(refine(JSON.stringify({...valueInput(g,cells,1),inspect:true})));
  assert.ok(Math.abs(x.nats-native.nats)<1e-10);
  const graph={types,edges,energy:0,rooms:types.map(()=>({lo:1}))};
  const {model,slots}=placementModel({...g,cells,key:'',graphs:[graph]},graph,[{lab,...geo}],valueProfile);
  const result=await wasmSolver(model.proto(),3,true);
  assert.equal(result.status,'OPTIMAL');
  const actual=valueScore({...g,lab:lab.map(i=>slots.findIndex(v=>result.values![v.i]===i))},cells);
  assert.ok(actual.ok);
  assert.equal(actual.milli,result.objective);
  assert.ok(Math.abs(actual.milli/1000-actual.nats)<=(5*types.length+edges.length)*.0005);
  const job=valueInput(g,cells,1);
  job.rooms[1].corners.length=11;
  assert.match(JSON.parse(refine(JSON.stringify(job))).error,/표 크기/);
});
