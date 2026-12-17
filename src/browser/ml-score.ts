import { NO_ACCESS } from '../core/no-access.js';

export type Grid = { nx: number; ny: number; lab: number[] };
export type Layout = Grid & { types: string[]; band: string; edges: number[][] };
export const exterior = (t: string) => ['거실', '침실', '안방', '현관'].includes(t);
export const milli = (v: number) => Math.round(v * 1000);
export const sumCosts = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export function measure(g: Grid, n: number) {
  const { nx: w, ny: h, lab } = g;
  const rooms = Array.from({ length: n }, () => ({
    area: 0, sq: 0, corners: 0, ext: 0, x0: w, y0: h, x1: -1, y1: -1, comps: 0,
  }));
  const contacts = Array.from({ length: n }, () => Array(n).fill(0) as number[]);
  const at = (x: number, y: number) => x < 0 || y < 0 || x >= w || y >= h ? -1 : lab[x + y * w];
  const dp = new Int32Array(w * h);
  const seen = new Uint8Array(w * h), q = new Int32Array(w * h);
  for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) {
    const i = y * w + x, a = at(x, y), b = at(x - 1, y), c = at(x, y - 1), d = at(x - 1, y - 1);
    // 각 꼭짓점에서 볼록 또는 오목한 90° 회전 수. 대각선만 같으면 둘로 센다.
    for (const r of [a, b, c, d]) {
      if (r < 0) continue;
      const k = +(r === a) + +(r === b) + +(r === c) + +(r === d);
      if (k === 1 || (k === 2 && ((a === r && d === r) || (b === r && c === r)))) rooms[r].corners++;
    }
    if (a === b && b === c && a !== d && a >= 0) rooms[a].corners++;
    if (a === b && b === d && a !== c && a >= 0) rooms[a].corners++;
    if (a === c && c === d && a !== b && a >= 0) rooms[a].corners++;
    if (b === c && c === d && b !== a && b >= 0) rooms[b].corners++;
    if (a < 0) continue;
    const r = rooms[a];
    r.area++;
    r.x0 = Math.min(r.x0, x); r.x1 = Math.max(r.x1, x);
    r.y0 = Math.min(r.y0, y); r.y1 = Math.max(r.y1, y);
    dp[i] = a === b && a === c && a === d ? 1 + Math.min(dp[i - 1], dp[i - w], dp[i - w - 1]) : 1;
    r.sq = Math.max(r.sq, dp[i]);
    if (seen[i]) continue;
    r.comps++; q[0] = i; seen[i] = 1;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const p = q[head];
      for (const j of [p - w, p + w, p % w ? p - 1 : -1, (p + 1) % w ? p + 1 : -1]) {
        if (!seen[j] && lab[j] === a) { seen[j] = 1; q[tail++] = j; }
      }
    }
  }
  for (const vertical of [false, true]) {
    const m = vertical ? w : h, l = vertical ? h : w;
    for (let i = 0; i <= m; i++) {
      let pa = -2, pb = -2, run = 0;
      for (let j = 0; j < l; j++) {
        const a = vertical ? at(i - 1, j) : at(j, i - 1);
        const b = vertical ? at(i, j) : at(j, i);
        run = (a === pa && b === pb) || (a >= 0 && b >= 0 && a === pb && b === pa) ? run + 1 : 1;
        pa = a; pb = b;
        if (a === b) continue;
        if (a < 0 || b < 0) {
          const r = rooms[Math.max(a, b)];
          r.ext = Math.max(r.ext, run);
        } else if (contacts[a][b] < run) contacts[a][b] = contacts[b][a] = run;
      }
    }
  }
  return { rooms, contacts };
}

export type Shape = ReturnType<typeof measure>['rooms'][number];
export function reachable(types: string[], edges: number[][]) {
  if (types.filter(t => t === '현관').length !== 1 || edges.some(([a,b]) =>
    a === b || !types[a] || !types[b] || types[a] === NO_ACCESS || types[b] === NO_ACCESS)) return false;
  const seen = new Set([types.indexOf('현관')]);
  for (const i of seen) for (const [a,b] of edges) {
    if (a === i) seen.add(b);
    if (b === i) seen.add(a);
  }
  return types.every((t, i) => t === NO_ACCESS || seen.has(i));
}

export function inspectLayout(layout: Layout, cells: number[]) {
  const { nx, ny, types, edges, band, lab } = layout;
  const tiling = lab.length === nx * ny && cells.length === lab.length && lab.every((a, i) =>
    cells[i] ? Number.isInteger(a) && a >= 0 && a < types.length : a === -1);
  if (!tiling) throw new Error('외곽 칸과 실 배치 불일치');
  const { rooms, contacts } = measure(layout, types.length);
  if (rooms.some(r => !r.area)) throw new Error('빈 실');
  const totals = sumCosts(cells);
  const runs = edges.map(([a, b]) => contacts[a][b]);
  const hard = { tiling, connected: rooms.every(r => r.comps === 1), graph: runs.every(x => x >= 1),
    entry: rooms[types.indexOf('현관')]?.ext > 0, reach: reachable(types, edges) && runs.every(x => x >= 1),
    daylight: rooms.every((r,i) => !exterior(types[i]) || types[i] === '현관' || r.ext > 0) };
  return { hard, rooms, runs, totals };
}
