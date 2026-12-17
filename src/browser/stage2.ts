import { Graph, checkPlanarity, facesOf } from './planar.ts';
import { prepare } from './stage2-prep.ts';
import { buildModel, SITE_FLAGS } from './stage2-model.ts';
import type { ModelFlags } from './stage2-model.ts';
import type { CpModelProto } from 'cp-sat-wasm';
import { SHORT_P5, entrance_ext_run, fill_thin, pyRound, reach_ok, size_ok, south_front, target_shares_na } from './checks.ts';
import type { ShareTable } from './checks.ts';
import { NO_ACCESS } from '../core/no-access.js';

const HAB = new Set(['거실', '침실', '안방', '주방']);
export const SHORT = SHORT_P5;
// 면적 하한의 0.5배, 남향 점수 계수, 거실 접면 10%와 현관 4칸은 설계값(실측 근거 없음).
const LOF = 0.5;
const SOUTHW = 200000;

export interface SolveOut {
  status: string; // OPTIMAL | FEASIBLE | INFEASIBLE | UNKNOWN | MODEL_INVALID
  values: number[] | null;
  objective: number;
  dtime?: number; // CP-SAT 결정적 시간
}
export type Solver = (proto: CpModelProto, timeLimit: number, det?: boolean) => Promise<SolveOut>;

export interface Stage2Data {
  aspect: Record<string, number>; // room-size-bounds.json aspectP95
  areaP95: Record<string, number>;
  shares: ShareTable; // data/target-shares.json
}
export interface CaseGraphs {
  nx: number;
  ny: number;
  cells: number[];
  key: string;
  band: string;
  graphs: { energy: number; types: string[]; edges: number[][]; rooms: { lo: number }[] }[];
  noAccess?: { type: string; share: number; lo: number; hi: number; host: string[] }; // 출입 없는 공간(stage1.ts addNoAccess), 없으면 기존 동작
}

/**
 * 2단계가 쓰는 쌍대 간선 = 문 간선 + (출입 없는 공간이 있으면) 그 공간과 맞붙일 실 하나를 잇는 벽 간선 하나(문 아님).
 * 직교 쌍대는 연결 그래프가 필요해 출입 없는 공간을 잎 노드로 붙인다: 붙일 실 = noAccess.host 순서(실측 AI-Hub 라벨에서
 * 출입 없는 공간과 공유하는 최장 직선 길이를 유형별로 합산한 순서)에서 이 구성에 있는 첫 유형의 첫 실, 없으면 거실.
 * 이 간선은 맞닿음(≥ 0.9 m)만 요구하고 점검·문·3단계에는 넘기지 않는다. 출입 없는 공간이 없으면 문 간선 그대로.
 */
export function dualEdges(types: string[], edges: number[][], na?: CaseGraphs['noAccess']): number[][] {
  const v = types.indexOf(NO_ACCESS);
  if (v < 0) return edges;
  const want = [...(na?.host ?? []), '거실'].find((t) => t !== NO_ACCESS && types.includes(t));
  const h = want ? types.indexOf(want) : 0;
  return [...edges, h < v ? [h, v] : [v, h]];
}
export interface Stage2Opts {
  shortHard?: boolean; // 엄격(짧은 변 절대) / 완화
  cap?: number; // 전체 상한(초)
  solveTl?: number; // 풀이 한 번 상한(초)
  seeds?: number;
  best?: number;
  only?: number[]; // 이 그래프 번호만(묶음 나눔)
  exclude?: number[];
  now?: () => number; // 초
  onTry?: (info: { graph: number; cfg: unknown[]; status: string; tries: number; sec: number }) => void;
  stop?: () => boolean; // 바깥에서 멈춤(다른 묶음이 그림)
  det?: boolean; // 결정적 실험 모드: cap·solveTl을 CP-SAT 결정적 시간으로 재고 벽시계(now)는 쓰지 않는다
}

export function w1Ok(types: string[], edges: number[][]): boolean {
  const n = types.length, G = new Graph();
  G.addNodesFrom(Array.from({ length: n + 1 }, (_, i) => i));
  G.addEdgesFrom(edges.map(([a, b]) => [a, b] as [number, number]));
  G.addEdgesFrom(types.map((t, i) => i).filter((i) => HAB.has(types[i]) || types[i] === '현관').map((i) => [n, i] as [number, number]));
  return checkPlanarity(G)[0];
}

export function southReady(types: string[], edges: number[][]): boolean {
  const G = new Graph();
  G.addNodesFrom(types.map((_, i) => i));
  G.addEdgesFrom(edges.map(([a, b]) => [a, b] as [number, number]));
  const [, emb] = checkPlanarity(G);
  const need = ['거실', '안방', '현관'].filter((t) => types.includes(t)).map((t) => types.indexOf(t));
  return facesOf(emb!).some((f) => need.every((x) => f.includes(x)));
}

/** 설정 하나의 배치를 구한다. 반환 칸 도면이 있으면 lab·obj·pen·box. */
export async function solveOnce(
  T: string[], E: number[][], gd: CaseGraphs, lo: number[], tgt: number[], cfg: { seed: number; oc: number; flip: boolean; sh: number; rd: number },
  data: Stage2Data, solver: Solver, timeLimit: number, flags: ModelFlags, det = false,
) {
  const P = prepare(T, E, gd.nx, gd.ny, gd.cells, { outerChoice: cfg.oc, flip: cfg.flip, offsetShift: cfg.sh }, cfg.seed);
  const quad = new Set(Object.values(P.EXT));
  const B = buildModel({
    types: T, edges: E, nx: gd.nx, ny: gd.ny, lo, tgt, relDir: cfg.rd, dbg: ['gen', 'hub', 'nonon'], aspect: data.aspect, short: SHORT,
    nodes: P.H.nodes(), hEdges: P.H.edges(), nbrs: new Map(P.H.nodes().map((v) => [v, P.H.neighbors(v)])), owner: P.owner, ext: P.EXT, notch: P.notch,
    cw: new Map(P.H.nodes().filter((v) => !quad.has(v)).map((v) => [v, P.emb.neighborsCwOrder(v)])), areaP95: data.areaP95, flags,
  });
  let r: SolveOut;
  try {
    r = await solver(B.model.proto(), timeLimit, det);
  } catch (e) {
    // 풀이기(WASM) 자체 오류는 열거 범위 밖과 달리 건너뛰지 않고 드러낸다(파이썬 판에는 없는 실패 경로).
    throw Object.assign(new Error(`CP-SAT 풀이 오류: ${(e as Error)?.message ?? e}`), { solverError: true });
  }
  const out: { status: string; dtime: number; lab?: number[]; obj?: number; pen?: number; box?: number[][] } = { status: r.status, dtime: r.dtime ?? 0 };
  if ((r.status === 'OPTIMAL' || r.status === 'FEASIBLE') && r.values) {
    const val = (v: { i: number }) => r.values![v.i];
    const { nx, ny } = gd;
    const labv = new Array(nx * ny).fill(-1);
    for (const v of B.parts) {
      const o = P.owner[v];
      if (typeof o === 'number' && o >= 0) {
        const [x0, y0, x1, y1] = B.rect.get(v)!.map(val);
        for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) if (P.cells[j * nx + i]) labv[j * nx + i] = o;
      }
    }
    out.pen = flags.aspw * B.aspPen.reduce((s, v) => s + val(v), 0) + flags.shw * 100 * B.shortPen.reduce((s, v) => s + val(v), 0);
    out.obj = Math.trunc(r.objective);
    out.lab = fill_thin(labv, nx, ny, gd.cells);
    out.box = B.parts.filter((v) => typeof P.owner[v] === 'number').map((v) => [...B.rect.get(v)!.map(val), P.owner[v] as number]);
  }
  return out;
}

/** 공동 최저 그래프를 설정 순서대로 그려 처음 BEST개 중 목적값 최소. */
export async function runStage2(gd: CaseGraphs, data: Stage2Data, solver: Solver, o: Stage2Opts = {}) {
  const wall = o.now ?? (() => performance.now() / 1000);
  let used = 0; // 결정적 모드에서 지금까지 쓴 결정적 시간
  const now = o.det ? () => used : wall;
  const t0 = now();
  const CAP = o.cap ?? 120, TL = o.solveTl ?? 60, SEEDS = o.seeds ?? 2, BEST = o.best ?? 1;
  const flags: ModelFlags = { ...SITE_FLAGS, shortHard: !!o.shortHard };
  const ex = new Set(o.exclude ?? []);
  const total = gd.cells.reduce((s, v) => s + v, 0);
  const ALL = gd.graphs.map((g, i) => ({ ...g, _i: i }));
  const E0 = ALL[0]?.energy ?? 0;
  let G = ALL.filter((g) => g.energy <= E0 + 1e-6 && (!o.only || o.only.includes(g._i)));
  const DE = (g: { types: string[]; edges: number[][] }) => dualEdges(g.types, g.edges, gd.noAccess);
  const out: Record<string, unknown> = { nx: gd.nx, ny: gd.ny, key: gd.key, band: gd.band, pass: false, tries: 0, w1Graphs: G.filter((g) => w1Ok(g.types, DE(g))).length };
  G = G.filter((g) => w1Ok(g.types, DE(g)));
  const sr = new Map(G.map((g) => [g._i, southReady(g.types, DE(g)) ? 0 : 1]));
  G = G.slice().sort((a, b) => sr.get(a._i)! - sr.get(b._i)!);
  out.graphsTried = G.length;
  const base: [number, number, boolean, number, number][] = [];
  for (let seed = 0; seed < SEEDS; seed++) for (let oc = 0; oc < 3; oc++) for (const flip of [false, true]) base.push([seed, oc, flip, 0, 1]);
  const bset = new Set(base.map((c) => c.join(',')));
  const ext: typeof base = [];
  for (let oc = 0; oc < 16; oc++) for (let sh = 0; sh < 32; sh++) for (const flip of [false, true]) for (let seed = 0; seed < SEEDS; seed++) {
    const c: [number, number, boolean, number, number] = [seed, oc, flip, sh, 1];
    if (!bset.has(c.join(','))) ext.push(c);
  }
  const found: Record<string, any>[] = [];
  let rej: Record<string, any> | null = null; // 점검을 못 넘은 배치 중 위반이 가장 적은 것
  const done = new Set<number>();
  let tries = 0;
  const over = () => now() - t0 > CAP || (o.stop?.() ?? false);
  outer: for (const cfgs of [base, ext])
    for (const g of G) {
      if (found.length >= BEST || over()) break outer;
      if (done.has(g._i) || ex.has(g._i)) continue;
      const T = g.types, E = g.edges, Ed = DE(g); // E = 문 간선(점검·출력), Ed = 쌍대 간선(풀이)
      const tgt = target_shares_na(gd.key, T, data.shares, gd.noAccess?.share).map((s) => pyRound(s * total));
      const lo = g.rooms.map((r) => Math.ceil(LOF * r.lo - 1e-9));
      const outOf = new Set<string>();
      for (const [seed, oc, flip, sh, rd] of cfgs) {
        if (over()) break;
        if (outOf.has(`${oc}`) || outOf.has(`${oc},${flip},${sh}`)) continue;
        tries++;
        const ts = now();
        let r;
        try {
          // 풀이 한 번 상한 = min(SOLVE_TL, 남은 전체 상한): 총 시간 배분(budget.ts)을 넘지 않게(파이썬 판은 상한 직전 풀이가 SOLVE_TL만큼 넘을 수 있음)
          r = await solveOnce(T, Ed, gd, lo, tgt, { seed, oc, flip, sh, rd }, data, solver, Math.max(1, Math.min(TL, CAP - (now() - t0))), flags, !!o.det);
          used += r.dtime;
        } catch (e) {
          if ((e as { solverError?: boolean }).solverError) throw e;
          const msg = String((e as Error).message ?? e);
          outOf.add(msg.includes('바깥 면') ? `${oc}` : `${oc},${flip},${sh}`);
          tries--;
          continue;
        }
        o.onTry?.({ graph: g._i, cfg: [seed, oc, flip, sh, rd], status: r.status, tries, sec: now() - ts });
        if (!r.lab) continue;
        const lab = r.lab, { nx, ny } = gd;
        // 점검 넷(현관 외벽·실 크기·문 자리·거실 남향). 하나라도 못 넘으면 이 배치는 통과가 아니지만,
        // 끝까지 통과가 없을 때 보여 줄 대안(fallback)으로 위반이 가장 적은 것 하나를 남긴다.
        const fails: string[] = [];
        if ((entrance_ext_run(lab, nx, ny, T) ?? 0) < 4) fails.push('ent');
        if (!size_ok(lab, nx, ny, T, lo, !!o.shortHard)) fails.push('size');
        if (!reach_ok(lab, nx, ny, T, E)) fails.push('reach');
        const fr = south_front(lab, nx, ny, T.length);
        if (fr[T.indexOf('거실')] < 0.1) fails.push('south');
        const south = (T.some((t, i) => t === '안방' && fr[i] >= 0.1) ? 0 : 1) + T.reduce((s, t, i) => s + (['화장실', '현관', '드레스룸'].includes(t) ? fr[i] : 0), 0);
        const rec = { graph: g._i, energy: g.energy, energy0: E0, energyGap: Math.round((g.energy - E0) * 1e6) / 1e6, cfg: [seed, oc, flip, sh, rd], types: T, edges: E, lab,
          box: r.box, pen: r.pen, obj: r.obj! + pyRound(SOUTHW * south), south, targets: tgt };
        if (fails.length) {
          if (!rej || fails.length < rej.fails.length || (fails.length === rej.fails.length && rec.obj < rej.obj)) rej = { pass: false, ...rec, fails };
          continue;
        }
        found.push({ pass: true, ...rec });
        done.add(g._i);
        break;
      }
    }
  out.tries = tries;
  if (found.length) Object.assign(out, found.reduce((a, b) => (b.obj < a.obj || (b.obj === a.obj && b.graph < a.graph) ? b : a)));
  else if (rej) out.fallback = rej;
  out.sec = Math.round((now() - t0) * 10) / 10;
  if (o.det) out.dtime = Math.round(used * 1000) / 1000;
  return out;
}
