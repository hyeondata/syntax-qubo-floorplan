import { cellOpenings, doorCandidates } from '../site/dual-openings.js';
import { SHORT_P5 } from './base-bounds.ts';
import { NO_ACCESS } from '../core/no-access.js';

export type Lab = ArrayLike<number>;
export type Cal = { tau: Record<string, number>; tauCore?: Record<string, number>; sqMin?: Record<string, number>; limit: Record<string, number> };
export type AreaTable = Record<string, Record<string, { p5: number; p95: number }>>; // room-area-by-band.json의 "areas"
export type SizeBounds = Record<string, { areaP5: number; areaP95: number }>; // room-size-bounds.json의 "bounds"
export type ShareTable = Record<string, Record<string, number[]>>; // data/target-shares.json

export const L = 3; // 0.9 m = 3칸
export const HAB = ['거실', '침실', '안방', '주방'];
export const CORE_TYPES = new Set(['침실', '안방', '주방', '화장실', '현관', '드레스룸', '다목적공간']);
export { SHORT_P5 };
// 거실·기타 최소 폭과 없는 목표 비율의 대체값 0.05는 설계값(실측 근거 없음).
const MIN_W: Record<string, number> = { ...SHORT_P5, 거실: 0.9, 기타: 0.9 };
export const BANDS: [number, number, string][] = [[0, 52, '<52'], [52, 66, '52–66'], [66, 79, '66–79'], [79, 92, '79–92'], [92, 108, '92–108'], [108, 125, '108–125'], [125, 1e9, '≥125']];

// ---------- 파이썬 내장 동작 재현 ----------
/** 파이썬 round(x) (정수, 반올림 동점은 짝수 쪽). */
export function pyRound(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}
/** 파이썬 round(x, 3). 정확한 십진 전개로 동점을 판정해 짝수 쪽으로. */
export function pyRound3(x: number): number {
  const s = x.toFixed(80);
  const dot = s.indexOf('.');
  const tail = s.slice(dot + 4);
  if (/^50*$/.test(tail)) {
    const head = s.slice(0, dot + 4); // 소수 셋째 자리까지(버림)
    const last = Number(head[head.length - 1]);
    const base = Number(head);
    return last % 2 === 0 ? base : Number((base + (x < 0 ? -0.001 : 0.001)).toFixed(3));
  }
  return Number(x.toFixed(3));
}
/** 파이썬 3.12+ sum(float 목록): Neumaier 보정 합(CPython builtin sum). */
export function pySum(xs: number[]): number {
  let f = 0, c = 0;
  for (const x of xs) {
    const t = f + x;
    if (Math.abs(f) >= Math.abs(x)) c += (f - t) + x;
    else c += (x - t) + f;
    f = t;
  }
  if (c && Number.isFinite(c)) f += c;
  return f;
}
/** 파이썬 set(list)의 순회 순서(작은 음 아닌 정수, 원소 ≤ 4개 = 표 크기 8). */
function pySetOrder(items: number[]): number[] {
  const table: (number | null)[] = new Array(8).fill(null);
  for (const key of items) {
    let i = key & 7;
    let perturb = key;
    for (;;) {
      const e = table[i];
      if (e === null) { table[i] = key; break; }
      if (e === key) break;
      perturb = perturb >>> 5;
      i = (i * 5 + 1 + perturb) & 7;
    }
  }
  return table.filter((v): v is number => v !== null);
}

// ---------- 목표 면적 ----------
/** 같은 실 구성 실측의 실별 면적 비율 중앙값(표 = data/target-shares.json). 안방 = 가장 큰 침실. */
export function target_shares(key: string, types: string[], table: ShareTable): number[] {
  const med = table[key] || {};
  const order = types.map((_, i) => i).sort((a, b) => Number(types[a] !== '안방') - Number(types[b] !== '안방') || a - b); // 안정 정렬
  const seen: Record<string, number> = {};
  const res = new Array<number>(types.length).fill(0);
  for (const i of order) {
    const t = types[i] === '안방' ? '침실' : types[i];
    const r = seen[t] || 0;
    seen[t] = r + 1;
    const rows = med[t], pooled = table['*']?.[t];
    // 실 구성별 중앙값이 없으면 같은 유형·면적 순위의 전체 중앙값을 쓴다.
    // 해당 유형 자체가 없을 때에만 쓰는 0.05는 설계값(실측 근거 없음).
    res[i] = rows?.[r] ?? pooled?.[r] ?? rows?.[0] ?? pooled?.[0] ?? 0.05;
  }
  const s = pySum(res);
  return res.map((v) => v / s);
}

/** 출입 없는 공간(NO_ACCESS)이 있으면 그 실은 비율 naShare, 나머지 실은 target_shares(그 실을 뺀 유형)를 (1 − naShare)로 줄인 값. 없으면 target_shares 그대로. */
export function target_shares_na(key: string, types: string[], table: ShareTable, naShare: number | null | undefined): number[] {
  const idx = types.map((t, i) => (t === NO_ACCESS ? -1 : i)).filter((i) => i >= 0);
  if (idx.length === types.length || !naShare) return target_shares(key, types, table);
  const rest = target_shares(key, idx.map((i) => types[i]), table);
  const nv = types.length - idx.length;
  const out = types.map(() => naShare / nv);
  idx.forEach((i, k) => { out[i] = rest[k] * (1 - naShare); });
  return out;
}

// ---------- 외곽 ----------
/** 폭 0.9 m 미만으로 튀어나온 외곽 칸을 뺀 핵심 외곽: k×k 정사각형이 들어가는 칸만. */
export function opening(nx: number, ny: number, cells: Lab, k = L): number[] {
  const core = new Array<number>(nx * ny).fill(0);
  for (let j = 0; j <= ny - k; j++) {
    for (let i = 0; i <= nx - k; i++) {
      let all = true;
      for (let a = 0; a < k && all; a++) for (let b = 0; b < k; b++) if (!cells[(j + b) * nx + i + a]) { all = false; break; }
      if (all) for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) core[(j + b) * nx + i + a] = 1;
    }
  }
  return core;
}

/** 핵심 밖 외곽 칸을 이웃 실로 채운다(넓이 우선, 동점은 파이썬 set 순회 순서). */
export function fill_thin(lab0: Lab, nx: number, ny: number, cells: Lab): number[] {
  const lab = Array.from(lab0);
  let todo: number[] = [];
  for (let k = 0; k < nx * ny; k++) if (cells[k] && lab[k] < 0) todo.push(k);
  for (let it = 0; it < nx * ny; it++) {
    if (!todo.length) break;
    const nxt: number[] = [];
    for (const k of todo) {
      const i = k % nx, j = Math.floor(k / nx);
      const nb: number[] = [];
      for (const [x, y] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
        if (x >= 0 && x < nx && y >= 0 && y < ny && lab[y * nx + x] >= 0) nb.push(lab[y * nx + x]);
      }
      if (nb.length) {
        let best = -1, bc = -1;
        for (const v of pySetOrder(nb)) {
          const c = nb.filter((q) => q === v).length;
          if (c > bc) { bc = c; best = v; }
        }
        lab[k] = best;
      } else nxt.push(k);
    }
    if (nxt.length === todo.length) break;
    todo = nxt;
  }
  return lab;
}

// ---------- 맞닿음·현관·남향 ----------
/** 칸 변 수로 센 맞닿음: Map('a|b'(a < b) → 칸 변 수). */
export function contact_graph(lab: Lab, nx: number, ny: number, _R?: number): Map<string, number> {
  const C = new Map<string, number>();
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v = lab[j * nx + i];
      if (v < 0) continue;
      for (const [x, y] of [[i + 1, j], [i, j + 1]]) {
        if (x < nx && y < ny) {
          const w = lab[y * nx + x];
          if (w >= 0 && w !== v) {
            const k = v < w ? `${v}|${w}` : `${w}|${v}`;
            C.set(k, (C.get(k) || 0) + 1);
          }
        }
      }
    }
  }
  return C;
}

/** 현관과 바깥(외곽 밖·격자 밖)이 맞닿은 가장 긴 직선 구간(칸). 현관 없으면 null. */
export function entrance_ext_run(lab: Lab, nx: number, ny: number, types: string[]): number | null {
  if (!types.includes('현관')) return null;
  const e = types.indexOf('현관');
  const at = (i: number, j: number) => (i >= 0 && i < nx && j >= 0 && j < ny ? lab[j * nx + i] : -1);
  let best = 0;
  for (let j = 0; j <= ny; j++) {
    for (let side = 0; side < 2; side++) {
      let run = 0;
      for (let i = 0; i < nx; i++) {
        const a = at(i, j - 1), b = at(i, j);
        const ok = side === 0 ? a === e && b < 0 : b === e && a < 0;
        run = ok ? run + 1 : 0;
        if (run > best) best = run;
      }
    }
  }
  for (let i = 0; i <= nx; i++) {
    for (let side = 0; side < 2; side++) {
      let run = 0;
      for (let j = 0; j < ny; j++) {
        const a = at(i - 1, j), b = at(i, j);
        const ok = side === 0 ? a === e && b < 0 : b === e && a < 0;
        run = ok ? run + 1 : 0;
        if (run > best) best = run;
      }
    }
  }
  return best;
}

/** 실별 앞면(남측 = 아래) 비율: 가로 칸마다 가장 아래 실내 칸의 실이 앞면을 가진다. */
export function south_front(lab: Lab, nx: number, ny: number, R: number): number[] {
  const cnt = new Array<number>(R).fill(0);
  let cols = 0;
  for (let i = 0; i < nx; i++) {
    for (let j = ny - 1; j >= 0; j--) {
      const v = lab[j * nx + i];
      if (v >= 0) { cnt[v]++; cols++; break; }
    }
  }
  return cnt.map((c) => c / Math.max(1, cols));
}

/** 실 r 안에 들어가는 가장 큰 정사각형 한 변(m, 8-이웃 거리). */
export function thick_m(lab: Lab, nx: number, ny: number, r: number): number {
  const INF = 1e9;
  const d = new Array<number>(lab.length).fill(INF);
  const q: number[] = [];
  for (let k = 0; k < lab.length; k++) {
    if (lab[k] !== r) continue;
    const i = k % nx, j = Math.floor(k / nx);
    let edge = false;
    for (let a = -1; a <= 1 && !edge; a++) for (let b = -1; b <= 1; b++) {
      const x = i + a, y = j + b;
      if (!(x >= 0 && x < nx && y >= 0 && y < ny) || lab[y * nx + x] !== r) { edge = true; break; }
    }
    if (edge) { d[k] = 1; q.push(k); }
  }
  let h = 0;
  while (h < q.length) {
    const k = q[h++];
    const i = k % nx, j = Math.floor(k / nx);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const x = i + a, y = j + b;
      if (x >= 0 && x < nx && y >= 0 && y < ny && lab[y * nx + x] === r && d[y * nx + x] === INF) { d[y * nx + x] = d[k] + 1; q.push(y * nx + x); }
    }
  }
  let m = 0;
  for (const v of d) if (v < INF && v > m) m = v;
  return (2 * m - 1) * 0.3;
}

// ---------- 폭·면적 ----------
export function width_cells(t: string): number {
  return Math.max(1, Math.ceil((MIN_W[t] ?? 0.9) / 0.3 - 1e-9));
}

/** 마스크 m(평평한 0/1)에서 k×k 정사각형 열기에 덮이지 않는 칸 수(= scipy binary_opening(border_value=0) 밖 칸). */
function uncovered(m: ArrayLike<number>, nx: number, ny: number, k: number): number {
  const w = nx + 1;
  const S = new Int32Array((ny + 1) * w);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) S[(j + 1) * w + i + 1] = m[j * nx + i] + S[j * w + i + 1] + S[(j + 1) * w + i] - S[j * w + i];
  const D2 = new Int32Array((ny + 1) * w);
  for (let j = 0; j <= ny - k; j++) for (let i = 0; i <= nx - k; i++) {
    if (S[(j + k) * w + i + k] - S[j * w + i + k] - S[(j + k) * w + i] + S[j * w + i] === k * k) {
      D2[j * w + i]++; D2[j * w + i + k]--; D2[(j + k) * w + i]--; D2[(j + k) * w + i + k]++;
    }
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (j) D2[j * w + i] += D2[(j - 1) * w + i];
    if (i) D2[j * w + i] += D2[j * w + i - 1];
    if (i && j) D2[j * w + i] -= D2[(j - 1) * w + i - 1];
  }
  let n = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (m[j * nx + i] && D2[j * w + i] <= 0) n++;
  return n;
}

/** 실마다 k×k(k = 최소 폭 칸) 정사각형이 들어가는 자리로 그 실의 모든 칸을 덮을 수 있으면 통과. */
export function width_ok(lab: Lab, nx: number, ny: number, types: string[]): boolean {
  for (let r = 0; r < types.length; r++) {
    if (types[r] === NO_ACCESS) continue; // 출입 없는 공간은 실 점검 밖(면적만)
    const inr = new Uint8Array(lab.length);
    let any = false;
    for (let k = 0; k < lab.length; k++) if (lab[k] === r) { inr[k] = 1; any = true; }
    if (!any) return false;
    if (uncovered(inr, nx, ny, width_cells(types[r])) > 0) return false;
  }
  return true;
}

export function area_range_ok(lab: Lab, types: string[], bounds: SizeBounds): boolean {
  for (let r = 0; r < types.length; r++) {
    const t = types[r];
    let n = 0;
    for (let k = 0; k < lab.length; k++) if (lab[k] === r) n++;
    const a = n * 0.09;
    const b = bounds[t];
    if (b && a < b.areaP5 - 1e-9) return false;
    if (b && a > b.areaP95 + 1e-9) return false;
  }
  return true;
}

/** 외곽으로 잘라 낸 뒤의 크기 점검. widthHard(파이썬 WIDTH_HARD, 생산 설정은 꺼짐)이면 폭·면적 구간도 요구(bounds 필요). */
export function size_ok(lab: Lab, nx: number, ny: number, types: string[], lo_cells: number[], strict: boolean, widthHard = false, bounds: SizeBounds | null = null): boolean {
  for (let i = 0; i < types.length; i++) {
    let n = 0;
    for (let k = 0; k < lab.length; k++) if (lab[k] === i) n++;
    if (n < lo_cells[i]) return false;
    if (strict && types[i] in SHORT_P5 && thick_m(lab, nx, ny, i) < SHORT_P5[types[i]] - 1e-9) return false;
  }
  if (widthHard && !(width_ok(lab, nx, ny, types) && area_range_ok(lab, types, bounds as SizeBounds))) return false;
  return true;
}

// ---------- 문 동선 ----------
/** 사이트 문 규칙(dual-openings.js)으로 현관문이 있고 현관에서 문으로 모든 실에 갈 수 있는지. */
export function reach_ok(lab: Lab, nx: number, ny: number, types: string[], doors: ArrayLike<number>[] | null = null, habExt = true): boolean {
  const q: Record<string, unknown> = { lab: Array.from(lab), nx, ny, types };
  if (doors != null) q.doors = doors.map((e) => [e[0], e[1]]);
  const r = q as { lab: number[]; nx: number; ny: number; types: string[]; doors?: number[][] };
  const o = cellOpenings(r);
  const cand = new Set<string>(doorCandidates(r).map(([a, b]: number[]) => `${a}|${b}`));
  const missingDoor = (r.doors || []).filter(([a, b]) => !cand.has(a < b ? `${a}|${b}` : `${b}|${a}`));
  const win = new Set<number>(o.openings.filter((x: { kind: string }) => x.kind === 'window').map((x: { to: number }) => x.to));
  const habSet = new Set(HAB);
  const noWindow = r.types.map((_, i) => i).filter((i) => habSet.has(r.types[i]) && !win.has(i));
  const entry = o.openings.some((x: { entry?: boolean }) => x.entry);
  return Boolean(entry && !(o.unreachable && o.unreachable.length) && !missingDoor.length && (!habExt || !noWindow.length));
}

// ---------- 한 덩어리 ----------
export function connected(lab: Lab, nx: number, ny: number, R: number): boolean {
  for (let r = 0; r < R; r++) {
    const cs: number[] = [];
    for (let k = 0; k < lab.length; k++) if (lab[k] === r) cs.push(k);
    if (!cs.length) return false;
    const seen = new Set<number>([cs[0]]);
    const st = [cs[0]];
    while (st.length) {
      const k = st.pop() as number;
      const i = k % nx, j = Math.floor(k / nx);
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (i + a >= 0 && i + a < nx && j + b >= 0 && j + b < ny) {
          const q = (j + b) * nx + i + a;
          if (lab[q] === r && !seen.has(q)) { seen.add(q); st.push(q); }
        }
      }
    }
    if (seen.size !== cs.length) return false;
  }
  return true;
}

// ---------- 실별 모양과 크기 점검 ----------
/** 불 배열(행 h개 × 열 w개)에서 가장 큰 직사각형(모두 참) 넓이(칸). */
export function lir_area(m: Uint8Array, w: number, h: number): number {
  let hh = new Array<number>(w).fill(0);
  let best = 0;
  for (let y = 0; y < h; y++) {
    hh = hh.map((x, i) => (m[y * w + i] ? x + 1 : 0));
    const st: [number, number][] = [];
    const row = [...hh, 0];
    for (let i = 0; i < row.length; i++) {
      const x = row[i];
      let start = i;
      while (st.length && st[st.length - 1][1] >= x) {
        const [s0, h0] = st.pop() as [number, number];
        start = s0;
        best = Math.max(best, h0 * (i - start));
      }
      st.push([start, x]);
    }
  }
  return best;
}

/** 불 배열 안 가장 큰 정사각형 한 변(칸). */
export function max_square(m: Uint8Array, w: number, h: number): number {
  let best = 0;
  let prev = new Array<number>(w + 1).fill(0);
  for (let y = 0; y < h; y++) {
    const cur = new Array<number>(w + 1).fill(0);
    for (let i = 0; i < w; i++) {
      if (m[y * w + i]) {
        cur[i + 1] = 1 + Math.min(prev[i], prev[i + 1], cur[i]);
        if (cur[i + 1] > best) best = cur[i + 1];
      }
    }
    prev = cur;
  }
  return best;
}

/** 라벨 r이 차지하는 칸의 경계 상자로 자른 마스크. 없으면 null. */
export function room_crop(lab: Lab, nx: number, ny: number, r: number): { m: Uint8Array; w: number; h: number; area: number } | null {
  let x0 = nx, x1 = -1, y0 = ny, y1 = -1, area = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (lab[j * nx + i] === r) { area++; if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j; }
  if (!area) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const m = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (lab[(y0 + j) * nx + x0 + i] === r) m[j * w + i] = 1;
  return { m, w, h, area };
}

/** 4-이웃 덩어리 수. */
export function count_components(m: Uint8Array, w: number, h: number): number {
  const seen = new Uint8Array(m.length);
  let n = 0;
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || seen[s]) continue;
    n++;
    const st = [s];
    seen[s] = 1;
    while (st.length) {
      const k = st.pop() as number;
      const i = k % w, j = Math.floor(k / w);
      if (i + 1 < w && m[k + 1] && !seen[k + 1]) { seen[k + 1] = 1; st.push(k + 1); }
      if (i > 0 && m[k - 1] && !seen[k - 1]) { seen[k - 1] = 1; st.push(k - 1); }
      if (j + 1 < h && m[k + w] && !seen[k + w]) { seen[k + w] = 1; st.push(k + w); }
      if (j > 0 && m[k - w] && !seen[k - w]) { seen[k - w] = 1; st.push(k - w); }
    }
  }
  return n;
}

export type RoomCheck = { t: string; a: number; sq: number; core: number; thin: number; thinShare: number; comps: number; areaLo: boolean; areaHi: boolean; extOk: boolean };

/** 가장 큰 침실을 안방으로 보고 실마다 폭·면적·덩어리·외벽을 잰다. 빈 실이 있으면 null. band는 면적 구간 이름. */
export function checks(lab: Lab, nx: number, ny: number, types: string[], band: string, areas: AreaTable): { band: string; n: number; rooms: RoomCheck[] } | null {
  const T = [...types];
  let bi = -1, bn = -1;
  const cnt = new Array<number>(T.length).fill(0);
  for (let k = 0; k < lab.length; k++) if (lab[k] >= 0 && lab[k] < T.length) cnt[lab[k]]++;
  T.forEach((t, i) => { if (t === '침실' && cnt[i] > bn) { bn = cnt[i]; bi = i; } });
  if (bi >= 0) T[bi] = '안방';
  const outside = (i: number, j: number) => !(i >= 0 && i < nx && j >= 0 && j < ny) || lab[j * nx + i] < 0;
  const rooms: RoomCheck[] = [];
  for (let r = 0; r < T.length; r++) {
    const t = T[r];
    if (t === NO_ACCESS) continue; // 출입 없는 공간은 실 점검 밖(면적만)
    const rc = room_crop(lab, nx, ny, r);
    if (!rc) return null;
    const a = rc.area;
    const m = new Uint8Array(lab.length);
    for (let k = 0; k < lab.length; k++) if (lab[k] === r) m[k] = 1;
    const thin = uncovered(m, nx, ny, width_cells(t));
    const comps = count_components(rc.m, rc.w, rc.h);
    const bb = areas[t]?.[band];
    const am = a * 0.09;
    const area_lo = !!bb && am < bb.p5 - 1e-9;
    const area_hi = !!bb && t !== '거실' && am > bb.p95 + 1e-9;
    let ext = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (lab[j * nx + i] !== r) continue;
      if (outside(i, j - 1)) ext++;
      if (outside(i, j + 1)) ext++;
      if (outside(i - 1, j)) ext++;
      if (outside(i + 1, j)) ext++;
    }
    const need = t === '현관' ? 4 : HAB.includes(t) ? 3 : 0;
    const core = CORE_TYPES.has(t) ? pyRound3(1 - lir_area(rc.m, rc.w, rc.h) / a) : 0.0;
    const sq = CORE_TYPES.has(t) ? max_square(rc.m, rc.w, rc.h) : 99;
    rooms.push({ t, a: Math.round(am * 100) / 100, sq, core, thin, thinShare: pyRound3(thin / a), comps, areaLo: area_lo, areaHi: area_hi, extOk: ext >= need });
  }
  return { band, n: T.length, rooms };
}

export type CalibResult = { pass_: boolean; counts: Record<string, number> | null; limit?: Record<string, number> };

/** 생성 도면을 학습 분포로 점검. etc_lo(기타 조각 규칙)는 아직 옮기지 않음 → 주어지면 오류. */
export function calibrated(lab: Lab, nx: number, ny: number, types: string[], band: string, cal: Cal, etc_lo: Record<number, number> | null = null, areas: AreaTable = {}): CalibResult {
  if (etc_lo != null) throw new Error('calibrated: etc_lo(기타 조각 규칙)는 브라우저 판에서 지원하지 않음');
  const c = checks(lab, nx, ny, types.map((t) => (t === '안방' ? '침실' : t)), band, areas);
  if (c === null) return { pass_: false, counts: null };
  const R = c.rooms;
  const tau = (t: string) => {
    const v = cal.tau[t];
    if (v === undefined) throw new Error(`calibrated: tau 없음(${t})`);
    return v;
  };
  const sum = (f: (r: RoomCheck, k: number) => boolean) => R.reduce((s, r, k) => s + (f(r, k) ? 1 : 0), 0);
  const cnt: Record<string, number> = {
    thin: sum((r) => r.thinShare > tau(r.t) + 1e-9),
    area: sum((r) => r.areaLo || r.areaHi),
    split: sum((r) => r.comps > 1),
    ext: sum((r) => !r.extOk),
    core: sum((r) => r.core > (cal.tauCore?.[r.t] ?? 9) + 1e-9),
    narrow: sum((r) => r.sq < (cal.sqMin?.[r.t] ?? 0)),
  };
  return { counts: cnt, limit: cal.limit, pass_: Object.keys(cnt).every((k) => cnt[k] <= (cal.limit[k] ?? 99)) };
}
