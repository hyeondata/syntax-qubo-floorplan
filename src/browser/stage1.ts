import { CELL, largest, trim } from '../core/outline-mask.js';
import summary from '../../data/access-summary.json' with {type:'json'};
import type composition from '../../data/composition-table.json';
export type Stage1Data = {compositionTable: typeof composition;
  roomSizeBounds:{bounds:Record<string,{areaP5:number;aspectP95:number}>};
  roomShapeBounds:{bounds:Record<string,{compactP5:number}>};
  areaFloorRaster:{livingP5:number;etcP5:number}
};

const BANDS: [number, string][] = [[52, '<52'], [66, '52–66'], [79, '66–79'], [92, '79–92'], [108, '92–108'], [125, '108–125'], [Infinity, '≥125']];
export const bandOf = (a: number): string => BANDS.find(([hi]) => a < hi)![1];
const ROT: Record<string, number> = { down: 0, right: 1, up: 2, left: 3 };
export function specOf(comp: string, area: number) {
  const [b, baths, dress, multi] = comp.split('|');
  return { area, bedrooms: +b, baths: +baths, dress: dress === 'true', multi: multi === 'true', outdoorUnit: true, balcony: true, prefs: [] };
}

export function polyArea(p: number[][]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length]; s += x0 * y1 - x1 * y0; }
  return Math.abs(s) / 2;
}

function inside(x: number, y: number, pts: number[][]): boolean {
  let r = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) r = !r;
  }
  return r;
}

/** 다각형(원점 기준, m) → 0.3 m 칸 마스크, 칸 면적 합 ≈ area. */
export function gridMask(p: number[][], area: number, A0: number = polyArea(p)) {
  const W = Math.max(...p.map((q) => q[0])), H = Math.max(...p.map((q) => q[1]));
  let s = Math.sqrt(area / A0), m: any = null;
  for (let it = 0; it < 3; it++) {
    const nx = Math.max(4, Math.round((W * s) / CELL)), ny = Math.max(4, Math.round((H * s) / CELL)), cells = new Uint8Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) cells[j * nx + i] = inside(((i + 0.5) * CELL) / s, ((j + 0.5) * CELL) / s, p) ? 1 : 0;
    m = largest(trim({ nx, ny, cells } as any));
    const n = m.cells.reduce((t: number, v: number) => t + v, 0);
    s *= Math.sqrt(area / (n * CELL * CELL));
  }
  return m;
}

/** 벽을 포함한 격자 면적 ÷ 추정 실내 면적. 학습 평면 1,555종의 중앙값. */
export const GRID_RATIO = 1.141;
/** area = 추정 실내 면적(㎡, 벽·발코니·실외기실 제외). 면적대와 실 구성을 정하고, 외곽 격자는 area × GRID_RATIO로 맞춘다. */
export interface FreeInput { poly: number[][]; area: number; south?: string; seed?: number }

/** 자유 외곽 입력 → 1단계 사례 파일. data = { compositionTable }. */
export function freeCase({ poly, area, south = 'down', seed = 1 }: FreeInput, data: Pick<Stage1Data, 'compositionTable'>) {
  if (!Array.isArray(poly) || poly.length < 4) throw new Error('외곽 꼭짓점이 4개 이상 필요합니다');
  if (!(area >= 30 && area <= 200)) throw new Error('추정 실내 면적은 30–200㎡');
  if (!(south in ROT)) throw new Error(`south는 ${Object.keys(ROT).join('|')}`);
  let p = poly.map(([x, y]) => [Number(x), Number(y)]);
  if (p.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) throw new Error('좌표가 숫자가 아닙니다');
  for (let r = 0; r < ROT[south]; r++) p = p.map(([x, y]) => [-y, x]); // (x, y) → (−y, x) = 화면에서 시계 방향 90°
  const x0 = Math.min(...p.map((q) => q[0])), y0 = Math.min(...p.map((q) => q[1]));
  p = p.map(([x, y]) => [x - x0, y - y0]);
  const A0 = polyArea(p);
  if (A0 <= 0) throw new Error('외곽 면적이 0입니다');
  const band = bandOf(area);
  const c = data.compositionTable.areaOnly.find((x: any) => x.band === band);
  if (!c?.default) throw new Error(`면적 구간 ${band}의 실 구성 표가 없습니다`);
  const spec = specOf(c.default, area);
  if (spec.bedrooms < 2 || spec.bedrooms > 4) throw new Error(`면적 구간 ${band}의 기본 실 구성(침실 ${spec.bedrooms})은 지원 범위(침실 2–4) 밖입니다`);
  const mask = gridMask(p, area * GRID_RATIO, A0);
  return { ci: 900, outline: 'free', band, w: 1, spec, mask: { nx: mask.nx, ny: mask.ny, cells: Array.from(mask.cells as ArrayLike<number>) }, seed: 20261130 + Number(seed), Rb: mask.nx / mask.ny < 0.9 ? 3 : 2, rot: ROT[south] };
}

export const STAGE1_DEFAULTS = { restarts: 32, sweeps: 300, keep: 300 };
const OUTSIDE = ['현관', '거실', '침실', '주방']; // OUTSIDE=1
const keyOf = (s: any) => `${s.bedrooms}|${s.baths}|${s.dress}|${s.multi}`;

export interface Rung { key: string; types: string[] | undefined }

/** 실 구성 키 → 실 목록. */
export function roomsOf(key: string): string[] {
  const [bed, bath, dress, multi] = key.split('|');
  return ['거실','주방','현관',...Array(+bed).fill('침실'),...Array(+bath).fill('화장실'),
    ...(dress==='true'?['드레스룸']:[]),...(multi==='true'?['다목적공간']:[])];
}

/** 기본 실 구성에서 시작해 실 수가 더 적은 구성으로 순서대로 전환한다. */
export function ladderOf(c: any, data: Pick<Stage1Data, 'compositionTable'>): Rung[] {
  if (!['rect', 'free'].includes(c.outline)) throw new Error('자유 외곽(또는 직사각형) 사례만 지원합니다');
  const cell = data.compositionTable.areaOnly.find((x: any) => x.band === c.band);
  const steps: Rung[] = [{ key: keyOf(c.spec), types: roomsOf(keyOf(c.spec)) }];
  // 표는 흔한 순서로 적혀 있다.
  for (const t of cell?.top3 ?? []) {
    const st = roomsOf(t.comp), last = steps[steps.length - 1];
    if (t.comp !== steps[0].key && st.length < last.types!.length) steps.push({ key: t.comp, types: st });
  }
  return steps;
}

export interface Stage1Options { restarts?: number; sweeps?: number; keep?: number }
const discrete = (bins:{lo:number;end:number;mass:number}[]) =>
  bins.flatMap(({lo,end,mass})=>Array(end-lo).fill(mass/(end-lo)));

// 문 쌍의 양쪽 결과가 모두 충분한 경우에만 개별 확률을 사용한다.
export function graphTables() {
  const pairP:Record<string,number> = {};
  const names = [...Object.keys(summary.degrees),'안방쪽화장실'].sort();
  for (const [i,a] of names.entries()) {
    for (const b of names.slice(i)) {
      const key = [a,b].join('|');
      const row = Object.hasOwn(summary.pairs,key) ? summary.pairs[key as keyof typeof summary.pairs] : summary.other;
      pairP[key] = row.p;
    }
  }
  const degP = Object.fromEntries(Object.entries(summary.degrees).map(([t,v])=>[t,discrete(v)]));
  // 쓰지 않는 G2·G4·G5 자리에는 벌점이 0인 행을 둔다.
  const gS:number[][][] = Array.from({length:8},()=>[[Number.MAX_SAFE_INTEGER,1]]);
  for (const [terms,rows] of Object.entries(summary.survival)) {
    for (const term of terms.split('|')) gS[+term.slice(1)-1] = rows.map(r=>[r.through ?? Number.MAX_SAFE_INTEGER,r.p]);
  }
  return { pairP, degP, cycP:discrete(summary.cycles), gS };
}

export function buildJob(types: string[], seed: number, opts: Stage1Options = {}) {
  const o = { ...STAGE1_DEFAULTS, ...opts };
  return { soft:'allA', nll:graphTables(), types, degree:{}, edgeRatio:1, outside:[...OUTSIDE,'안방'],
    seed, restarts:o.restarts, sweeps:o.sweeps, keep:Math.max(20,o.keep), terms:'G1,G3,G6,G7,G8' };
}
export interface SolverResult { graphs: { edges: number[][]; energy: number }[]; stats?: any }
export type Solve = (job: ReturnType<typeof buildJob>) => SolverResult | Promise<SolverResult>;
export async function stage1(caseObj: any, compStep: number, data: Stage1Data, solve: Solve, opts: Stage1Options = {}) {
  const c = caseObj;
  const ladder = ladderOf(c, data);
  const STEP = Number(compStep || 0);
  const k = ladder[STEP]?.key, set = ladder[STEP]?.types ? { types: ladder[STEP].types as string[] } : null;
  const out: any = { ci: c.ci, outline: c.outline, band: c.band, w: c.w, key: k, compStep: STEP, ladder: ladder.map((x) => `${x.key}:${x.types?.length}`), nx: c.mask.nx, ny: c.mask.ny, cells: Array.from(c.mask.cells), graphs: [] };
  const t0 = Date.now();
  if (set) {
    const types = set.types.map((t, i) => (i === set.types.indexOf('침실') ? '안방' : t)), n = types.length;
    const seed = c.seed;
    const job = buildJob(types, seed, opts);
    const res = await solve(job);
    out.backend = 'rust-wasm'; out.rngSeed = seed;
    if ((res as any).stats) out.s1stats = (res as any).stats;
    const KEEP = (opts.keep ?? STAGE1_DEFAULTS.keep);
    for (const g of res.graphs.slice(0, KEEP)) {
      const M = new Uint8Array(n * n); for (const [a, b] of g.edges) M[a * n + b] = M[b * n + a] = 1;
      const master = types.indexOf('안방');
      const T = types.map((t, i) => (i === master ? '안방' : t));
      const rooms = T.map((type) => {
        const bound=data.roomSizeBounds.bounds[type];
        const floor=type==='거실' ? data.areaFloorRaster.livingP5 :
          type==='기타' ? data.areaFloorRaster.etcP5 : bound.areaP5;
        return {type,lo:Math.ceil(floor/0.09-1e-9),aspect:bound?.aspectP95 ?? 0,
          compact:data.roomShapeBounds.bounds[type==='안방'?'침실':type].compactP5};
      });
      const E: number[][] = []; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (M[i * n + j]) E.push([i, j]);
      out.graphs.push({ energy: g.energy, types: T, rooms, edges: E });
    }
  }
  out.graphMs = Date.now() - t0;
  return out;
}
