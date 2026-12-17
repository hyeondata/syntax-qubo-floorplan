// 각 구간 안의 정수 값에 같은 확률을 배정한다. 경계 바깥은 기하 분포다.
type Tail = { mass:number; decay:number };
type Row = { start:number; bins:{end:number;mass:number}[]; upper:Tail; lower?:Tail };
const geometric = ({ mass, decay }:Tail) => [-Math.log(mass * (1-decay)), -Math.log(decay)];

export function unpack(row:Row) {
  let begin = row.start;
  const v:number[] = [];
  for (const { end, mass } of row.bins) {
    if (!(end > begin && mass > 0)) throw new RangeError('잘못된 학습 구간');
    v.push(...Array(end-begin).fill(-Math.log(mass / (end-begin))));
    begin = end;
  }
  const upper = geometric(row.upper), lower = row.lower && geometric(row.lower);
  const minimum = Math.min(...v,upper[0],lower?.[0] ?? Infinity);
  return { start:row.start, v, upper, lower, minimum };
}

export function expandValues(raw:{
  rooms:Record<string,{area:Record<string,{medianM2:number}>;medianFraction:number;cost:Row[]}>;
  doors:Record<string,Row>; unseen:Row
}) {
  const rooms = Object.fromEntries(Object.entries(raw.rooms).map(([key,room]) => [key, {
    area:Object.fromEntries(Object.entries(room.area).map(([band,group]) => [band,group.medianM2 / 0.09])),
    share:room.medianFraction, cost:room.cost.map(unpack),
  }]));
  const doors = Object.fromEntries(Object.entries(raw.doors).map(([key,row])=>[key,unpack(row)]));
  return {rooms,doors,unseen:unpack(raw.unseen)};
}

// 학습 점수 구간의 중간 순위를 5% 단위로 표시한다.
export function percentileOf(x:number,bands:{upper:number|null;rank:number}[]) {
  const b=bands.find(({upper})=>upper===null || x<upper);
  if (!b) throw new RangeError('열린 마지막 구간이 필요합니다');
  return Math.round(100*b.rank);
}
