// 최대우도 배치. 외곽에 딱 맞는 연결 영역들을 먼저 열거한다. CP-SAT가 분할과 방의 순열을 함께 결정한다.
import { Model, sum } from './cpmodel.ts';
import { PyRandom } from './pyrandom.ts';
import type { CaseGraphs, Solver, Stage2Opts } from './stage2.ts';
import { exterior, measure, milli, reachable, sumCosts } from './ml-score.ts';
import { valueProfile } from './ml-value.ts';

type Profile = typeof valueProfile & {
  condition?: (types:string[])=>{living:number;others:number[];cost:(count:number,n:number)=>number}|null;
};
type Front=(gd:CaseGraphs,g:Graph,rng:PyRandom)=>Partition|null;
type PrepareLiving=(gd:CaseGraphs,g:Graph,p:Partition)=>Partition;
type Graph = CaseGraphs['graphs'][number];
type Partition = ReturnType<typeof measure> & { lab: number[] };

// 접근 그래프의 중심에서 먼 실부터 남은 칸의 경계에서 연결된 조각을 떼어 낸다.
// 초기 제안 길이만 학습 면적에서 추정한다. 실제 채점은 자른 뒤 칸으로 한다.
export function proposal(gd: CaseGraphs, g: Graph, rng: PyRandom, profile: Profile, shape=false): Partition | null {
  const { nx, ny, cells, band } = gd, { types, edges } = g, n = types.length, total = sumCosts(cells);
  const root = types.indexOf('거실');
  if (root < 0) return null;
  const adj = types.map(() => [] as number[]);
  for (const [a,b] of edges) { adj[a].push(b); adj[b].push(a); }
  const depth = types.map(() => -1);
  const queue = [root]; depth[root] = 0;
  for (const i of queue) for (const j of adj[i]) if (depth[j] === -1) {
    depth[j] = depth[i] + 1; queue.push(j);
  }
  const order = types.map((_, i) => i).filter(i => i !== root);
  rng.shuffle(order);
  order.sort((a,b) => depth[b] - depth[a]);
  let lab = cells.map(v => v ? root : -1);
  const done = new Set<number>();
  const neighbors = cells.map((_, i) => [i - nx, i + nx, i % nx ? i - 1 : -1, (i + 1) % nx ? i + 1 : -1]);
  const outside = neighbors.map(js => js.some(j => !cells[j]));
  const unit = () => rng.genrandUint32() / 4294967296;
  let last: Partition | null = null;
  for (const r of order) {
    const t = types[r], children = adj[r].filter(j => done.has(j));
    const anchors: number[] = [], wall: number[] = [];
    for (let i = 0; i < lab.length; i++) if (lab[i] === root) {
      if (children.length && !neighbors[i].some(j => lab[j] === children[0])) continue;
      if (outside[i]) wall.push(i);
      if (children.length || neighbors[i].some(j => lab[j] !== root)) anchors.push(i);
    }
    if (!anchors.length) return null;
    const ref = profile.reference(t, band, total);
    let best = Infinity;
    last = null;
    for (let k = 0; k < 32; k++) {
      const pool = wall.length && exterior(t) ? wall : anchors;
      const p = pool[rng.randrange(pool.length)], x = p % nx, y = Math.floor(p / nx);
      const a = ref * Math.exp(unit() - 0.5);
      const width = Math.max(1, Math.round(Math.sqrt(a) * Math.exp(unit() - 0.5)));
      const height = Math.max(1, Math.round(a / width));
      const off = (len: number) => [0, len - 1, rng.randrange(len)][rng.randrange(3)];
      const x0 = Math.min(Math.max(0, x - off(width)), Math.max(0, nx - width));
      const y0 = Math.min(Math.max(0, y - off(height)), Math.max(0, ny - height));
      const next = lab.slice();
      // 사각 창과 남은 영역의 교집합 중 기준 칸이 속하는 성분만 떼어 낸다.
      const q = [p]; next[p] = r;
      for (const i of q) for (const j of neighbors[i]) {
        if (next[j] !== root || j % nx < x0 || j % nx >= x0 + width ||
            j < nx * y0 || j >= nx * (y0 + height)) continue;
        next[j] = r; q.push(j);
      }
      const f = measure({ nx, ny, lab: next }, n);
      if (f.rooms[root].comps !== 1 || !f.rooms[root].ext || (exterior(t) && !f.rooms[r].ext)) continue;
      if (children.some(j => !f.contacts[j][r]) || adj[root].some(j => (done.has(j) || j === r) && !f.contacts[j][root])) continue;
      const fixed = adj[r].filter(j => done.has(j) || j === root);
      let cost = sumCosts(profile.roomTerms(t,f.rooms[r],band,total)) +
        sumCosts(fixed.map(j => profile.doorCost(t,types[j],f.contacts[r][j])));
      if (shape) {
        // 임시 거실의 두께·꼭짓점도 절단 후보마다 직접 평가한다. 전체 목적식과 별개의 제안 순서다.
        const living = profile.roomTerms(types[root],f.rooms[root],band,total);
        cost += living[1] + living[3];
      }
      if (cost < best) { best = cost; last = { lab: next, ...f }; }
    }
    if (!last) return null;
    done.add(r); lab = last.lab;
  }
  return last;
}

// 각 실은 한 영역, 모든 영역은 한 실. 영역의 번호는 같은 분할 안에서만 유효하다.
export function placementModel(gd: CaseGraphs, g: Graph, layouts: Partition[], profile: Profile = valueProfile) {
  const { types, edges } = g, n = types.length, total = sumCosts(gd.cells);
  const model = new Model();
  const choice = model.newIntVar(0, layouts.length - 1, 'partition');
  const slots = types.map((_,i) => model.newIntVar(0,n-1,'slot' + i));
  const penalties = [];
  const condition = profile.condition?.(types);
  // 다른 실의 모양은 슬롯 배정에 달려 있다. 원래 배정에서 구한 조건 행을 고정하지 않는다.
  const count = condition && model.newIntVar(0,condition.others.length,'rectangles');
  if(condition && count){
    const indicators=condition.others.map(i=>{
      const flag=model.newBoolVar('rect'+i);
      model.allowed([choice,slots[i],flag],layouts.flatMap(({rooms},k)=>
        rooms.map((r,j)=>[k,j,+(r.corners===4)])));
      return flag;
    });
    model.eq(count,sum(indicators));
  }
  for (const [i,t] of types.entries()) {
    for (let j = 0; j < i; j++) model.ne(slots[i], slots[j]);
    const rows: number[][] = [];
    layouts.forEach(({ rooms }, k) => rooms.forEach((r,j) => {
      if (r.comps !== 1 || (exterior(t) && r.ext <= 0)) return;
      const terms=profile.roomTerms(t,r,gd.band,total).map(milli);
      if(condition && i===condition.living){
        const partial=sumCosts(terms)-terms[3];
        for(let m=0;m<=condition.others.length;m++)
          rows.push([k,j,m,partial+milli(condition.cost(m,r.corners))]);
      } else rows.push([k,j,sumCosts(terms)]);
    }));
    const cost = model.newIntVar(0, Math.max(0,...rows.map(row => row[row.length-1])), 'room' + i);
    model.allowed(condition && count && i===condition.living ? [choice,slots[i],count,cost] : [choice,slots[i],cost], rows);
    penalties.push(cost);
  }
  for (const [a,b] of edges) {
    const lookup = Array.from({length:Math.max(gd.nx,gd.ny)+1},(_,i)=>milli(profile.doorCost(types[a],types[b],i)));
    const rows: number[][] = [];
    layouts.forEach(({ contacts }, k) => contacts.forEach((line,i) => line.forEach((run,j) => {
      if (run >= 1) rows.push([k,i,j,lookup[run]]);
    })));
    const cost = model.newIntVar(0,Math.max(...lookup),'door' + a + '_' + b);
    model.allowed([choice, slots[a], slots[b], cost], rows);
    penalties.push(cost);
  }
  model.minimize(sum(penalties));
  return { model, choice, slots };
}

export async function runMLStage2(gd: CaseGraphs & { rngSeed?: number }, solver: Solver, o: Stage2Opts = {}, profile: Profile = valueProfile, prepare?:PrepareLiving,front?:Front) {
  const { nx, ny, cells, band } = gd, start = performance.now();
  let tries = 0, dtime = 0;
  const elapsed = () => o.det ? dtime : (performance.now() - start)/1000;
  const cap = o.cap ?? 108;
  for (const graph of o.only ?? gd.graphs.map((_, i) => i)) {
    const g = gd.graphs[graph], { types, edges, energy } = g;
    if (Math.abs(energy - gd.graphs[0].energy) > 1e-6 || !reachable(types, edges)) continue;
    const rng = new PyRandom((gd.rngSeed ?? 1) + graph);
    const layouts: Partition[] = [];
    for (let i = 0; i < 48 && layouts.length < 8 && elapsed() < cap; i++) {
      const p = front ? front(gd,g,rng) : proposal(gd,g,rng,profile,!!prepare);
      if (p) layouts.push(prepare ? prepare(gd,g,p) : p);
    }
    const proposed=layouts.length;
    if(front && proposed===0){
      // 1·2단계의 물리적 통과율을 떨어뜨리지 않도록 후보가 없을 때만 기본 분할을 시도하고 기록한다.
      for(let i=0;i<48 && layouts.length<8 && elapsed()<cap;i++){
        const p=proposal(gd,g,rng,profile);
        if(p)layouts.push(p);
      }
    }
    if (!layouts.length || elapsed() >= cap) continue;
    const { model, choice, slots } = placementModel(gd, g, layouts, profile);
    const result = await solver(model.proto(),Math.min(cap - elapsed(), o.solveTl ?? 60),o.det);
    tries++;
    dtime += result.dtime ?? 0;
    o.onTry?.({ graph, cfg: [layouts.length], status: result.status, tries, sec: elapsed() });
    const v = result.values;
    if (!v) continue;
    const selected = v[choice.i], owner = Array(types.length);
    slots.forEach((s,i) => { owner[v[s.i]] = i; });
    const lab = layouts[selected].lab.map(j => j < 0 ? -1 : owner[j]);
    const ml = profile.score({ nx,ny,lab,band,types,edges },cells);
    if (!ml.ok || result.objective !== ml.milli) throw new Error('CP-SAT 배치의 제약 또는 벌점 재검산 실패');
    const living=types.indexOf('거실');
    const audit=prepare||profile.condition||front ? {proposed,livingSlot:v[slots[living].i],
      livingCandidates:layouts.map(p=>[p.rooms[living].sq,p.rooms[living].corners]),
      chosen:selected} : {};
    return { pass: true, nx,ny, types,edges,energy,graph,band,lab,tries,dtime, cfg: [selected, layouts.length],
      obj: result.objective, ml: { ...ml, ...audit, status: result.status, dtime, variables: model.vars.length,
        constraints: model.cons.length, layouts: layouts.length, graph } };
  }
  return { pass: false, tries, dtime };
}
