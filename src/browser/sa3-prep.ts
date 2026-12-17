import {
  BANDS, CORE_TYPES, HAB, calibrated, connected, count_components, entrance_ext_run, lir_area, max_square, pyRound, reach_ok, room_crop, south_front, target_shares_na, width_cells, width_ok,
} from './checks.ts';
import type { AreaTable, Cal, ShareTable } from './checks.ts';
import { NO_ACCESS } from '../core/no-access.js';

export type Sa3Data = { areas: AreaTable; cal: Cal; shares: ShareTable };
export type Stage2Result = { types: string[]; edges: ArrayLike<number>[]; lab: number[] };
export type CaseGraph = { nx: number; ny: number; cells: number[]; key: string; band: string; noAccess?: { share: number; lo: number; hi: number } };

const PUBLIC = new Set(['거실', '주방', '현관', '기타']);
const PARTS = ['narrow', 'core', 'wrap', 'width', 'conn', 'area', 'ext', 'door', 'per', 'tgt', 'corner', 'island'];
// 벌점 계수와 연결·문·외벽에 적용하는 1~10배, 남향 10%와 현관 4칸은 설계값(실측 근거 없음).
const WDICT: Record<string, number> = { width: 4.0, area: 6.0, conn: 60.0, door: 25.0, ext: 25.0, per: 0.15, tgt: 0.05, corner: 3.0, island: 40.0, wrap: 5.0, core: 4.0, narrow: 30.0 };
export const VIOL = ['width', 'conn', 'door', 'ext', 'area', 'island', 'wrap', 'core', 'narrow'];
// 탐색 길이와 온도, 재가열·보정 비율도 설계값(실측 근거 없음).
export const DEFAULT = { steps: 2500000, t0: 8.0, t1: 0.02, hard_max: 10.0, reheats: 6, repair: 0.4, polish: false, keepdoors: false, early: false, stall: 100000, check_every: 10000 };
const BIGN = 1000000;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** 면적 구간별 실측 P5~P95에서 면적 하한·상한(칸). hi는 거실·구간 없는 실이면 null. */
export function bounds(T: string[], band: string, areas: AreaTable): { lo: number[]; hi: (number | null)[] } {
  const b = (t: string) => areas[t]?.[band];
  const lo = T.map((t) => (b(t) ? Math.ceil(b(t).p5 / 0.09 - 1e-9) : 1));
  const hi = T.map((t) => (b(t) && t !== '거실' ? Math.floor(b(t).p95 / 0.09 + 1e-9) : null));
  return { lo, hi };
}

const sortedEdges = (edges: ArrayLike<number>[]): number[][] => {
  const seen = new Set<string>();
  const out: number[][] = [];
  for (const e of edges) {
    const p = e[0] <= e[1] ? [e[0], e[1]] : [e[1], e[0]];
    const k = `${p[0]}|${p[1]}`;
    if (!seen.has(k)) { seen.add(k); out.push(p); }
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
};

/** 시작 도면과 실행 설정을 Rust 입력으로 변환한다. */
export function prepare(d2: Stage2Result, gd: CaseGraph, seed: number, data: Sa3Data, over: Partial<typeof DEFAULT> = {}) {
  const T = d2.types, lab = d2.lab;
  const { nx, ny, cells } = gd;
  const { lo, hi } = bounds(T, gd.band, data.areas);
  const total = cells.reduce((s, v) => s + v, 0);
  const tgt = target_shares_na(gd.key, T, data.shares, gd.noAccess?.share).map((s) => pyRound(s * total));
  // 출입 없는 공간: 면적 범위 = 실측 P25–P75 비율(stage1.ts addNoAccess가 칸으로 바꿔 둔 값). 기존 면적 벌점(area)이 그대로 쓴다(새 항·배수 없음).
  T.forEach((t, r) => { if (t === NO_ACCESS && gd.noAccess) { lo[r] = gd.noAccess.lo; hi[r] = gd.noAccess.hi; } });
  const cal = data.cal;
  const tau = cal.tau, tauCore = cal.tauCore ?? {}, sqMin = cal.sqMin ?? {};
  const E = sortedEdges(d2.edges);
  const inside = cells.map((v) => (v ? 1 : 0));
  const bottom = new Array<number>(nx).fill(-1);
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) if (inside[j * nx + i]) bottom[i] = j;
  const ncols = bottom.filter((v) => v >= 0).length;
  const o = { ...DEFAULT, ...over };
  return {
    nx, ny, inside, lab: Array.from(lab, Number), kk: T.map(width_cells),
    need_ext: T.map((t) => (t === '현관' ? 4 : HAB.includes(t) ? 3 : 0)),
    lo, hi: hi.map((h) => (h ? h : 0)), tgt,
    tau_r: T.map((t) => tau[t] ?? 0), tauc_r: T.map((t) => tauCore[t] ?? 1), sqm_r: T.map((t) => sqMin[t] ?? 0),
    use_tau: Object.keys(tau).length > 0, use_core: Object.keys(tauCore).length > 0, use_narrow: Object.keys(sqMin).length > 0, etc_split: false,
    is_core: T.map((t) => CORE_TYPES.has(t)), is_public: T.map((t) => PUBLIC.has(t)), is_bath: T.map((t) => t === '화장실'),
    liv: T.includes('거실') ? T.indexOf('거실') : -1,
    edges: E, south_need: Math.ceil(0.1 * ncols - 1e-9), w: PARTS.map((p) => WDICT[p] ?? 0), viol_mask: PARTS.map((p) => VIOL.includes(p)),
    seed: Math.trunc(seed), steps: Math.trunc(o.steps), t0: Number(o.t0), t1: Number(o.t1), hard_max: Number(o.hard_max), reheats: Math.trunc(o.reheats),
    repair: Number(o.repair), polish: Boolean(o.polish), keepdoors: Boolean(o.keepdoors), early: Boolean(o.early), stall: Math.trunc(o.stall), check_every: Math.trunc(o.check_every),
    types: T, band: gd.band, key: gd.key,
  };
}

// ---------- 칸별 벌점 계산 ----------
type Mask = { m: Uint8Array; w: number; h: number; area: number };

function uncoveredCrop(c: Mask, k: number): number {
  // 경계 상자 안에서 k×k 정사각형 열기에 덮이지 않는 칸(상자 밖은 어차피 방이 아니므로 전체 격자와 같다).
  const { m, w, h } = c;
  const W1 = w + 1;
  const S = new Int32Array((h + 1) * W1);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) S[(j + 1) * W1 + i + 1] = m[j * w + i] + S[j * W1 + i + 1] + S[(j + 1) * W1 + i] - S[j * W1 + i];
  const D = new Int32Array((h + 1) * W1);
  for (let j = 0; j <= h - k; j++) for (let i = 0; i <= w - k; i++) {
    if (S[(j + k) * W1 + i + k] - S[j * W1 + i + k] - S[(j + k) * W1 + i] + S[j * W1 + i] === k * k) {
      D[j * W1 + i]++; D[j * W1 + i + k]--; D[(j + k) * W1 + i]--; D[(j + k) * W1 + i + k]++;
    }
  }
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    if (j) D[j * W1 + i] += D[(j - 1) * W1 + i];
    if (i) D[j * W1 + i] += D[j * W1 + i - 1];
    if (i && j) D[j * W1 + i] -= D[(j - 1) * W1 + i - 1];
  }
  let n = 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (m[j * w + i] && D[j * W1 + i] <= 0) n++;
  return n;
}

/** 실 하나의 (폭 미달, 덩어리 수 − 1, 꼭짓점 수, 긴 팔, 좁은 띠). */
function roomCost(L: Int32Array, nx: number, ny: number, r: number, k: number, T: string[], tau: Record<string, number> | null, tauCore: Record<string, number>, sqMin: Record<string, number>): number[] {
  const c = room_crop(L, nx, ny, r);
  if (!c) return [BIGN, BIGN, 0, 0, 0];
  const { m, w, h, area } = c;
  const nc = count_components(m, w, h);
  // 꼭짓점: 1칸 테두리를 두른 뒤 2×2 창
  const pw = w + 2, ph = h + 2;
  const P = new Int8Array(pw * ph);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) P[(j + 1) * pw + i + 1] = m[j * w + i];
  let corners = 0;
  for (let j = 0; j < ph - 1; j++) for (let i = 0; i < pw - 1; i++) {
    const tl = P[j * pw + i], tr = P[j * pw + i + 1], bl = P[(j + 1) * pw + i], br = P[(j + 1) * pw + i + 1];
    const q = tl + bl + tr + br;
    if (q === 1 || q === 3) corners++;
    if (tl === br && bl === tr && tl !== bl) corners += 2;
  }
  let thin = uncoveredCrop(c, k);
  if (tau && Object.keys(tau).length) thin = Math.max(0, thin - Math.trunc((tau[T[r]] ?? 0) * area));
  let core = 0;
  if (Object.keys(tauCore).length && CORE_TYPES.has(T[r])) core = Math.max(0, area - lir_area(m, w, h) - Math.trunc((tauCore[T[r]] ?? 1) * area));
  let narrow = 0;
  if (Object.keys(sqMin).length && CORE_TYPES.has(T[r])) narrow = Math.max(0, (sqMin[T[r]] ?? 0) - max_square(m, w, h));
  return [thin, nc - 1, corners, core, narrow];
}

/** 두 실 사이 곧은 벽 구간 최대 길이(칸). */
function maxrun(L: Int32Array, nx: number, ny: number, a: number, b: number): number {
  let best = 0;
  // 가로로 이웃한 칸(세로 벽): 같은 열 i의 위아래로 이어진 길이
  const cur = new Int32Array(Math.max(nx, ny));
  cur.fill(0);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx - 1; i++) {
    const p = L[j * nx + i], q = L[j * nx + i + 1];
    const hit = (p === a && q === b) || (p === b && q === a);
    cur[i] = hit ? cur[i] + 1 : 0;
    if (cur[i] > best) best = cur[i];
  }
  cur.fill(0);
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny - 1; j++) {
    const p = L[j * nx + i], q = L[(j + 1) * nx + i];
    const hit = (p === a && q === b) || (p === b && q === a);
    cur[j] = hit ? cur[j] + 1 : 0;
    if (cur[j] > best) best = cur[j];
  }
  return best;
}

/** State(lab, …).energy_parts() with exact = True. hi의 0·null은 상한 없음. */
export function energy_parts(lab: ArrayLike<number>, nx: number, ny: number, cells: ArrayLike<number>, T: string[], edges: ArrayLike<number>[], lo: number[], hi: (number | null)[], tgt: number[], tau: Record<string, number> | null, tauCore: Record<string, number> | null, sqMin: Record<string, number> | null): Record<string, number> {
  const R = T.length;
  const L = new Int32Array(nx * ny);
  const inside = new Uint8Array(nx * ny);
  for (let k = 0; k < nx * ny; k++) { inside[k] = cells[k] ? 1 : 0; L[k] = inside[k] ? lab[k] : -1; }
  const E = sortedEdges(edges);
  const Eset = new Set(E.map((e) => `${e[0]}|${e[1]}`));
  const liv = T.includes('거실') ? T.indexOf('거실') : -1;
  const kk = T.map(width_cells);
  const need = T.map((t) => (t === '현관' ? 4 : HAB.includes(t) ? 3 : 0));
  const area = new Array<number>(R).fill(0);
  for (let k = 0; k < nx * ny; k++) if (inside[k] && L[k] >= 0) area[L[k]]++;
  const C: number[][] = Array.from({ length: R + 1 }, () => new Array<number>(R + 1).fill(0));
  const X = new Array<number>(R).fill(0);
  const at = (i: number, j: number) => (i >= 0 && i < nx && j >= 0 && j < ny ? L[j * nx + i] : -1);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = L[j * nx + i];
    if (a < 0) continue;
    DIRS.forEach(([di, dj], d) => {
      const b = at(i + di, j + dj);
      if (b < 0) X[a]++;
      else if (b !== a && ((di === 1 && dj === 0) || (di === 0 && dj === 1))) { C[a][b]++; C[b][a]++; }
    });
  }
  const bottom: Record<number, number> = {};
  for (let i = 0; i < nx; i++) { let mj = -1; for (let j = 0; j < ny; j++) if (inside[j * nx + i]) mj = j; if (mj >= 0) bottom[i] = mj; }
  const cols = Object.keys(bottom).map(Number);
  const south_need = Math.ceil(0.1 * cols.length - 1e-9);
  let south_cnt = 0;
  if (liv >= 0) for (const i of cols) if (L[bottom[i] * nx + i] === liv) south_cnt++;

  const terms = T.map((_, r) => roomCost(L, nx, ny, r, kk[r], T, tau, tauCore || {}, sqMin || {}));
  const sum = (f: (r: number) => number) => { let s = 0; for (let r = 0; r < R; r++) s += f(r); return s; };
  const areaPen = (r: number) => Math.max(0, lo[r] - area[r]) + (hi[r] ? Math.max(0, area[r] - (hi[r] as number)) : 0);
  const extPen = (r: number) => {
    let p = need[r] ? Math.max(0, need[r] - X[r]) : 0;
    if (T[r] === '거실') p += Math.max(0, south_need - south_cnt);
    return p;
  };
  const islandPen = (r: number) => {
    if (X[r] > 0) return 0;
    const nbs: number[] = [];
    for (let b = 0; b < R; b++) if (b !== r && C[r][b] > 0) nbs.push(b);
    return nbs.length === 1 && PUBLIC.has(T[nbs[0]]) ? 1 : 0;
  };
  const wrapPen = (r: number) => {
    if (T[r] !== '화장실' || liv < 0 || Eset.has(r < liv ? `${r}|${liv}` : `${liv}|${r}`)) return 0;
    let per = X[r];
    for (let b = 0; b < R; b++) per += C[r][b];
    return Math.max(0, C[r][liv] - Math.floor(per / 2));
  };
  let door = 0;
  for (const [a, b] of E) door += Math.max(0, 3 - maxrun(L, nx, ny, a, b));
  let per = 0;
  for (let a = 0; a < R; a++) for (let b = a + 1; b < R; b++) per += C[a][b];
  return {
    narrow: terms.reduce((s, t) => s + t[4], 0), core: terms.reduce((s, t) => s + t[3], 0), wrap: sum(wrapPen), width: terms.reduce((s, t) => s + t[0], 0),
    conn: terms.reduce((s, t) => s + t[1], 0), area: sum(areaPen), ext: sum(extPen), door, per, tgt: sum((r) => Math.abs(area[r] - tgt[r])),
    corner: terms.reduce((s, t) => s + t[2], 0), island: sum(islandPen),
  };
}

/** 위반 합(0이어야 할 항). */
export function violations(parts: Record<string, number>): number {
  return VIOL.reduce((s, k) => s + parts[k], 0);
}

/** 최선 도면 lab(칸 라벨) → { parts, viol, fin }. inp = prepare의 반환. fin = calib·width·reach·south·ent·conn. habExt = 생산 설정(거주실 창). */
export function finish(lab: ArrayLike<number>, inp: ReturnType<typeof prepare>, data: Sa3Data, habExt = true) {
  const { nx, ny, types: T } = inp;
  const E = inp.edges;
  const hi = inp.hi.map((h) => (h ? h : null));
  const parts = energy_parts(lab, nx, ny, inp.inside, T, E, inp.lo, hi, inp.tgt, data.cal.tau, data.cal.tauCore ?? null, data.cal.sqMin ?? null);
  const entRun = entrance_ext_run(lab, nx, ny, T) || 0;
  const fin = {
    calib: calibrated(lab, nx, ny, T, inp.band, data.cal, null, data.areas).pass_,
    width: width_ok(lab, nx, ny, T),
    reach: reach_ok(lab, nx, ny, T, E, habExt),
    south: south_front(lab, nx, ny, T.length)[T.indexOf('거실')] >= 0.1,
    ent: entRun >= 4,
    conn: connected(lab, nx, ny, T.length),
  };
  return { parts, viol: violations(parts), fin };
}
