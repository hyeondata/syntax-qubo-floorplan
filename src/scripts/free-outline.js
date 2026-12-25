import { livingStudy } from '../browser/ml-study.js';
// 자유 외곽 입력 페이지(src/pages/free/index.astro): 외곽 그리기·좌표 입력·조건·시간 설정 → 실행 페이지(free/run/?…)로 넘김.
// 계산은 남쪽이 아래가 되게 외곽을 돌려 한다. unrotate는 결과 칸 격자를 사용자가 그린 방향으로 되돌린다(실행 페이지에서 씀).
import compositionTable from '../../data/composition-table.json' with { type: 'json' };
import { bandOf, GRID_RATIO, polyArea } from '../browser/stage1.ts';

const BASE = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
import hands from '../../data/hand-outlines.json' with { type:'json' };
const preset = (unit) => hands.cases.find(c => c.unit === unit).poly;
const PRESETS = { rect:preset('rect84'), L:preset('L84'), T:preset('T74') };
export const SOUTHS = ['down', 'up', 'left', 'right'];
export const TIME_DEFAULT = { total: 240, f2: 45 };
const snap = (v) => Math.round(v * 2) / 2;
const fmt = (v) => String(Math.round(v * 100) / 100);

/** 칸 배열(길이 nx·ny)을 반시계 방향 90°로 한 번: 새 (i', j') = 옛 (nx−1−j', i'). */
function ccw(arr, nx, ny) {
  const out = new Array(nx * ny);
  for (let j2 = 0; j2 < nx; j2++) for (let i2 = 0; i2 < ny; i2++) out[j2 * ny + i2] = arr[i2 * nx + (nx - 1 - j2)];
  return out;
}
/** 계산 결과 격자를 사용자 방향으로 되돌림(시계 방향 rot번 돌렸으니 반시계 rot번). */
export function unrotate(g, rot) {
  let { nx, ny, lab, cells, corr, s2 } = g;
  for (let r = 0; r < rot; r++) {
    lab = ccw(lab, nx, ny);
    cells = ccw(cells, nx, ny);
    if (corr) corr = ccw(corr, nx, ny);
    if (s2) s2 = ccw(s2, nx, ny);
    [nx, ny] = [ny, nx];
  }
  return { nx, ny, lab, cells, corr, s2 };
}

export function parseCoords(text) {
  return text
    .split(/\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.split(/[\s,]+/).map(Number))
    .filter((p) => p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map((p) => [p[0], p[1]]);
}

/** 실행 입력 → 쿼리 문자열. p = "x,y;x,y…", a = 추정 실내 면적, s = 남쪽, seed, t = 총 초, f = 2단계 시간 비율,
 *  d = 1이면 결정적 실험 모드. */
export function runQuery({ poly, area, south, seed, time = TIME_DEFAULT, det = false, stage23 = 'ml', living }) {
  const q = new URLSearchParams({ p: poly.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(';'), a: String(area), s: south, seed: String(seed), t: String(time.total), f: String(time.f2) });
  if (det) q.set('d', '1');
  if (!['base','ml'].includes(stage23)) throw new Error('배치 방식은 base 또는 ml이어야 합니다.');
  q.set('stage23',stage23);
  if (living) q.set('living', livingStudy(living,stage23).name);
  return q.toString();
}
/** 쿼리 문자열 → 실행 입력(잘못된 값은 오류). */
export function readQuery(search) {
  const q = new URLSearchParams(search);
  const poly = (q.get('p') || '').split(';').filter(Boolean).map((s) => s.split(',').map(Number));
  if (poly.length < 4 || poly.some((p) => p.length !== 2 || !p.every(Number.isFinite))) throw new Error('외곽 좌표(p)가 없거나 잘못되었습니다.');
  const area = Number(q.get('a')), seed = Number(q.get('seed') ?? 1), south = q.get('s') || 'down';
  if (!(area > 0)) throw new Error('면적(a)이 잘못되었습니다.');
  if (!SOUTHS.includes(south)) throw new Error('남쪽(s)이 잘못되었습니다.');
  const f2 = Number(q.get('f') ?? TIME_DEFAULT.f2);
  if (!Number.isFinite(f2)) throw new Error('2단계 시간 비율(f)은 숫자 하나여야 합니다.');
  const time = { total: Number(q.get('t') ?? TIME_DEFAULT.total), f2 };
  const stage23 = q.get('stage23') ?? 'ml';
  if (!['base','ml'].includes(stage23)) throw new Error('배치 방식은 base 또는 ml이어야 합니다.');
  const study = livingStudy(q.get('living'),stage23);
  return { ...(study ? { living:study.name } : {}), stage23, poly, area, south,
    seed: Number.isFinite(seed) ? seed : 1, time, ...(q.get('d') === '1' ? { det: true } : {}) };
}
/** 퍼센트 시간 설정 → budget.ts BudgetSpec. */
export const budgetOf = (time) => ({ total: time.total, f2: time.f2 / 100 });

/** 시간 설정 검사·첫 시도 배분 미리보기(1단계 몇 초는 빼지 않은 어림). 잘못되면 오류 문구. */
export function timePlan(time) {
  const { total, f2 } = time;
  if (!(total >= 30)) return { error: '총 시간은 30초 이상이어야 합니다' };
  if (!(Number.isFinite(f2) && f2 >= 5 && f2 <= 95)) return { error: '2단계 비율은 5–95%로 넣어 주세요' };
  const s2 = Math.round((total * f2) / 100);
  return { s2, s3: total - s2 };
}
export function compositionOf(area) {
  if (!(area >= 30 && area <= 200)) return { error: '추정 실내 면적은 30–200㎡로 넣어 주세요' };
  const band = bandOf(area), c = compositionTable.areaOnly.find((x) => x.band === band);
  if (!c?.default) return { band, error: `면적 구간 ${band}㎡의 실 구성 표가 없습니다` };
  const [b, baths, dress, multi] = c.default.split('|');
  const text = `침실 ${b} · 욕실 ${baths}${dress === 'true' ? ' · 드레스룸' : ''}${multi === 'true' ? ' · 다목적공간' : ''}`;
  if (+b < 2 || +b > 4) return { band, text, error: `면적 구간 ${band}㎡의 기본 실 구성(침실 ${b})은 지원 범위(침실 2–4) 밖입니다` };
  return { band, text };
}
const minSec = (s) => (s >= 60 && s % 60 === 0 ? `${s / 60}분` : s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`);

export function initFree(root) {
  if (!root) return;
  const $ = (s) => root.querySelector(s);
  const svg = $('[data-canvas]'), coords = $('[data-coords]'), runBtn = $('[data-run]'), msg = $('[data-msg]');
  let pts = [], closed = false, hover = null;

  const ortho = () => $('[data-ortho]').checked;
  const sync = () => { coords.value = pts.map(([x, y]) => `${fmt(x)}, ${fmt(y)}`).join('\n'); };
  const time = () => ({ total: Number($('[data-total]').value), f2: Number($('[data-f2]').value) });
  const syncSouth = () => root.querySelectorAll('[data-south-btn]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.southBtn === $('[data-south]').value)));
  const ready = () => {
    const T = time(), tp = timePlan(T), area = Number($('[data-area]').value), comp = compositionOf(area);
    $('[data-time-sum]').textContent = minSec(T.total);
    root.querySelectorAll('[data-time-preset]').forEach((x) => x.setAttribute('aria-pressed', String(Number(x.dataset.timePreset) === T.total)));
    if (tp.error) {
      $('[data-time-plan]').textContent = tp.error;
      ['s2', 's3'].forEach((k) => { $(`[data-split-${k}]`).style.width = '0'; });
    } else {
      $('[data-split-s2]').style.width = `${(100 * tp.s2) / T.total}%`;
      $('[data-split-s3]').style.width = `${(100 * tp.s3) / T.total}%`;
      $('[data-time-plan]').innerHTML = `<i class="k" style="background:var(--series-1)"></i>2단계 약 ${tp.s2}초<i class="k" style="background:var(--series-3)"></i>3단계 약 ${tp.s3}초(2단계에서 남은 시간을 더해 씁니다)<br>실 구성을 바꿔 한 번 더 시도하면 최대 ${minSec(2 * T.total)}까지 걸립니다.`;
    }
    $('[data-area-info]').innerHTML = comp.error ? `<span style="color:var(--critical-text)">${comp.error}</span>` : `<b>${comp.band}㎡</b> 구간의 기본 실 구성: <b>${comp.text}</b>`;
    const A = closed && pts.length >= 3 ? Math.abs(polyArea(pts)) : 0;
    $('[data-shape-info]').textContent = !pts.length ? '외곽을 그려 주세요' : !closed ? `꼭짓점 ${pts.length}개 · 그리는 중` : `꼭짓점 ${pts.length}개 · 그린 면적 ${A.toFixed(1)}㎡ → 벽 포함 ${(area * GRID_RATIO).toFixed(1)}㎡로 조정`;
    const why = !(closed && pts.length >= 4) ? '꼭짓점을 4개 이상 찍고 외곽을 닫아 주세요.' : !(A > 0) ? '외곽 면적이 0입니다.' : comp.error ?? (tp.error ? `시간 설정: ${tp.error}` : '');
    msg.textContent = why;
    runBtn.disabled = !!why;
  };

  function draw() {
    const grid = [];
    for (let x = 0; x <= 20; x++) grid.push(`<line x1="${x}" y1="0" x2="${x}" y2="15" stroke="currentColor" stroke-opacity="0.12" stroke-width="${x % 5 ? 0.02 : 0.05}"/>`);
    for (let y = 0; y <= 15; y++) grid.push(`<line x1="0" y1="${y}" x2="20" y2="${y}" stroke="currentColor" stroke-opacity="0.12" stroke-width="${y % 5 ? 0.02 : 0.05}"/>`);
    const P = pts.map((p) => p.join(',')).join(' ');
    const shape = closed ? `<polygon points="${P}" fill="#f4c27a66" stroke="currentColor" stroke-width="0.08"/>` : `<polyline points="${P}${hover && pts.length ? ' ' + hover.join(',') : ''}" fill="none" stroke="currentColor" stroke-width="0.08" stroke-dasharray="${hover ? '0.2 0.1' : ''}"/>`;
    const dots = pts.map(([x, y], k) => `<circle cx="${x}" cy="${y}" r="${k === 0 && !closed ? 0.25 : 0.14}" fill="${k === 0 ? '#d0342c' : 'currentColor'}"/>`).join('');
    const south = { down: [10, 16.4, '남 ↓'], up: [10, -0.3, '남 ↑'], left: [-0.45, 7.5, '남←'], right: [20.45, 7.5, '남→'] }[$('[data-south]').value];
    svg.innerHTML = `${grid.join('')}${shape}${dots}<text x="${south[0]}" y="${south[1]}" font-size="0.5" text-anchor="middle" fill="#d0342c">${south[2]}</text>`;
    ready();
  }

  function at(ev) {
    const pt = svg.createSVGPoint();
    pt.x = ev.clientX; pt.y = ev.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    let x = snap(Math.min(20, Math.max(0, p.x))), y = snap(Math.min(15, Math.max(0, p.y)));
    if (ortho() && pts.length) {
      const [px, py] = pts[pts.length - 1];
      if (Math.abs(x - px) >= Math.abs(y - py)) y = py; else x = px;
    }
    return [x, y];
  }

  svg.addEventListener('pointermove', (ev) => { if (!closed) { hover = at(ev); draw(); } });
  svg.addEventListener('pointerleave', () => { hover = null; draw(); });
  svg.addEventListener('click', (ev) => {
    if (closed) return;
    const p = at(ev);
    const [fx, fy] = pts[0] || [];
    if (pts.length >= 3 && Math.hypot(p[0] - fx, p[1] - fy) < 0.6) close();
    else if (!pts.length || p[0] !== pts[pts.length - 1][0] || p[1] !== pts[pts.length - 1][1]) pts.push(p);
    sync(); draw();
  });
  function close() {
    // 직교로 그릴 때 마지막 점과 첫 점이 어긋나면 모서리 점 하나를 넣어 닫음
    const [lx, ly] = pts[pts.length - 1], [fx, fy] = pts[0];
    if (ortho() && lx !== fx && ly !== fy) pts.push([lx, fy]);
    closed = true; hover = null;
  }
  coords.addEventListener('input', () => { pts = parseCoords(coords.value); closed = pts.length >= 4; draw(); });
  $('[data-coords-example]')?.addEventListener('click', () => { coords.value = PRESETS.L.map(([x, y]) => `${x}, ${y}`).join('\n'); coords.dispatchEvent(new Event('input')); });
  root.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => { pts = PRESETS[b.dataset.preset].map((p) => p.slice()); closed = true; sync(); draw(); }));
  $('[data-undo]').addEventListener('click', () => { if (closed) closed = false; else pts.pop(); sync(); draw(); });
  $('[data-clear]').addEventListener('click', () => { pts = []; closed = false; sync(); draw(); });
  root.querySelectorAll('[data-south-btn]').forEach((x) => x.addEventListener('click', () => { $('[data-south]').value = x.dataset.southBtn; syncSouth(); draw(); }));
  root.querySelectorAll('[data-time-preset]').forEach((x) => x.addEventListener('click', () => { $('[data-total]').value = x.dataset.timePreset; ready(); }));
  $('[data-area]').addEventListener('input', () => { $('[data-area-range]').value = $('[data-area]').value; ready(); });
  $('[data-area-range]').addEventListener('input', () => { $('[data-area]').value = $('[data-area-range]').value; ready(); });
  $('[data-seed]').addEventListener('input', ready);
  root.querySelectorAll('[data-total],[data-f2]').forEach((el) => el.addEventListener('input', ready));

  // 실행 페이지의 "입력 수정"에서 돌아오면 같은 입력으로 채움
  let options = {};
  if (location.search) {
    try {
      const r = readQuery(location.search);
      options = r;
      $('[data-method]').value = r.stage23;
      pts = r.poly; closed = true; sync();
      $('[data-area]').value = r.area; $('[data-area-range]').value = r.area; $('[data-south]').value = r.south; $('[data-seed]').value = r.seed;
      $('[data-total]').value = r.time.total; $('[data-f2]').value = r.time.f2;
    } catch { /* 잘못된 주소는 빈 입력으로 */ }
  }

  runBtn.addEventListener('click', () => {
    const area = Number($('[data-area]').value);
    const stage23 = $('[data-method]').value;
    location.href = `${BASE}free/run/?${runQuery({ ...options, stage23, living: stage23 === 'ml' ? options.living : undefined, poly: pts, area, south: $('[data-south]').value, seed: Number($('[data-seed]').value) || 1, time: time() })}`;
  });

  syncSouth(); sync(); draw();
}
