// 0단계 freeCase → 시도(실 구성 사다리 0, 1)마다: 1단계 Worker → 2단계 공동 최저 후보 4묶음(번갈아 나눔) Worker 동시
// 화면에는 단계마다 사건(FreeEvent)을 보낸다.
import { freeCase } from './stage1.ts';
import { opening } from './checks.ts';
import { prepare, finish } from './sa3-prep.ts';
import { livingStudy } from './ml-study.js';
import { STAGE1_DATA, SA3_DATA } from './free-data.ts';
import { Budget, DEFAULT_BUDGET } from './budget.ts';
import type { BudgetSpec } from './budget.ts';

export const P2 = 4, SOLVE_TL = 60, MAXSTEP = 2, SEEDS3 = 4;
export const OK = ['calib','reach','south','ent'] as const;
/** 결정적 실험 모드의 2단계 상한: 기본 배분(240초 × 45%)과 같은 수를 CP-SAT 결정적 시간 단위로 쓴다. */
export const DET_S2_CAP = 108;

type Slot<T> = { done: boolean; v: T | null };
/** 번호 순서로 정하기: 앞 번호가 모두 끝났고 처음 ok인 번호, 아직 앞 번호가 돌고 있으면 'wait', 모두 끝났는데 없으면 'none'.
 *  결과는 0번부터 순서대로 돌렸을 때와 같고 끝나는 순서와 무관하다. */
export function firstInOrder<T>(slots: Slot<T>[], ok: (v: T | null) => boolean): number | 'wait' | 'none' {
  for (let i = 0; i < slots.length; i++) {
    if (!slots[i].done) return 'wait';
    if (ok(slots[i].v)) return i;
  }
  return 'none';
}
/** 2단계 묶음 결과 중 점검 미통과 배치: 못 넘은 점검 수 → 목적값 → 묶음 번호 순. */
export function pickFallback2(rs: (any | null)[]): any | null {
  let fb: any = null;
  for (const d of rs) {
    const f = d?.fallback;
    if (f && (!fb || f.fails.length < fb.fails.length || (f.fails.length === fb.fails.length && f.obj < fb.obj))) fb = { ...f, tries: d.tries };
  }
  return fb;
}
/** 3단계 시드 결과(시드 순): 통과한 가장 낮은 시드, 없으면 위반 최소(같으면 낮은 시드). */
export function pickSeed3<T extends { ok: boolean; viol: number }>(rs: (T | null)[]): T | null {
  const xs = rs.filter((r): r is T => !!r);
  return xs.find((r) => r.ok) ?? xs.reduce<T | null>((b, r) => (!b || r.viol < b.viol ? r : b), null);
}

export type FreeEvent =
  | { t: 'case'; c: any }
  | { t: 'attempt'; step: number; last: boolean; total: number }
  | { t: 's1'; step: number; full: any; tied: number; sec: number }
  | { t: 's2start'; step: number; cap: number; chunks: number }
  | { t: 's2try'; step: number; tries: number; sec: number }
  | { t: 's2done'; step: number; d2: any | null; sec: number; why?: string; fb?: any | null }
  | { t: 's3start'; step: number; cap: number; seeds: number }
  | { t: 's3seed'; step: number; seed: number; ok: boolean; viol: number; fin: any; sec: number; error?: string }
  | { t: 's3done'; step: number; ok: boolean; sec: number; why: string }
  | { t: 'plan'; plan: any }
  | { t: 'end'; ok: boolean; msg: string; plan: any | null; used: number };

export interface FreeHooks {
  base: string; // 사이트 BASE_URL(끝에 /), public/sa1·sa3가 있는 곳
  makeWorker: () => Worker;
  emit: (e: FreeEvent) => void;
  budget?: BudgetSpec;
  now?: () => number; // 초
  signal?: AbortSignal;
  stage23?: 'ml'|'base';
  living?: string;
  det?: boolean;
}

/** 거실 중 폭 2.4 m 정사각형(8칸)에 안 덮이는 칸 = 복도 표시(그림에만 적용). */
export function corridor(lab: number[], nx: number, ny: number, types: string[]): string | null {
  const r = types.indexOf('거실');
  if (r < 0) return null;
  const m = lab.map((v) => (v === r ? 1 : 0));
  const op = opening(nx, ny, m, 8);
  const tot = m.reduce((a, b) => a + b, 0), kept = op.reduce((a, b) => a + b, 0);
  return kept > 0.3 * tot ? m.map((v, i) => (v && !op[i] ? '1' : '0')).join('') : null;
}

export function planOf(full: any, d2: any, step: number, o: { lab?: number[]; fin?: any; viol?: number; seed?: number; status?: string; fails?: string[] } = {}) {
  const types = d2.types, edges = d2.edges, lab = o.lab ?? d2.lab;
  return { nx: full.nx, ny: full.ny, cells: full.cells, lab, types, edges, key: full.key, band: full.band, compStep: step,
    ...(d2.ml ? { ml: d2.ml } : {}), stage2: { lab: d2.lab, types: d2.types, edges: d2.edges, box: d2.box }, energy: d2.energy, status: o.status ?? 'stage2',
    fin: o.fin ?? null, viol: o.viol ?? null, seed: o.seed ?? null, fails: o.fails ?? null, corr: lab ? corridor(lab, full.nx, full.ny, types) : null };
}

function runWorker(h: FreeHooks, msg: any, onTry?: (t: any) => void): { promise: Promise<any>; stop: () => void } {
  const w = h.makeWorker();
  let stop = () => w.terminate();
  const promise = new Promise<any>((res, rej) => {
    stop = () => { w.terminate(); res(null); };
    w.onmessage = ({ data }) => {
      if (data.type === 'try') onTry?.(data);
      else { w.terminate(); data.type === 'done' ? res(data.result) : rej(new Error(data.error)); }
    };
    w.onerror = (e) => { w.terminate(); rej(new Error(e.message || 'Worker 오류')); };
    w.postMessage(msg);
  });
  h.signal?.addEventListener('abort', stop, { once: true });
  return { promise, stop };
}

/** 2단계: 공동 최저 후보를 묶음 4개로 동시에. 한 묶음이 그리면 나머지를 멈춤. cap(초)을 넘기면 멈춤.
 *  아무 묶음도 통과 배치를 못 내면 fb = 묶음들이 남긴 점검 미통과 배치 중 위반이 가장 적은 것(없으면 null). */
async function stage2(h: FreeHooks, full: any, step: number, cap: number, now: () => number): Promise<{ d2: any | null; why?: string; fb?: any | null }> {
  const G = full.graphs;
  if (!G.length) return { d2: null, why: '1단계 후보 없음' };
  const tied = G.map((g: any, i: number) => [g, i]).filter(([g]: any) => Math.abs(g.energy - G[0].energy) < 1e-6).map(([, i]: any) => i);
  const chunks = Array.from({ length: P2 }, (_, k) => tied.filter((_: number, j: number) => j % P2 === k)).filter((c) => c.length);
  h.emit({ t: 's2start', step, cap, chunks: chunks.length });
  const t0 = now();
  let tries = 0;
  const runs = chunks.map((only) => runWorker(h, { kind: h.stage23==='ml' ? 'ml2' : 'stage2', ...(h.living ? {living:h.living} : {}), full, only, cap, solveTl: SOLVE_TL, det: !!h.det }, () => { tries++; }));
  if (h.det) return stage2Det(h, runs, step, cap, now, t0, () => tries);
  return new Promise((res) => {
    let left = runs.length, errs: string[] = [], fb: any = null;
    const tick = setInterval(() => h.emit({ t: 's2try', step, tries, sec: now() - t0 }), 1000);
    const hard = setTimeout(() => end(null, `상한 ${Math.round(cap)}초`), (cap + 3) * 1000); // Worker 안의 상한 검사가 못 멈춘 경우 대비
    const end = (d2: any, why?: string) => {
      clearInterval(tick); clearTimeout(hard);
      runs.forEach((x) => x.stop());
      res({ d2, why, fb: d2 ? null : fb });
    };
    for (const r of runs)
      r.promise.then(
        (d) => {
          if (d?.pass) return end(d);
          const f = d?.fallback;
          if (f && (!fb || f.fails.length < fb.fails.length || (f.fails.length === fb.fails.length && f.obj < fb.obj))) fb = { ...f, tries: d.tries };
          if (!--left) end(null, errs.length ? errs.join('; ') : `상한 ${Math.round(cap)}초 안에 통과 배치를 못 그림`);
        },
        (e) => { errs.push(e.message); if (!--left) end(null, errs.join('; ')); },
      );
  });
}

/** 결정적 모드 2단계: 묶음을 모두 동시에 돌리되 결과는 번호 순서로 고른다(벽시계 상한 없음, 상한은 Worker 안의 결정적 시간).
 *  묶음 k가 통과하면 k보다 뒤 묶음은 이길 수 없으니 멈추고, 앞 묶음이 끝나기를 기다린다. */
function stage2Det(h: FreeHooks, runs: { promise: Promise<any>; stop: () => void }[], step: number, cap: number, now: () => number, t0: number, tries: () => number)
  : Promise<{ d2: any | null; why?: string; fb?: any | null }> {
  const slots: Slot<any>[] = runs.map(() => ({ done: false, v: null }));
  const errs: string[] = [];
  return new Promise((res) => {
    let over = false;
    const tick = setInterval(() => h.emit({ t: 's2try', step, tries: tries(), sec: now() - t0 }), 1000);
    const check = () => {
      if (over) return;
      const k = firstInOrder(slots, (v) => !!v?.pass);
      if (k === 'wait') return;
      over = true; clearInterval(tick);
      runs.forEach((x) => x.stop());
      if (k === 'none') res({ d2: null, why: errs.length ? errs.join('; ') : `결정적 상한 ${cap} 안에 통과 배치를 못 그림`, fb: pickFallback2(slots.map((x) => x.v)) });
      else res({ d2: slots[k].v, fb: null });
    };
    runs.forEach((r, i) => r.promise.then(
      (d) => {
        slots[i] = { done: true, v: d };
        if (d?.pass) runs.forEach((x, j) => { if (j > i && !slots[j].done) { slots[j] = { done: true, v: null }; x.stop(); } });
        check();
      },
      (e) => { errs.push(e.message); slots[i] = { done: true, v: null }; check(); },
    ));
  });
}

// ML은 모든 이동에서 물리 조건을 지키므로 첫 시드가 통과한다. 결정적 모드의 시드 순서를 유지한다.
async function stage3ML(h: FreeHooks, full: any, d2: any, step: number, cap: number, now: () => number) {
  const seed = 1, start = now();
  h.emit({ t: 's3start', step, cap, seeds: 1 });
  const { nx, ny, band, cells } = full;
  const { types, edges, lab } = d2;
  const run = runWorker(h, { kind: 'ml3', ...(h.living ? {living:h.living} : {}), base: h.base, layout: { nx, ny, band, lab, types, edges },
    cells, seed, initial: d2.ml.nats });
  const timer = h.det ? undefined : setTimeout(run.stop, cap * 1000);
  try {
    const r = await run.promise;
    if (r) h.emit({ t: 's3seed', step, seed, ok: r.fin.ok, viol: 0, fin: r.fin, sec: now() - start });
    h.emit({ t: 's3done', step, ok: !!r?.fin.ok, sec: now() - start, why: r ? '탐색 완료' : '시간 상한' });
    if (!r) return null;
    return { ok: r.fin.ok, viol: 0, plan: planOf(full, d2, step, { lab: r.lab, fin: r.fin, viol: 0, seed, status: 'pass' }) };
  } finally {
    clearTimeout(timer);
  }
}

/** 3단계: 시드 4개 동시. 통과하면 나머지를 멈춤. cap(초)을 넘기면 돌던 시드를 멈춤(결과 없음). 반환 이 시도의 최선. */
function stage3(h: FreeHooks, full: any, d2: any, step: number, cap: number, now: () => number): Promise<{ ok: boolean; viol: number; plan: any } | null> {
  if (d2.ml) return stage3ML(h, full, d2, step, cap, now);
  const inp = prepare(d2, full, 0, SA3_DATA);
  // 결정적 모드는 코어 수와 무관하게 시드 SEEDS3개(다른 컴퓨터에서도 같은 시드 집합)
  const n = h.det ? SEEDS3 : Math.min(SEEDS3, Math.max(1, (navigator.hardwareConcurrency || 4) - 1));
  h.emit({ t: 's3start', step, cap, seeds: n });
  const t0 = now();
  let best: { ok: boolean; viol: number; plan: any } | null = null, done = false;
  const slots: Slot<{ ok: boolean; viol: number; plan: any }>[] = Array.from({ length: n }, () => ({ done: false, v: null }));
  return new Promise((res) => {
    const ws = new Map<number, Worker>();
    const end = (why: string) => {
      if (done) return;
      done = true; clearTimeout(timer);
      for (const w of ws.values()) w.terminate();
      h.emit({ t: 's3done', step, ok: !!best?.ok, sec: now() - t0, why: ws.size ? `${why}: 돌던 시드 ${[...ws.keys()].join(', ')} 멈춤` : why });
      res(best);
    };
    // 결정적 모드: 벽시계 상한 없음(SA 걸음 수가 고정), 결과는 시드 번호 순서로 고른다
    const timer = h.det ? undefined : setTimeout(() => end(`상한 ${Math.round(cap)}초`), cap * 1000);
    const settle = (seed: number, r: { ok: boolean; viol: number; plan: any } | null) => {
      slots[seed - 1] = { done: true, v: r };
      if (r?.ok) for (const [s2, w] of ws) if (s2 > seed) { ws.delete(s2); w.terminate(); slots[s2 - 1] = { done: true, v: null }; }
      const k = firstInOrder(slots, (v) => !!v?.ok);
      if (k === 'wait') return;
      best = k === 'none' ? pickSeed3(slots.map((x) => x.v)) : slots[k].v;
      end(k === 'none' ? '시드 모두 끝' : '통과');
    };
    h.signal?.addEventListener('abort', () => end('멈춤'), { once: true });
    for (let seed = 1; seed <= n; seed++) {
      const w = new Worker(new URL(`${h.base}sa3/worker.js`, location.href), { type: 'module' });
      ws.set(seed, w);
      w.onmessage = ({ data }) => {
        ws.delete(seed); w.terminate();
        if (done) return;
        if (data.error) { h.emit({ t: 's3seed', step, seed, ok: false, viol: NaN, fin: null, sec: now() - t0, error: data.error }); if (h.det) return settle(seed, null); }
        else {
          const r = finish(data.lab, inp, SA3_DATA);
          const ok = OK.every((k) => (r.fin as any)[k]);
          h.emit({ t: 's3seed', step, seed, ok, viol: r.viol, fin: r.fin, sec: data.sec });
          if (h.det) return settle(seed, { ok, viol: r.viol, plan: planOf(full, d2, step, { lab: data.lab, fin: r.fin, viol: r.viol, seed, status: ok ? 'pass' : 'sa' }) });
          if (!best || (ok && !best.ok) || (ok === best.ok && r.viol < best.viol)) {
            best = { ok, viol: r.viol, plan: planOf(full, d2, step, { lab: data.lab, fin: r.fin, viol: r.viol, seed, status: ok ? 'pass' : 'sa' }) };
          }
          if (ok) return end('통과');
        }
        if (!ws.size) end('시드 모두 끝');
      };
      w.onerror = (e) => {
        ws.delete(seed);
        h.emit({ t: 's3seed', step, seed, ok: false, viol: NaN, fin: null, sec: now() - t0, error: e.message || 'Worker 오류' });
        if (h.det) return settle(seed, null);
        if (!ws.size) end('시드 모두 끝');
      };
      w.postMessage({ input: inp, seed });
    }
  });
}

type Res = { ok: boolean; viol: number; plan: any };
const rank = (r: Res): [number, number] => {
  const s = r.plan.status;
  return r.ok ? [0, r.viol] : s === 'sa' ? [1, r.viol] : s === 'stage2' ? [2, 0] : s === 'stage2fb' ? [3, r.plan.fails?.length ?? 9] : [4, 0];
};
export const better = (a: Res | null, b: Res | null) => {
  if (!a) return b;
  if (!b) return a;
  const [x, y] = [rank(a), rank(b)];
  return y[0] < x[0] || (y[0] === x[0] && y[1] < x[1]) ? b : a;
};

export async function runFree(req: { poly: number[][]; area: number; south: string; seed: number; stage23?: 'base'|'ml'; living?: string }, h: FreeHooks): Promise<void> {
  const now = h.now ?? (() => performance.now() / 1000);
  const spec = h.budget ?? DEFAULT_BUDGET, T0 = now();
  const c = freeCase(req, STAGE1_DATA);
  const stage23=h.stage23 ?? req.stage23 ?? 'ml';
  if (stage23!=='ml' && stage23!=='base') throw new Error('배치 방식은 base 또는 ml이어야 합니다.');
  const study=livingStudy(h.living ?? req.living,stage23);
  h={...h,stage23,living:study?.name};
  h.emit({ t: 'case', c });
  let best: Res | null = null, graphOnly: any = null;
  const finishWith = (msg: string) => h.emit({ t: 'end', ok: !!best?.ok, msg, plan: best?.plan ?? null, used: now() - T0 });
  for (let step = 0; step < MAXSTEP; step++) {
    const B = new Budget(spec, now); // 시도마다 총 시간을 새로
    h.emit({ t: 'attempt', step, last: step + 1 >= MAXSTEP, total: spec.total });
    let t = now();
    const full = await runWorker(h, { kind: 'stage1', base: h.base, caseObj: c, step }).promise;
    if (h.signal?.aborted || !full) return;
    const G = full.graphs;
    h.emit({ t: 's1', step, full, tied: G.length ? G.filter((g: any) => Math.abs(g.energy - G[0].energy) < 1e-6).length : 0, sec: now() - t });
    if (!G.length) continue; // 사다리에 이 단계가 없음
    graphOnly ??= { nx: full.nx, ny: full.ny, cells: full.cells, lab: null, types: G[0].types, edges: G[0].edges, key: full.key, band: full.band, compStep: step,
      energy: G[0].energy, status: 'graph', fin: null, viol: null, seed: null, fails: null, corr: null };
    t = now();
    const { d2: pass2, why, fb } = await stage2(h, full, step, h.det ? DET_S2_CAP : B.stage2Cap(), now);
    if (h.signal?.aborted) return;
    h.emit({ t: 's2done', step, d2: pass2, sec: now() - t, why, fb });
    const d2 = pass2 ?? fb; // 통과 배치가 없으면 점검 미통과 배치라도 3단계로 다듬어 본다
    if (!d2) continue;
    const p2 = pass2 ? planOf(full, d2, step) : planOf(full, d2, step, { status: 'stage2fb', fails: fb.fails });
    const nb2 = better(best, { ok: false, viol: Infinity, plan: p2 });
    if (nb2 !== best) { best = nb2; h.emit({ t: 'plan', plan: p2 }); }
    const r3 = await stage3(h, full, d2, step, B.stage3Cap(), now);
    if (h.signal?.aborted) return;
    const nb = better(best, r3);
    if (nb !== best) { best = nb; h.emit({ t: 'plan', plan: best!.plan }); }
    if (best!.ok) return finishWith('모든 점검 통과');
  }
  if (!best && graphOnly) best = { ok: false, viol: Infinity, plan: graphOnly };
  const MSG: Record<string, string> = {
    sa: '시간 안의 최선',
    stage2: '시간 안의 최선(2단계 도면)',
    stage2fb: '시간 안의 최선(2단계 배치)',
    graph: '배치를 그리지 못해 1단계 접근 그래프(access graph)만 표시',
  };
  finishWith(best ? MSG[best.plan.status] : '이 외곽은 시간 안에 그리지 못했습니다. 외곽이나 면적을 바꿔 보세요.');
}
