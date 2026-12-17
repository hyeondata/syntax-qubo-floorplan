// 실 유형별 값 확률. 확률 질량을 단위 값별로 펼친 학습 표와 무한 기하 꼬리를 조회한다.
import raw from '../../data/ml-value.json' with { type: 'json' };
import { expandValues, percentileOf } from './distributions.ts';
import { exterior, inspectLayout, milli, sumCosts, type Layout, type Shape } from './ml-score.ts';

export const values=expandValues(raw);
export type ValueRow = {
  start: number; v: number[]; lower?: number[]; upper: number[]; minimum: number;
};
type RoomRow = { area: Record<string,number>; share: number; cost: ValueRow[] };
const room = (t:string) => (values.rooms as Record<string,RoomRow>)[t];
export const valueDoor = (a:string,b:string) =>
  (values.doors as Record<string,ValueRow>)[[a,b].sort().join('|')] ?? values.unseen;

export function lookup(row:ValueRow, x:number) {
  const i=x-row.start;
  if(i<0) {
    if(!row.lower) throw new RangeError('물리적 최솟값 미만');
    return row.lower[0] + row.lower[1]*(-1-i);
  }
  if(i>=row.v.length) return row.upper[0] + row.upper[1]*(i-row.v.length);
  return row.v[i];
}

const reference = (t:string,band:string,total:number) => room(t).area[band] ?? room(t).share*total;
const logTick = (area:number,ref:number) => Math.floor(10*Math.log(area/ref)+1e-10);
export function valueTerms(t:string,r:Shape,band:string,total:number) {
  const w=r.x1-r.x0+1, h=r.y1-r.y0+1;
  const ticks=[logTick(r.area,reference(t,band,total)),r.sq-1,
    Math.floor(20*Math.max(w,h)/Math.min(w,h))-20,(r.corners-4)/2,r.ext];
  return room(t).cost.map((row,i)=>lookup(row,ticks[i]));
}

const doorCost = (a:string,b:string,k:number) => lookup(valueDoor(a,b),k);
export function valueScore(g:Layout, cells:number[]) {
  const {hard,rooms,runs,totals}=inspectLayout(g,cells);
  const {types,edges,band}=g;
  const rows=types.flatMap(t=>room(t).cost).concat(edges.map(([a,b])=>valueDoor(types[a],types[b])));
  const terms=rooms.flatMap((r,i)=>valueTerms(types[i],r,band,totals))
    .concat(runs.map((k,i)=>lookup(rows[types.length*5+i],k)));
  const nats=sumCosts(terms);
  const excess=(nats-sumCosts(rows.map(r=>r.minimum)))/types.length;
  const percentile=percentileOf(excess,raw.scoreBands);
  return {hard,ok:Object.values(hard).every(Boolean), nats,milli:sumCosts(terms.map(milli)),excess,percentile,runs,
    absRoundSum:sumCosts(terms.map(v=>Math.abs(milli(v)/1000-v)))};
}

export const valueProfile={ reference, roomTerms:valueTerms, doorCost, score:valueScore };

// 실제 격자에서 가능한 범위까지 펼쳐서 Rust로 보낸다. 꼭짓점 수는 칸 수의 4배 이하다.
// 면적 0은 하드 검사에서 먼저 거부한다. N3 경계는 긴 변/짧은 변과 같은 나눗셈으로 만든다.
export function valueInput(g:Layout,cells:number[],seed:number) {
  const n=sumCosts(cells), longest=Math.max(g.nx,g.ny);
  const expand=(row:ValueRow,len:number)=>Array.from({length:len},(_,i)=>lookup(row,i));
  const aspect=Array.from({length:20*(longest-1)},(_,i)=>(21+i)/20);
  return {...g, cells, seed, full_values:true, aspect,
    rooms:g.types.map(t=>{
      const [area,sq,ar,corner,ext]=room(t).cost;
      const ref=reference(t,g.band,n);
      return { area:Array.from({length:n+1},(_,i)=>i?lookup(area,logTick(i,ref)):0),
        sq:expand(sq,Math.min(g.nx,g.ny)),aspect:expand(ar,aspect.length+1),
        corners:expand(corner,2*n-1),ext:expand(ext,longest+1),exterior:exterior(t) };
    }),
    doors:g.edges.map(([a,b])=>expand(valueDoor(g.types[a],g.types[b]),longest+1))};
}
