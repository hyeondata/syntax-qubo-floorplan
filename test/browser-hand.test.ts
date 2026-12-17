import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initSync,solve} from '../public/sa1/sa1.js';
import {STAGE1_DATA} from '../src/browser/free-data.ts';
import {bandOf,buildJob,freeCase,graphTables,ladderOf,programBand,stage1} from '../src/browser/stage1.ts';
import {compositionOf,runQuery,readQuery} from '../src/scripts/free-outline.js';
import {maskConnected} from '../src/core/outline-mask.js';
import {softEnergy} from '../src/core/soft-qubo.js';
import {Graph,checkPlanarity,facesOf} from '../src/browser/planar.ts';
import hands from '../data/hand-outlines.json' with {type:'json'};
import {percentileOf} from '../src/browser/distributions.ts';

initSync({module:fs.readFileSync(new URL('../public/sa1/sa1_bg.wasm',import.meta.url))});
const run=(job:ReturnType<typeof buildJob>)=>{
  const result=JSON.parse(solve(JSON.stringify(job)));
  assert.ok(!result.error,result.error);
  return result;
};

test('작은 면적대는 공통 표로 연결하고 모든 허용 구성에 실 목록이 있다',()=>{
  assert.equal(programBand(bandOf(51)),'<66');
  assert.equal(programBand(bandOf(65)),'<66');
  assert.equal(programBand(bandOf(66)),'66–79');
  for(const area of [30,51,52,59,66,79,92,108,125,200]){
    const c=freeCase({...hands.cases[0],area},STAGE1_DATA);
    assert.equal(compositionOf(area).band,programBand(c.band));
    assert.ok(!compositionOf(area).error);
    const program=STAGE1_DATA.compositionTable.areaOnly.find(x=>x.band===programBand(c.band))!;
    for(const r of program.top3){
      const [b,bath,d,m]=r.comp.split('|');
      const spec={bedrooms:+b,baths:+bath,dress:d==='true',multi:m==='true',area};
      const top=ladderOf({...c,spec},STAGE1_DATA)[0];
      assert.equal(top.key,r.comp);
      assert.equal(top.types!.filter(t=>t==='침실').length,+b);
      assert.equal(top.types!.filter(t=>t==='화장실').length,+bath);
      if(!Object.hasOwn(STAGE1_DATA.nodeSets.sets,r.comp))
        assert.equal(top.types!.filter(t=>t==='기타').length,STAGE1_DATA.nodeSets.pooled.halls);
    }
  }
});

test('손 외곽 전체에서 격자·문 연결을 검증하고 동일 시드의 Rust 결과를 직접 계산한 벌점과 비교한다',async()=>{
  assert.equal(hands.cases.length,12);
  for(const hand of hands.cases){
    const input=readQuery('?'+runQuery({...hand,seed:1,det:true}));
    assert.equal(input.det,true);
    const c=freeCase(input,STAGE1_DATA);
    assert.ok(maskConnected(c.mask));
    const plan=await stage1(c,0,STAGE1_DATA,(job)=>{
      const r=run(job);
      assert.deepEqual(run(job),r);
      return r;
    },{restarts:2,sweeps:10,keep:3});
    assert.ok(plan.graphs.length);
    for(const graph of plan.graphs){
      const types:string[]=graph.types.filter((t:string)=>t!=='출입없음');
      const pairNames=types.slice();
      if(types.filter(t=>t==='화장실').length>=2)pairNames[types.lastIndexOf('화장실')]='안방쪽화장실';
      const n=types.length,M=new Uint8Array(n*n);
      const g=new Graph();
      for(const [a,b] of graph.edges){
        M[a*n+b]=M[b*n+a]=1;
        g.addEdge(a,b);
      }
      const [ok,embedding]=checkPlanarity(g);
      assert.ok(ok && embedding);
      assert.equal(facesOf(embedding).length,2+graph.edges.length-n);
      const energy=softEnergy(types,graphTables(),M,{pairNames});
      assert.ok(Math.abs(energy.total-graph.energy)<1e-9);
    }
  }
});

test('모형 확률의 합은 1이고 학습 구간 순위는 한쪽 끝에서도 정의된다',()=>{
  const t=graphTables();
  for(const row of [...Object.values(t.degP),t.cycP]){
    assert.ok(row.every(x=>x>0));
    assert.ok(Math.abs(row.reduce((a,b)=>a+b,0)-1)<1e-12);
  }
  const bands=[{upper:1,rank:0.15},{upper:null,rank:0.65}];
  assert.equal(percentileOf(0,bands),15);
  assert.equal(percentileOf(1,bands),65);
});
