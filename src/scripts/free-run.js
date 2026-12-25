import { planSvg, maskSvg, graphSvg, ROOM_COLORS } from '../site/dual-plan-svg.js';
import { cellOpenings } from '../site/dual-openings.js';
import { readQuery, runQuery, unrotate, budgetOf } from './free-outline.js';

const BASE = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
const ARROW = { 0: '↓', 1: '→', 2: '↑', 3: '←' };
const SOUTH_KO = { down: '아래', up: '위', left: '왼쪽', right: '오른쪽' };
const s1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** 배치 없이 접근 그래프만: 실을 원 위에 놓고(현관 맨 위) 문을 선으로. */
function graphOnlySvg(types, edges) {
  const n = types.length, W = 420, H = 420, cx = W / 2, cy = H / 2, R = 160;
  const e0 = Math.max(0, types.indexOf('현관'));
  const pos = types.map((_, i) => { const a = -Math.PI / 2 + (2 * Math.PI * ((i - e0 + n) % n)) / n; return [cx + R * Math.cos(a), cy + R * Math.sin(a)]; });
  const lines = edges.map(([a, b]) => `<line x1="${pos[a][0].toFixed(1)}" y1="${pos[a][1].toFixed(1)}" x2="${pos[b][0].toFixed(1)}" y2="${pos[b][1].toFixed(1)}" stroke="#6b6880" stroke-width="1.6"/>`).join('');
  const nodes = types.map((t, i) => `<circle cx="${pos[i][0].toFixed(1)}" cy="${pos[i][1].toFixed(1)}" r="16" fill="${ROOM_COLORS[t] ?? '#ddd'}" stroke="#2b2a33"/><text x="${pos[i][0].toFixed(1)}" y="${(pos[i][1] + 4).toFixed(1)}" text-anchor="middle" font-size="11" fill="#1a1922">${t}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${lines}${nodes}</svg>`;
}

/** 5백분위 단위의 순위. 0은 가장 낮은 구간의 중간 순위가 2.5% 미만이라는 뜻이다. */
const rankText = (p) => (p < 5 ? '가장 낮은 5% 안에 듭니다' : `약 ${Math.round(p)}백분위입니다`);

/** 실행 기록: 사건마다 작은 요약을 window.__freeLog에 쌓는다. 화면에는 나오지 않고, 헤드리스 실행기가 읽어 간다. */
export function eventSummary(e, at) {
  const pick = (p) => p && { status: p.status, compStep: p.compStep, band: p.band, key: p.key, types: p.types, edges: p.edges, fin: p.fin, fails: p.fails, viol: p.viol, seed: p.seed };
  const s = { t: e.t, at, step: e.step, sec: e.sec };
  if (e.t === 's1') Object.assign(s, { tied: e.tied, graphs: e.full?.graphs?.length ?? 0 }, e.full?.s1stats ? { stats: e.full.s1stats } : {});
  if (e.t === 's2done') Object.assign(s, { pass: !!e.d2, fb: e.fb ? e.fb.fails : null, why: e.why ?? null, tries: e.d2?.tries ?? e.fb?.tries ?? null });
  if (e.t === 's2done' && (e.d2 || e.fb)) {
    const d = e.d2 ?? e.fb;
    Object.assign(s, { ml:d.ml, obj:d.obj, lab:d.lab, edges:d.edges, types:d.types, band:d.band });
  }
  if (e.t === 's3seed') Object.assign(s, { seed: e.seed, ok: e.ok, viol: e.viol, fin: e.fin, error: e.error ?? null });
  if (e.t === 's3done') Object.assign(s, { ok: e.ok, why: e.why });
  if (e.t === 'end') Object.assign(s, { ok: e.ok, used: e.used, plan: pick(e.plan), drawn: drawnOf(e.plan) });
  return s;
}
/** 실제로 그려지는 내부 문·개구부(cellOpenings, 현관 바깥문 제외)와 최종 칸 격자를 기록에 남긴다.
 * 선택 간선(plan.edges)과 따로 저장해 SVG를 해석하지 않고 연결 보존을 검사할 수 있게 한다. 격자는 회전 전(풀이 좌표). */
export function drawnOf(p) {
  if (!p || !p.lab || p.status === 'graph') return null;
  const lab = Array.from(p.lab), n = p.types.length, set = new Set();
  const op = cellOpenings({ lab, nx: p.nx, ny: p.ny, types: p.types, cells: Array.from(p.cells ?? []).map((c) => !!c), doors: p.edges, ml: !!p.ml });
  for (const o of op.openings) if ((o.kind === 'door' || o.kind === 'opening') && !o.entry && o.from >= 0 && o.to >= 0 && o.from < n && o.to < n) set.add(o.from < o.to ? `${o.from},${o.to}` : `${o.to},${o.from}`);
  const edges = [...set].map((k) => k.split(',').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { edges, nx: p.nx, ny: p.ny, lab };
}
function logEvent(e) {
  if (typeof window === 'undefined') return;
  (window.__freeLog ??= []).push(eventSummary(e, performance.now() / 1000));
}

export function initRun(root) {
  if (!root) return;
  const $ = (s) => root.querySelector(s);
  let req;
  try {
    req = readQuery(location.search);
  } catch (e) {
    $('[data-head]').innerHTML = `<p class="note error-text">입력이 잘못되었습니다: ${esc(e.message)}. <a href="${BASE}free/">입력 페이지로</a></p>`;
    return;
  }
  const ml = req.stage23 === 'ml';
  const q = runQuery(req);
  $('[data-edit]').href = `${BASE}free/?${q}`;
  $('[data-again]').href = `${BASE}free/run/?${runQuery({ ...req, seed: req.seed + 1 })}`;
  const P = req.poly, xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
  const [x0, y0, w, h] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  $('[data-outline]').innerHTML = `<svg viewBox="${x0 - 0.5} ${y0 - 0.5} ${w + 1} ${h + 1}" width="120"><polygon points="${P.map((p) => p.join(',')).join(' ')}" fill="#f4c27a88" stroke="currentColor" stroke-width="${Math.max(w, h) / 60}"/></svg>`;
  $('[data-summary]').textContent = `실내 면적 ${req.area}㎡ · 남쪽 ${SOUTH_KO[req.south]} · 시드 ${req.seed} · 한 번 시도에 최대 ${req.time.total}초`;

  const steps = $('[data-steps]'), bar = $('[data-bar]'), barText = $('[data-bar-text]'), final = $('[data-final]');
  const t0 = performance.now(), el = () => (performance.now() - t0) / 1000;
  let rot = 0, cells = null, nx = 0, ny = 0, finished = false, aStart = 0, aNo = 0; // 지금 시도의 시작 시각·번호(시간 막대는 시도마다 새로)
  const timers = new Map(); // 진행 중 카드의 시간 표시

  const tickAll = setInterval(() => {
    const u = el() - aStart;
    bar.style.width = `${Math.min(100, (100 * u) / req.time.total)}%`;
    barText.textContent = aNo ? `시도 ${aNo}: ${s1(u)}초 / ${req.time.total}초 · 전체 ${s1(el())}초` : `${s1(el())}초`;
    for (const [node, { start, cap }] of timers) node.querySelector('[data-time]').textContent = `${s1(el() - start)}초${cap != null ? ` / 상한 ${Math.round(cap)}초` : ''}`;
  }, 250);

  /** 카드 하나: 제목·상태·시간·본문. */
  function card(parent, title, cap = null) {
    const node = document.createElement('li');
    node.className = 'run-card running';
    node.innerHTML = `<div class="run-card-head"><b>${title}</b><span class="run-state">진행 중</span><span class="run-time" data-time></span></div><div class="run-body" data-body></div>`;
    parent.appendChild(node);
    timers.set(node, { start: el(), cap });
    node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return {
      node,
      body: (html) => { node.querySelector('[data-body]').innerHTML = html; },
      done: (state, label, sec) => {
        const t = timers.get(node);
        timers.delete(node);
        node.className = `run-card ${state}`;
        node.querySelector('.run-state').textContent = label;
        node.querySelector('[data-time]').textContent = `${s1(sec ?? el() - t.start)}초${t.cap != null ? ` / 상한 ${Math.round(t.cap)}초` : ''}`;
      },
    };
  }
  const view = (lab, n = nx, m = ny) => unrotate({ nx: n, ny: m, lab, cells }, rot);
  const small = (g) => Math.max(4, Math.min(9, Math.floor(260 / Math.max(g.nx, g.ny))));

  let attemptList = null, c1 = null, c2 = null, c3 = null, seedRows = null;
  const emit = (e) => {
    logEvent(e);
    switch (e.t) {
      case 'case': {
        const c = e.c;
        rot = c.rot; nx = c.mask.nx; ny = c.mask.ny; cells = c.mask.cells;
        const g = unrotate({ nx, ny, lab: cells.map((v) => (v ? 0 : -1)), cells }, rot);
        const k = card(steps, '0 · 외곽 → 0.3 m 칸');
        k.body(`<figure>${maskSvg({ nx: g.nx, ny: g.ny, cells: g.cells.map((v) => !!v) }, small(g))}</figure>
          <p>칸 ${g.nx}×${g.ny}(${(c.mask.cells.reduce((a, b) => a + b, 0) * 0.09).toFixed(1)}㎡) · 면적 구간 ${c.band}㎡ · 기본 실 구성 침실 ${c.spec.bedrooms} · 욕실 ${c.spec.baths}${c.spec.dress ? ' · 드레스룸' : ''}</p>
          <p class="note">외곽을 입력한 면적에 맞는 크기로 바꾼 뒤, 중심이 외곽 안에 드는 칸만 남깁니다. 계산할 때는 남쪽이 아래로 오게 돌리고, 그림은 그린 방향 그대로 보여 줍니다.</p>`);
        k.done('ok', '완료');
        break;
      }
      case 'attempt': {
        aStart = el(); aNo = e.step + 1;
        const li = document.createElement('li');
        li.className = 'run-attempt';
        li.innerHTML = `<h3>${e.step === 0 ? '시도 1 · 기본 실 구성' : `시도 ${e.step + 1} · 실 수가 더 적은 구성`}</h3><ol class="run-cards"></ol>`;
        steps.appendChild(li);
        attemptList = li.querySelector('ol');
        c1 = card(attemptList, '1 · 문 연결 탐색(S-A)');
        c1.body('<p>어느 방끼리 문으로 이을지 찾고 있습니다.</p>');
        break;
      }
      case 's1': {
        const G = e.full.graphs;
        if (!G.length) { c1.body('<p>대신 쓸 실 구성이 없습니다.</p>'); c1.done('skip', '완료', e.sec); break; }
        c1.body(`<p>실 ${G[0].types.length}개(${G[0].types.join(' · ')})</p><p>문 연결 후보 ${G.length}개 가운데 벌점이 가장 낮은 ${e.tied}개를 2단계로 넘깁니다.</p>`);
        c1.done('ok', '완료', e.sec);
        break;
      }
      case 's2start':
        c2 = card(attemptList, ml ? '2 · 영역 분할과 실 배정(CP-SAT)' : '2 · 직교 쌍대 배치(CP-SAT)', e.cap);
        c2.body(`<p>벌점이 가장 낮은 문 연결로 방을 배치하고 있습니다. ${ml ? '외곽을 여러 방법으로 나눠 보고, 실의 크기와 모양, 맞닿은 벽의 벌점 합이 가장 낮은 배치를 고릅니다.' : '문을 놓을 벽과 실별 목표 면적을 고려해 직사각형을 배치합니다.'}</p><p data-tries>시도 0번</p>`);
        break;
      case 's2try': {
        const p = c2?.node.querySelector('[data-tries]');
        if (p) p.textContent = `시도 ${e.tries}번`;
        break;
      }
      case 's2done': {
        if (!e.d2 && e.fb) {
          const f = e.fb, g = view(f.lab);
          const D = { lab: g.lab, types: f.types, edges: f.edges, nx: g.nx, ny: g.ny, cells: g.cells.map((v) => !!v) };
          c2.body(`<figure>${planSvg(D, small(g) + 2)}</figure><p>시간 안에 찾은 배치 가운데 가장 나은 것입니다. 3단계에서 더 다듬습니다.</p>`);
          c2.done('ok', '완료', e.sec);
          break;
        }
        if (!e.d2) { c2.body('<p>이 실 구성으로는 시간 안에 배치를 찾지 못해 다음 시도로 넘어갑니다.</p>'); c2.done('skip', '완료', e.sec); break; }
        const d2 = e.d2, g = view(d2.lab);
        const D = { lab: g.lab, types: d2.types, edges: d2.edges, nx: g.nx, ny: g.ny, cells: g.cells.map((v) => !!v) };
        c1.node.querySelector('[data-body]').insertAdjacentHTML('beforeend', `<figure>${graphSvg(D, small(g))}<figcaption>도면에 쓴 문 연결 ${d2.edges.length}개. 점은 방, 선은 문이나 개구부입니다.</figcaption></figure>`);
        c2.body(`<figure>${planSvg(D, small(g) + 2)}</figure><p>이어야 할 방이 모두 맞닿아 있고, 현관에서 모든 방에 갈 수 있습니다.</p>`);
        c2.done('ok', '완료', e.sec);
        break;
      }
      case 's3start': {
        c3 = card(attemptList, '3 · 칸 다듬기(칸 SA)', e.cap);
        c3.body(`<p>2단계 도면을 0.3 m 칸 단위로 다듬습니다. ${ml ? '문 연결은 그대로 두고 벽을 조금씩 옮겨 벌점이 가장 낮은 배치를 고릅니다.' : '실별 면적과 폭, 문과 외벽을 점검합니다.'}</p><ul class="run-seeds" data-seeds>${Array.from({ length: e.seeds }, (_, i) => `<li data-seed="${i + 1}">시드 ${i + 1}: 진행 중</li>`).join('')}</ul><div data-best3></div>`);
        seedRows = c3.node.querySelector('[data-seeds]');
        break;
      }
      case 's3seed': {
        const row = seedRows?.querySelector(`[data-seed="${e.seed}"]`);
        if (!row) break;
        row.className = e.error ? 'fail' : 'ok';
        row.textContent = e.error ? `시드 ${e.seed}: 오류 ${e.error}` : `시드 ${e.seed}: 완료 · ${s1(e.sec)}초`;
        break;
      }
      case 's3done': {
        seedRows?.querySelectorAll('li').forEach((li) => { if (li.textContent.endsWith('진행 중')) { li.textContent = li.textContent.replace('진행 중', '완료'); li.className = 'skip'; } });
        c3.done('ok', '완료', e.sec);
        break;
      }
      case 'plan':
        showFinal(e.plan, false);
        break;
      case 'end': {
        finished = true;
        clearInterval(tickAll);
        barText.textContent = `전체 ${s1(e.used)}초 · 완료`;
        $('.run-title').firstChild.textContent = e.plan ? '도면 생성 ' : '도면 생성 실패 ';
        $('[data-status]').textContent = e.plan ? '완료' : e.msg;
        $('[data-status]').className = `run-status ${e.plan ? 'ok' : 'fail'}`;
        if (e.plan) showFinal(e.plan, true);
        else final.innerHTML = `<p class="note error-text">${esc(e.msg)}</p>`;
        break;
      }
    }
  };

  function showFinal(p, isEnd) {
    if (p.status === 'graph') {
      final.innerHTML = `<p><b>1단계에서 고른 문 연결</b></p>${graphOnlySvg(p.types, p.edges)}
        <p class="note">실 ${p.types.length}개 · 문 ${p.edges.length}개. 점은 방, 선은 바로 드나드는 두 방입니다. 배치를 찾지 못했습니다. 외곽이나 면적, 시간 상한을 바꿔 보세요.</p>`;
      return;
    }
    const g = unrotate({ nx: p.nx, ny: p.ny, lab: p.lab, cells: p.cells, corr: p.corr ? [...p.corr] : null }, rot);
    const D = { lab: g.lab, types: p.types, nx: g.nx, ny: g.ny, cells: g.cells.map((c) => !!c), edges: p.edges };
    const op = cellOpenings({ ...D, doors: p.edges, ml: !!p.ml });
    const s = Math.max(8, Math.min(18, Math.floor(640 / Math.max(g.nx, g.ny))));
    const area = (r) => (g.lab.filter((v) => v === r).length * 0.09).toFixed(1);
    final.innerHTML = `<p>${isEnd ? '' : '<b>진행 중</b> · '}남 ${ARROW[rot]}</p>
      ${planSvg({ ...D, openings: op.openings, corr: g.corr ? g.corr.join('') : null }, s)}
      <p class="note">면적 구간 ${p.band}㎡ · 실 ${p.types.length}개(${p.types.map((t, r) => `${t} ${area(r)}㎡`).join(', ')}) · 문 ${p.edges.length}개. 실마다 둘레 벽의 일부가 들어가 있어, 모두 더하면 입력한 실내 면적보다 큽니다.</p>${p.ml ? `<p class="note">학습 분포 벌점 ${(p.fin ?? p.ml).nats.toFixed(2)} nat · 실당 초과 벌점은 학습에 쓴 실제 평면과 견주어 ${rankText((p.fin ?? p.ml).percentile)}. 낮을수록 실의 크기와 모양이 실제 평면에서 흔한 값에 가깝습니다. 설계가 더 좋다는 뜻은 아닙니다. 문 표시는 드나들 수 있다는 뜻이며, 실제 문 폭은 따로 확인해야 합니다.</p>` : ''}`;
  }

  import('../browser/free-pipeline.ts')
    .then(({ runFree }) =>
      runFree(req, { stage23:req.stage23, living:req.living, base: BASE, budget: budgetOf(req.time), emit, det: !!req.det, makeWorker: () => new Worker(new URL('../browser/free-worker.ts', import.meta.url), { type: 'module' }) }))
    .catch((e) => {
      finished = true;
      clearInterval(tickAll);
      $('[data-status]').textContent = `오류: ${e.message}`;
      $('[data-status]').className = 'run-status fail';
      for (const node of timers.keys()) node.className = 'run-card fail';
    });
}
