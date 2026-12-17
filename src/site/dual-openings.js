// 문·창은 공유 벽이 한 직선으로 이어진 구간(칸 변)에만 놓는다. 좌표 m(외곽 상자 왼쪽 위 원점, y 아래로).
import { DOOR_WIDTH } from '../core/openings.js';
import { NO_ACCESS } from '../core/no-access.js';
import training from '../../data/ml-value.json' with { type:'json' };
const CELL = 0.3;
const PUBLIC = new Set(['현관', '거실', '주방', '기타']);
const BED = new Set(['침실', '안방']);
const WIN = Object.fromEntries(Object.entries(training.windows).map(([name,row])=>[name,row.ratio]));

export function sharedRuns({ lab, nx, ny }) {
  return cellOpenings({ lab, nx, ny, types: [], runsOnly: true });
}

/** 반환 { openings: [{ kind: 'door'|'opening'|'window', x1, y1, x2, y2, v, from(실 번호, 바깥 -1), to, entry? }], unreachable: [실 번호] }.
 *  doors = [[a, b], …]가 주어지면 규칙 대신 그 쌍에만 문(공용끼리는 개구부)을 낸다. */
export function cellOpenings({ lab, nx, ny, types, runsOnly = false, doors = null, ml = false }) {
  const at = (i, j) => (i < 0 || j < 0 || i >= nx || j >= ny ? -1 : lab[j * nx + i]);
  // 두 쪽(a < b, 바깥 -1)이 맞닿은 칸 변을 직선 구간으로 모은다.
  const runs = new Map();
  const push = (a, b, seg) => {
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (!runs.has(k)) runs.set(k, []);
    runs.get(k).push(seg);
  };
  for (let j = 0; j <= ny; j++) {
    let s = -1, pa = null, pb = null;
    for (let i = 0; i <= nx; i++) {
      const a = i < nx ? at(i, j - 1) : null, b = i < nx ? at(i, j) : null;
      const on = i < nx && a !== b && (a >= 0 || b >= 0);
      if (s >= 0 && (!on || a !== pa || b !== pb)) (push(pa, pb, { v: false, x1: s * CELL, y1: j * CELL, x2: i * CELL, y2: j * CELL, len: (i - s) * CELL }), (s = -1));
      if (on && s < 0) (s = i), (pa = a), (pb = b);
    }
  }
  for (let i = 0; i <= nx; i++) {
    let s = -1, pa = null, pb = null;
    for (let j = 0; j <= ny; j++) {
      const a = j < ny ? at(i - 1, j) : null, b = j < ny ? at(i, j) : null;
      const on = j < ny && a !== b && (a >= 0 || b >= 0);
      if (s >= 0 && (!on || a !== pa || b !== pb)) (push(pa, pb, { v: true, x1: i * CELL, y1: s * CELL, x2: i * CELL, y2: j * CELL, len: (j - s) * CELL }), (s = -1));
      if (on && s < 0) (s = j), (pa = a), (pb = b);
    }
  }
  if (runsOnly) return runs;
  const longest = (a, b) => (runs.get(a < b ? `${a}|${b}` : `${b}|${a}`) || []).slice().sort((p, q) => q.len - p.len)[0] || null;
  const span = (seg, width, center) => {
    const w = Math.min(width, seg.len - 0.1);
    // ML의 1칸 맞닿음도 기호로 나타낸다. 실제 시공 가능한 유효폭을 뜻하지 않는다.
    if (w <= (ml ? 0 : 0.3)) return null;
    const off = center || seg.len < w + 0.3 ? (seg.len - w) / 2 : 0.15;
    return seg.v ? { v: true, x1: seg.x1, y1: seg.y1 + off, x2: seg.x1, y2: seg.y1 + off + w } : { v: false, x1: seg.x1 + off, y1: seg.y1, x2: seg.x1 + off + w, y2: seg.y1 };
  };
  const n = types.length;
  const openings = [];
  const links = [];
  const neighbors = (r) => types.map((_, o) => ({ o, seg: o === r || types[o] === NO_ACCESS ? null : longest(r, o) })).filter((x) => x.seg && x.seg.len > 0.6 + 1e-9);

  const ent = types.indexOf('현관');
  if (ent >= 0) {
    const ext = longest(-1, ent);
    const s = ext && span(ext, DOOR_WIDTH.현관, true);
    if (s) openings.push({ kind: 'door', ...s, from: -1, to: ent, entry: true });
  }
  if (doors) {
    for (const [a0, b0] of doors) {
      if (types[a0] === NO_ACCESS || types[b0] === NO_ACCESS) continue;
      const seg = longest(a0, b0);
      if (!seg) continue;
      const pubA = PUBLIC.has(types[a0]), pubB = PUBLIC.has(types[b0]);
      if (pubA && pubB) {
        const s = (ml || seg.len > 0.8) && span(seg, Math.min(seg.len - 0.2, 1.6), true);
        if (s) (openings.push({ kind: 'opening', ...s, from: a0, to: b0 }), links.push([a0, b0]));
        continue;
      }
      const [from, to] = pubA ? [a0, b0] : pubB ? [b0, a0] : [Math.min(a0, b0), Math.max(a0, b0)];
      const s = span(seg, DOOR_WIDTH[types[to]] || 0.9, false);
      if (s) (openings.push({ kind: 'door', ...s, from, to }), links.push([from, to]));
    }
  }
  for (let a = 0; a < n && !doors; a++)
    for (let b = a + 1; b < n; b++) {
      if (!PUBLIC.has(types[a]) || !PUBLIC.has(types[b])) continue;
      const seg = longest(a, b);
      const s = seg && seg.len > 0.8 && span(seg, Math.min(seg.len - 0.2, 1.6), true);
      if (s) (openings.push({ kind: 'opening', ...s, from: a, to: b }), links.push([a, b]));
    }
  const viaDress = new Set(); // 안방이 드레스룸을 거쳐 들어가면 그 드레스룸은 안방 쪽 문을 쓰지 않는다
  const priority = (t, r) => (t === '드레스룸' ? (viaDress.has(r) ? ['기타', '거실', '주방', '현관'] : ['안방', '기타', '거실', '주방', '현관']) : t === '화장실' ? ['기타', '거실', '현관', '주방', '안방'] : t === '안방' ? ['기타', '거실', '현관', '주방', '드레스룸'] : ['기타', '거실', '현관', '주방']);
  const order = types.map((_, r) => r).sort((a, b) => (types[b] === '안방') - (types[a] === '안방')); // 안방 먼저
  for (const r of doors ? [] : order) {
    if (PUBLIC.has(types[r]) || types[r] === NO_ACCESS) continue;
    const ns = neighbors(r);
    let chosen = null;
    for (const want of priority(types[r], r)) {
      chosen = ns.filter(({ o }) => types[o] === want).sort((p, q) => q.seg.len - p.seg.len)[0];
      if (chosen) break;
    }
    if (chosen && types[r] === '안방' && types[chosen.o] === '드레스룸') viaDress.add(chosen.o);
    if (!chosen && !BED.has(types[r])) chosen = ns.filter(({ o }) => !BED.has(types[o])).sort((p, q) => q.seg.len - p.seg.len)[0];
    if (!chosen) continue;
    const s = span(chosen.seg, DOOR_WIDTH[types[r]] || 0.9, false);
    if (s) (openings.push({ kind: 'door', ...s, from: chosen.o, to: r }), links.push([chosen.o, r]));
  }
  for (let r = 0; r < n; r++) {
    if (!WIN[types[r]] || openings.some((o) => o.entry && o.to === r)) continue;
    const ext = longest(-1, r);
    if (!ext || ext.len < 0.9 - 1e-9) continue;
    const s = span(ext, Math.max(0.6, CELL * Math.sqrt(lab.filter(t=>t===r).length) * WIN[types[r]]), true);
    if (s) openings.push({ kind: 'window', ...s, from: -1, to: r });
  }
  const seen = new Set(ent >= 0 && openings.some((o) => o.entry) ? [ent] : []);
  const q = [...seen];
  while (q.length) {
    const u = q.shift();
    for (const [a, b] of links) for (const [x, y] of [[a, b], [b, a]]) if (x === u && !seen.has(y)) (seen.add(y), q.push(y));
  }
  const unreachable = types.map((_, r) => r).filter((r) => !seen.has(r) && types[r] !== NO_ACCESS);
  return { openings, unreachable };
}

/** 문 후보: 두 실이 칸 변 직선 구간으로 minRun(m) 이상 맞닿은 쌍 [a, b](a < b). */
export function doorCandidates({ lab, nx, ny }, minRun = 0.9) {
  const out = [];
  for (const [k, segs] of sharedRuns({ lab, nx, ny })) {
    const [a, b] = k.split('|').map(Number);
    if (a < 0 || b < 0) continue;
    if (Math.max(...segs.map((s) => s.len)) >= minRun - 1e-9) out.push([a, b]);
  }
  return out.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
}
