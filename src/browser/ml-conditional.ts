// 거실의 N4만 나머지 실의 직사각형 비율에 조건화한다.
// CP-SAT는 배정 슬롯이 바뀔 때, SA는 칸을 옮길 때마다 같은 행을 다시 선택한다.
import raw from '../../data/ml-shape.json' with {type:'json'};
import {unpack,percentileOf} from './distributions.ts';
import {values,lookup, valueInput, valueProfile, valueScore, type ValueRow} from './ml-value.ts';
import {measure, milli, type Layout} from './ml-score.ts';

const rows:ValueRow[]=raw.rows.map(unpack);
const base:ValueRow=values.rooms.거실.cost[3];
const corner=(row:ValueRow,n:number)=>lookup(row,(n-4)/2);
export function livingCondition(types:string[]){
  const living=types.indexOf('거실');
  const others=types.flatMap((t,i)=>['거실','기타','출입없음'].includes(t)?[]:[i]);
  if(living<0 || types.lastIndexOf('거실')!==living || !others.length)return null;
  const by_count=Array.from({length:others.length+1},(_,n)=>{
    const i=raw.cuts.findIndex(c=>n/others.length<=c);
    return i<0?raw.cuts.length:i;
  });
  return {living,others,by_count, cost:(count:number,n:number)=>corner(rows[by_count[count]],n)};
}

export function conditionalScore(g:Layout,cells:number[]){
  const v=valueScore(g,cells);
  const info=livingCondition(g.types);
  if(!info)return v;
  const {rooms}=measure(g,g.types.length);
  const n=rooms[info.living].corners;
  const rect=info.others.filter(i=>rooms[i].corners===4).length;
  const row=rows[info.by_count[rect]];
  const from=corner(base,n),to=corner(row,n);
  const nats=v.nats-from+to;
  const excess=v.excess+((to-row.minimum)-(from-base.minimum))/g.types.length;
  const abs=(x:number)=>Math.abs(milli(x)/1000-x);
  return {...v,nats,excess,percentile:percentileOf(excess,raw.scoreBands),
    milli:v.milli-milli(from)+milli(to),absRoundSum:v.absRoundSum-abs(from)+abs(to)};
}

export const conditionalProfile={...valueProfile,condition:livingCondition,score:conditionalScore};

export function conditionalInput(g:Layout,cells:number[],seed:number){
  const job=valueInput(g,cells,seed);
  const info=livingCondition(g.types);
  if(!info)return job;
  const {living,others,by_count}=info;
  const len=job.rooms[living].corners.length;
  const costs=rows.map(row=>Array.from({length:len},(_,i)=>lookup(row,i)));
  return {...job,conditional:{living,others,by_count,costs}};
}
