// 실 = 같은 줄의 연속 칸을 한 사각형으로 묶어 칠하고, 라벨이 다른 칸 사이에만 벽 선을 긋는다.
import { NO_ACCESS } from '../core/no-access.js';
export const ROOM_COLORS = {
  거실: '#f4c27a', 안방: '#7fb3e6', 침실: '#a9cdf0', 주방: '#f29b8f', 화장실: '#9fd8c8',
  현관: '#c9b3e6', 드레스룸: '#e6d58f', 다목적공간: '#d9a8c8', 기타: '#cfcfcf',
};
const CELL = 0.3;
export const NO_ACCESS_FILL = 'url(#noaccess)';
const NO_ACCESS_DEF = '<defs><pattern id="noaccess" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#d6d5dc"/><line x1="0" y1="0" x2="0" y2="6" stroke="#8f8d9c" stroke-width="1.5"/></pattern></defs>';
const roomFill = (t) => (t === NO_ACCESS ? NO_ACCESS_FILL : ROOM_COLORS[t] ?? '#ddd');

const open = (W, H) => `<svg viewBox="-4 -4 ${W + 8} ${H + 8}" width="${W + 8}" height="${H + 8}" role="img" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">`;
/** 외곽 마스크 윤곽(칸 변 중 안·밖 경계) 경로. */
function maskPath(cells, nx, ny, s) {
  const inn = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && !!cells[j * nx + i];
  const seg = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) if (inn(i, j - 1) !== inn(i, j)) seg.push(`M${i * s} ${j * s}h${s}`);
  for (let i = 0; i <= nx; i++) for (let j = 0; j < ny; j++) if (inn(i - 1, j) !== inn(i, j)) seg.push(`M${i * s} ${j * s}v${s}`);
  return seg.join('');
}
const fillMask = (cells, nx, ny, s, fill) => {
  const out = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (cells[j * nx + i]) { let e = i; while (e + 1 < nx && cells[j * nx + e + 1]) e++; out.push(`<rect x="${i * s}" y="${j * s}" width="${(e - i + 1) * s}" height="${s}" fill="${fill}"/>`); i = e; }
  return out.join('');
};

/** 생성 과정 ① 외곽: 고른 외곽(전용면적에 맞춘 0.3 m 칸)과 외곽 상자. */
export function maskSvg({ nx, ny, cells }, s = 8) {
  const W = nx * s, H = ny * s;
  return `${open(W, H)}<rect x="0" y="0" width="${W}" height="${H}" fill="none" stroke="#9a98a8" stroke-dasharray="4 3"/>${fillMask(cells, nx, ny, s, '#ecebf3')}<path d="${maskPath(cells, nx, ny, s)}" stroke="#2b2a33" stroke-width="2" fill="none"/></svg>`;
}

/** 생성 과정 ② 1단계 그래프: 실 = 점(최종 도면의 실 중심 자리), 맞닿음 = 선. */
export function graphSvg({ lab, types, nx, ny, cells, edges }, s = 8) {
  const W = nx * s, H = ny * s;
  const c = types.map((_, r) => { let n = 0, x = 0, y = 0; for (let k = 0; k < lab.length; k++) if (lab[k] === r) (n++, (x += k % nx), (y += Math.floor(k / nx))); return n ? [((x / n) + 0.5) * s, ((y / n) + 0.5) * s] : [W / 2, H / 2]; });
  const lines = edges.map(([a, b]) => `<line x1="${c[a][0].toFixed(1)}" y1="${c[a][1].toFixed(1)}" x2="${c[b][0].toFixed(1)}" y2="${c[b][1].toFixed(1)}" stroke="#6b6880" stroke-width="1.4"/>`).join('');
  const nodes = types.map((t, r) => t === NO_ACCESS ? '' : `<circle cx="${c[r][0].toFixed(1)}" cy="${c[r][1].toFixed(1)}" r="${Math.max(5, s * 0.9)}" fill="${ROOM_COLORS[t] ?? '#ddd'}" stroke="#2b2a33"/><text x="${c[r][0].toFixed(1)}" y="${(c[r][1] - Math.max(7, s)).toFixed(1)}" text-anchor="middle" font-size="${Math.max(9, s * 1.1)}" fill="#1a1922">${t}</text>`).join('');
  return `${open(W, H)}${fillMask(cells, nx, ny, s, '#f4f3f8')}${lines}${nodes}</svg>`;
}

/** 생성 과정 ③ 외곽 상자 안 직교 쌍대: 실 조각과 보조 방(빗금, 실 번호 < 0)을 상자 전체에 채운 상태(자르기 전), 점선 = 외곽. */
export function boxSvg({ box, types, nx, ny, cells }, s = 8) {
  const W = nx * s, H = ny * s;
  const rects = box.map(([x0, y0, x1, y1, o]) => `<rect x="${x0 * s}" y="${y0 * s}" width="${(x1 - x0) * s}" height="${(y1 - y0) * s}" fill="${o >= 0 ? roomFill(types[o]) : 'url(#hatch)'}" stroke="#2b2a33" stroke-width="1"/>`).join('');
  return `${open(W, H)}<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#e4e3ea"/><line x1="0" y1="0" x2="0" y2="6" stroke="#a5a3b3" stroke-width="2"/></pattern></defs>${types.includes(NO_ACCESS) ? NO_ACCESS_DEF : ''}<rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>${rects}<path d="${maskPath(cells, nx, ny, s)}" stroke="#d0342c" stroke-width="2" stroke-dasharray="5 3" fill="none"/></svg>`;
}

/** lab(칸별 실 번호, 외곽 밖 −1), types, nx, ny, mask(cells) → SVG 문자열. s = 칸 한 변 픽셀. openings(cellOpenings)를 주면 완성 도면(외벽 굵게, 문·창).
 *  corr = '0'/'1' 문자열(칸별): 거실 중 복도로 표시할 칸. */
export const CORRIDOR_COLOR = '#e6dcc0';
export function planSvg({ lab, types, nx, ny, cells, openings = null, corr = null, showCorr = false }, s = 12) {
  // showCorr = false(기본, 설계 도면식): 통로를 거실과 같은 색으로 합쳐 그리고 거실 이름표에 '통로 포함, 거실부 ○㎡'.
  const hasC = !!corr && corr.includes('1');
  const isC = (k) => showCorr && hasC && corr[k] === '1';
  const W = nx * s, H = ny * s, parts = [];
  parts.push(`<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">`);
  if (types.includes(NO_ACCESS)) parts.push(NO_ACCESS_DEF);
  for (let j = 0; j < ny; j++) {
    let i = 0;
    while (i < nx) {
      const k = j * nx + i, v = lab[k];
      let e = i;
      while (e + 1 < nx && lab[j * nx + e + 1] === v && !!cells[j * nx + e + 1] === !!cells[k] && isC(j * nx + e + 1) === isC(k)) e++;
      const fill = v >= 0 ? (isC(k) ? CORRIDOR_COLOR : roomFill(types[v])) : cells[k] ? '#ffffff' : 'var(--surface-2)';
      parts.push(`<rect x="${i * s}" y="${j * s}" width="${(e - i + 1) * s}" height="${s}" fill="${fill}"/>`);
      i = e + 1;
    }
  }
  const seg = [];
  const lb = (i, j) => (i < 0 || j < 0 || i >= nx || j >= ny ? -2 : lab[j * nx + i]);
  for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) { const a = lb(i, j - 1), b = lb(i, j); if (a !== b && (a >= 0 || b >= 0)) seg.push(`M${i * s} ${j * s}h${s}`); }
  for (let i = 0; i <= nx; i++) for (let j = 0; j < ny; j++) { const a = lb(i - 1, j), b = lb(i, j); if (a !== b && (a >= 0 || b >= 0)) seg.push(`M${i * s} ${j * s}v${s}`); }
  parts.push(`<path d="${seg.join('')}" stroke="#2b2a33" stroke-width="1.6" fill="none" stroke-linecap="square"/>`);
  if (showCorr && hasC) {  // 거실과 그 통로 부분 사이 점선
    const cs = [];
    for (let j = 1; j < ny; j++) for (let i = 0; i < nx; i++) { const a = (j - 1) * nx + i, b = j * nx + i; if (lab[a] === lab[b] && lab[a] >= 0 && isC(a) !== isC(b)) cs.push(`M${i * s} ${j * s}h${s}`); }
    for (let i = 1; i < nx; i++) for (let j = 0; j < ny; j++) { const a = j * nx + i - 1, b = j * nx + i; if (lab[a] === lab[b] && lab[a] >= 0 && isC(a) !== isC(b)) cs.push(`M${i * s} ${j * s}v${s}`); }
    if (cs.length) parts.push(`<path d="${cs.join('')}" stroke="#8a7a50" stroke-width="1" stroke-dasharray="3 3" fill="none"/>`);
  }
  if (openings) {
    // 완성 도면: 외벽 굵게, 문 = 벽을 지우고 여닫이 호, 개구부 = 벽 지움(점선), 창 = 바깥 벽 위 이중선
    const EW = Math.max(2.5, s * 0.32);
    const ext = [];
    for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) { const a = lb(i, j - 1), b = lb(i, j); if (a !== b && (a < 0 || b < 0) && (a >= 0 || b >= 0)) ext.push(`M${i * s} ${j * s}h${s}`); }
    for (let i = 0; i <= nx; i++) for (let j = 0; j < ny; j++) { const a = lb(i - 1, j), b = lb(i, j); if (a !== b && (a < 0 || b < 0) && (a >= 0 || b >= 0)) ext.push(`M${i * s} ${j * s}v${s}`); }
    parts.push(`<path d="${ext.join('')}" stroke="#2b2a33" stroke-width="${EW}" fill="none" stroke-linecap="square"/>`);
    const k = s / CELL;
    for (const o of openings) {
      const x1 = o.x1 * k, y1 = o.y1 * k, x2 = o.x2 * k, y2 = o.y2 * k, L = Math.hypot(x2 - x1, y2 - y1);
      const gap = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#fff" stroke-width="${EW + 1}"/>`;
      if (o.kind === 'window') {
        const g = EW / 3, [dx, dy] = o.v ? [g, 0] : [0, g];
        parts.push(`${gap}<line x1="${x1 - dx}" y1="${y1 - dy}" x2="${x2 - dx}" y2="${y2 - dy}" stroke="#2f6fbf" stroke-width="1.8"/><line x1="${x1 + dx}" y1="${y1 + dy}" x2="${x2 + dx}" y2="${y2 + dy}" stroke="#2f6fbf" stroke-width="1.8"/>`);
      } else if (o.kind === 'opening') parts.push(`${gap}<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#8c8a99" stroke-width="1" stroke-dasharray="2 2"/>`);
      else {
        // 문은 들어가는 실(to) 쪽으로 연다: 문 가운데에서 to 실 칸이 있는 쪽
        const mx = (o.x1 + o.x2) / 2 / CELL, my = (o.y1 + o.y2) / 2 / CELL;
        const into = o.v ? (lb(Math.round(mx), Math.floor(my)) === o.to ? 1 : -1) : (lb(Math.floor(mx), Math.round(my)) === o.to ? 1 : -1);
        // 문짝 = 경첩(x1, y1)에서 실 쪽으로 L, 호 = 경첩 중심 반지름 L로 문짝 끝 → 문 끝(x2, y2)
        const [ux, uy] = o.v ? [into, 0] : [0, into];
        const a0 = Math.atan2(uy, ux), a1 = Math.atan2(y2 - y1, x2 - x1);
        let da = a1 - a0;
        while (da > Math.PI) da -= 2 * Math.PI;
        while (da < -Math.PI) da += 2 * Math.PI;
        const pts = Array.from({ length: 9 }, (_, t) => { const a = a0 + (da * t) / 8; return `${(x1 + L * Math.cos(a)).toFixed(1)} ${(y1 + L * Math.sin(a)).toFixed(1)}`; });
        parts.push(`${gap}<line x1="${x1}" y1="${y1}" x2="${(x1 + ux * L).toFixed(1)}" y2="${(y1 + uy * L).toFixed(1)}" stroke="#2b2a33" stroke-width="1.2"/><polyline points="${pts.join(' ')}" stroke="#2b2a33" stroke-width="0.8" fill="none"/>`);
      }
    }
  }
  const count = {};
  types.forEach((t) => (count[t] = (count[t] || 0) + 1));
  const seen = {};
  // 이름표 자리 = 그 실에서 다른 실·바깥까지 가장 먼 칸(ㄱ·U자 실의 무게중심이 다른 실에 떨어지는 것을 막음)
  const dist = new Int32Array(lab.length).fill(-1), q = [];
  for (let k = 0; k < lab.length; k++) {
    const i = k % nx, j = Math.floor(k / nx);
    if (lab[k] >= 0 && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([di, dj]) => lb(i + di, j + dj) !== lab[k])) (dist[k] = 0), q.push(k);
  }
  for (let h = 0; h < q.length; h++) {
    const k = q[h], i = k % nx, j = Math.floor(k / nx);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = i + di, y = j + dj; if (lb(x, y) === lab[k]) { const m = y * nx + x; if (dist[m] < 0) (dist[m] = dist[k] + 1), q.push(m); } }
  }
  types.forEach((t, r) => {
    let n = 0, mx = 0, my = 0, best = -1;
    for (let k = 0; k < lab.length; k++) if (lab[k] === r) (n++, (mx += k % nx), (my += Math.floor(k / nx)), (best = Math.max(best, dist[k])));
    if (!n) return;
    (mx /= n), (my /= n);
    let sx = 0, sy = 0, dmin = Infinity;
    for (let k = 0; k < lab.length; k++) if (lab[k] === r && dist[k] === best) { const d = (k % nx - mx) ** 2 + (Math.floor(k / nx) - my) ** 2; if (d < dmin) (dmin = d), (sx = k % nx), (sy = Math.floor(k / nx)); }
    seen[t] = (seen[t] || 0) + 1;
    const name = count[t] > 1 ? `${t}${seen[t]}` : t;
    const cx = (sx + 0.5) * s, cy = (sy + 0.5) * s;
    const nc = hasC ? lab.reduce((m, v, k) => m + (v === r && corr[k] === '1' ? 1 : 0), 0) : 0;
    const sub = nc && !showCorr ? `<tspan x="${cx.toFixed(1)}" dy="1.15em" font-size="${Math.max(7, s * 0.6)}">(통로 포함, 거실부 ${((n - nc) * CELL * CELL).toFixed(1)}㎡)</tspan>` : '';
    parts.push(`<text x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="middle" font-size="${Math.max(9, s * 0.85)}" fill="#1a1922"><tspan x="${cx.toFixed(1)}" dy="-0.2em">${name}</tspan><tspan x="${cx.toFixed(1)}" dy="1.15em">${(n * CELL * CELL).toFixed(1)}㎡</tspan>${sub}</text>`);
  });
  if (showCorr && hasC) {  // 통로 덩어리마다(4칸 이상) 가장 안쪽 칸에 '통로'
    const seenC = new Uint8Array(lab.length);
    for (let k0 = 0; k0 < lab.length; k0++) {
      if (seenC[k0] || corr[k0] !== '1' || lab[k0] < 0) continue;
      const comp = [k0]; seenC[k0] = 1;
      for (let h = 0; h < comp.length; h++) {
        const k = comp[h], i = k % nx, j = Math.floor(k / nx);
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = i + di, y = j + dj; if (x < 0 || y < 0 || x >= nx || y >= ny) continue; const m = y * nx + x; if (!seenC[m] && corr[m] === '1' && lab[m] === lab[k0]) (seenC[m] = 1), comp.push(m); }
      }
      if (comp.length < 4) continue;
      const inC = new Set(comp), d = new Map(), q2 = [];
      for (const k of comp) { const i = k % nx, j = Math.floor(k / nx); if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([di, dj]) => !inC.has((j + dj) * nx + i + di) || i + di < 0 || i + di >= nx)) (d.set(k, 0), q2.push(k)); }
      for (let h = 0; h < q2.length; h++) { const k = q2[h], i = k % nx, j = Math.floor(k / nx); for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const m = (j + dj) * nx + i + di; if (inC.has(m) && !d.has(m)) (d.set(m, d.get(k) + 1), q2.push(m)); } }
      let bk = comp[0];
      for (const k of comp) if (d.get(k) > d.get(bk)) bk = k;
      parts.push(`<text x="${((bk % nx + 0.5) * s).toFixed(1)}" y="${((Math.floor(bk / nx) + 0.5) * s).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-size="${Math.max(8, s * 0.65)}" fill="#6b5d35">통로</text>`);
    }
  }
  parts.push('</svg>');
  return parts.join('');
}
