import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runQuery,readQuery} from '../src/scripts/free-outline.js';
import {buildJob,freeCase,stage1} from '../src/browser/stage1.ts';
import {OK,SEEDS3,runFree} from '../src/browser/free-pipeline.ts';
import {STAGE1_DATA,STAGE2_DATA,SA3_DATA} from '../src/browser/free-data.ts';
import {runStage2,dualEdges} from '../src/browser/stage2.ts';
import {wasmSolver} from '../src/browser/cpsat-solver.ts';
import {target_shares_na,checks,connected,reach_ok,width_cells} from '../src/browser/checks.ts';
import {prepare,finish,bounds} from '../src/browser/sa3-prep.ts';
import {doorCandidates,cellOpenings} from '../src/site/dual-openings.js';
import {initSync,refine} from '../public/sa3/sa3.js';
import {inspectSite} from '../scripts/site-result.mjs';
import hands from '../data/hand-outlines.json' with {type:'json'};

const request={...hands.cases[0],seed:1,det:true};
initSync({module:readFileSync(new URL('../public/sa3/sa3_bg.wasm',import.meta.url))});

test('기본은 S-A와 M0, 배치 방식을 생략하거나 직접 지정할 수 있다',()=>{
  const job=buildJob(['거실','현관'],1);
  assert.equal(job.soft,'allA');
  assert.equal(job.terms,'G1,G3,G6,G7,G8');
  const q=new URLSearchParams(runQuery(request));
  assert.equal(q.get('stage23'),'ml');
  assert.equal(q.has('living'),false);
  const badFraction = new URLSearchParams(q);
  badFraction.set('f','1,2,3');
  assert.throws(()=>readQuery(badFraction.toString()));
  q.delete('stage23');
  assert.equal(readQuery(q.toString()).stage23,'ml');
  assert.equal(readQuery(q.toString()).living,undefined);
  assert.equal(readQuery(runQuery({...request,stage23:'base'})).stage23,'base');
  assert.equal(readQuery(runQuery({...request,stage23:'ml'})).stage23,'ml');
  assert.throws(()=>readQuery(q.toString()+'&stage23=typo'));
  assert.throws(()=>runQuery({...request,stage23:'base',living:'front'}));
  assert.equal(SEEDS3,4);
  assert.deepEqual([...OK],['calib','reach','south','ent']);
});

test('생성기를 직접 실행해도 기본값은 조건 없는 M0이고 base를 선택할 수 있다',async()=>{
  for(const method of [undefined,'ml','base'] as const){
    const jobs:any[]=[];
    class FakeWorker {
      onmessage!: (event:any)=>void;
      terminate(){}
      postMessage(msg:any){
        jobs.push(msg);
        const result=msg.kind==='stage1'?{graphs:[{energy:0,types:['거실'],edges:[]}]}:null;
        this.onmessage({data:{type:'done',result}});
      }
    }
    await runFree({...request,stage23:method},{
      makeWorker:()=>new FakeWorker() as unknown as Worker,emit:()=>{},base:'/',det:true,
    });
    const second=jobs.filter(m=>m.kind!=='stage1');
    assert.ok(second.length>0);
    for(const m of second){
      assert.equal(m.kind,method==='base'?'stage2':'ml2');
      assert.ok(!('living' in m));
    }
  }
});

test('실별 크기 하한, 출입 없는 공간의 벽 간선과 목표 비율을 전달한다',async()=>{
  const c=freeCase(request,STAGE1_DATA);
  const r=await stage1(c,0,STAGE1_DATA,()=>({graphs:[{energy:0,edges:[[0,1]]}]}));
  const g=r.graphs[0],voidId=g.types.indexOf('출입없음');
  assert.ok(voidId>0);
  for(const [i,t]of g.types.entries()){
    if(t==='출입없음')continue;
    const floor=t==='거실'?STAGE1_DATA.areaFloorRaster.livingP5:
      t==='기타'?STAGE1_DATA.areaFloorRaster.etcP5:STAGE1_DATA.roomSizeBounds.bounds[t].areaP5;
    assert.equal(g.rooms[i].lo,Math.ceil(floor/.09-1e-9));
    assert.ok(g.rooms[i].compact>0);
  }
  const joined=dualEdges(g.types,g.edges,r.noAccess);
  assert.equal(joined.length,g.edges.length+1);
  assert.ok(joined.at(-1)!.includes(voidId));
  assert.equal(g.edges.length,1);
  const shares=target_shares_na(r.key,g.types,SA3_DATA.shares,r.noAccess.share);
  assert.equal(shares[voidId],r.noAccess.share);
  assert.ok(Math.abs(shares.reduce((s,v)=>s+v,0)-1)<1e-12);
});

test('합친 구간과 상위 집계를 같은 기준으로 읽는다',()=>{
  const {areas,cal}=SA3_DATA;
  assert.equal(cal.tau.기타,cal.tau.거실);
  assert.equal(cal.limit.split,0);
  assert.equal(cal.limit.ext,0);
  assert.ok(areas.거실['<52'].p5>0);
  assert.ok(areas.거실['≥125'].p95>areas.거실['≥125'].p5);
  const pooled={'*':{'침실':[.4,.2],'거실':[.4]}};
  const s=target_shares_na('example',['안방','침실','거실'],pooled,null);
  assert.deepEqual(s,[.4,.2,.4]);
});

test('세 실의 직교 쌍대 배치를 구하고 같은 시드의 칸 탐색과 위반 합을 대조한다',async()=>{
  const nx=18,ny=14,cells=Array(nx*ny).fill(1),types=['거실','현관','주방'];
  const edges=[[0,1],[0,2]],rooms=types.map(()=>({lo:1}));
  const g={nx,ny,cells,key:'example',band:'<52',graphs:[{energy:0,types,edges,rooms}]};
  const layout:any=await runStage2(g,STAGE2_DATA,wasmSolver,{det:true,cap:1,solveTl:1});
  assert.equal(layout.pass,true);
  assert.equal(layout.lab.length,nx*ny);
  assert.ok(connected(layout.lab,nx,ny,types.length));
  assert.ok(reach_ok(layout.lab,nx,ny,types,edges));
  const input=prepare(layout,g,1,SA3_DATA,{steps:3000,reheats:0});
  assert.deepEqual(input.kk,types.map(width_cells));
  assert.deepEqual(input.lo,bounds(types,g.band,SA3_DATA.areas).lo);
  const a=refine(JSON.stringify(input)),b=refine(JSON.stringify(input));
  assert.equal(a,b);
  const output=JSON.parse(a);
  assert.equal(output.error,undefined);
  const result=finish(output.lab,input,SA3_DATA);
  assert.equal(result.viol,output.viol);
  assert.equal(result.fin.conn,true);
  for(const k of OK)assert.equal(typeof result.fin[k],'boolean');
});

test('두 칸만 공유한 벽은 기본 문 후보에서 빠지고 세 칸부터 허용된다',()=>{
  for(const ny of [2,3]){
    const lab=Array.from({length:ny*2},(_,i)=>i%2);
    assert.deepEqual(doorCandidates({lab,nx:2,ny}),ny===2?[]:[[0,1]]);
  }
});

test('출입 없는 실은 도달과 모양 점검에서 제외된다',()=>{
  const nx=6,ny=6,types=['현관','거실','출입없음','화장실'];
  const lab=Array.from({length:nx*ny},(_,i)=>i<12?0:i<24?1:i%6<3?3:2);
  const o=cellOpenings({lab,nx,ny,types,doors:[[0,1],[1,3],[1,2]]});
  assert.ok(!o.openings.some((x:any)=>x.to===2||x.from===2));
  assert.deepEqual(o.unreachable,[]);
  assert.equal(checks(lab,nx,ny,types,'79–92',{})?.rooms.length,3);
});

test('사이트 검사는 3단계 결과, 방식, 문 일치와 최종 점검을 구분한다',()=>{
  const step=0,edges=[[0,1]],lab=[0,1],types=['거실','현관'];
  const events=[{t:'s1',step,graphs:1},{t:'s2done',step,lab},{t:'s3seed',step,seed:1,ok:false}];
  const fin={calib:false,reach:true,south:true,ent:true};
  const end={t:'end',ok:false,plan:{status:'sa',compStep:0,types,edges,fin,seed:1},drawn:{lab,nx:2,ny:1,edges}};
  assert.deepEqual(inspectSite([...events,end],true,'base'),{valid:true,pass:false});
  assert.equal(inspectSite([...events,end],true,'ml').valid,false);
  assert.equal(inspectSite([...events,end],false,'base').valid,false);
  assert.equal(inspectSite([...events,{...end,ok:true}],true,'base').valid,false);
  assert.equal(inspectSite([...events,{...end,drawn:{...end.drawn,edges:[]}}],true,'base').valid,false);
});
