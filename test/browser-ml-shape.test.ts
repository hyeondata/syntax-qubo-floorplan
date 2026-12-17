import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initSync,refine} from '../public/sa3/sa3_ml.js';
import {conditionalProfile,conditionalScore,conditionalInput,livingCondition} from '../src/browser/ml-conditional.ts';
import {livingStudy} from '../src/browser/ml-study.js';
import {livingFirst} from '../src/browser/ml-front.ts';
import {runMLStage2} from '../src/browser/ml-stage2.ts';
import {valueScore} from '../src/browser/ml-value.ts';
import {wasmSolver} from '../src/browser/cpsat-solver.ts';
import {readQuery,runQuery} from '../src/scripts/free-outline.js';

initSync({module:fs.readFileSync(new URL('../public/sa3/sa3_ml_bg.wasm',import.meta.url))});

test('거실 실험은 값 모드에서만 명시적으로 켜고 다시 실행해도 조건을 유지한다',()=>{
  assert.equal(livingStudy('', 'ml'),null);
  assert.throws(()=>livingStudy('front','base'));
  assert.throws(()=>livingStudy('unknown','ml'));
  const q=runQuery({poly:[[0,0],[10,0],[10,8],[0,8]],area:80,south:'down',seed:1,stage23:'ml',living:'frontJointWall'});
  assert.equal(readQuery('?'+q).living,'frontJointWall');
  assert.deepEqual(livingStudy('frontJointWall','ml'),{name:'frontJointWall',front:true,joint:true,wall:true,aligned:false});
});

test('직사각형 비율에 따른 행은 기타와 출입 없는 공간을 빼고 동점은 아래 구간에 둔다',()=>{
  const c=livingCondition(['거실','현관','침실','안방','주방','화장실','침실','화장실','기타','출입없음'])!;
  assert.equal(c.others.length,7);
  assert.deepEqual(c.by_count,[0,0,0,1,2,3,3,3]);
  assert.equal(livingCondition(['거실','거실','현관']),null);
  assert.notEqual(c.cost(6,30),c.cost(1,30));
});

test('거실 먼저 제안한 분할에서 CP-SAT·WASM·TypeScript는 같은 조건부 표를 쓴다',async()=>{
  const types=['거실','현관','침실','주방','화장실'];
  const edges=[[0,1],[0,2],[0,3],[0,4]];
  const graph={types,edges,rooms:types.map(()=>({lo:1})),energy:0};
  const gd={nx:27,ny:24,cells:Array(27*24).fill(1),graphs:[graph],key:'',band:'<52',rngSeed:1};
  const p=await runMLStage2(gd,wasmSolver,{det:true},conditionalProfile,undefined,livingFirst);
  assert.ok(p.pass && p.ml!.proposed!>0);
  const g={...gd,types,edges,lab:p.lab!};
  const e=conditionalScore(g,gd.cells);
  assert.equal(e.milli,p.obj);
  const input=conditionalInput(g,gd.cells,1);
  assert.ok('conditional' in input);
  const result=JSON.parse(refine(JSON.stringify({...input,wall_only:true})));
  assert.ok(Math.abs(e.nats-result.initial)<1e-9 && result.nats<=result.initial);
  const end=conditionalScore({...g,lab:result.lab},gd.cells);
  assert.ok(valueScore({...g,lab:result.lab},gd.cells).ok && Math.abs(end.nats-result.nats)<1e-9);
  const parallel=JSON.parse(refine(JSON.stringify({...input,aligned:true})));
  const scored=conditionalScore({...g,lab:parallel.lab},gd.cells);
  assert.ok(scored.ok && Math.abs(scored.nats-parallel.nats)<1e-9 && parallel.nats<=parallel.initial);
  assert.match(JSON.parse(refine(JSON.stringify({...input,aligned:true,wall_only:true}))).error,/중복/);
  input.conditional.by_count.length=0;
  assert.match(JSON.parse(refine(JSON.stringify(input))).error,/조건부/);
});
