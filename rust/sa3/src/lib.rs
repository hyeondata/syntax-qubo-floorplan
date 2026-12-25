//! 칸 배치 탐색.
use serde::{Deserialize, Serialize};

const NPARTS: usize = 12;
const I_NARROW: usize = 0;
const I_CORE: usize = 1;
const I_WRAP: usize = 2;
const I_WIDTH: usize = 3;
const I_CONN: usize = 4;
const I_AREA: usize = 5;
const I_EXT: usize = 6;
const I_DOOR: usize = 7;
const I_PER: usize = 8;
const I_TGT: usize = 9;
const I_CORNER: usize = 10;
const I_ISLAND: usize = 11;
// 설계값(실측 근거 없음). 연결·문·외벽 벌점에만 시간에 따른 배수를 적용한다.
const HARD_MASK: [bool; NPARTS] = [false, false, false, false, true, false, true, true, false, false, false, false]; // door, conn, ext
const DI: [i64; 4] = [1, -1, 0, 0];
const DJ: [i64; 4] = [0, 0, 1, -1];
const BIGN: i64 = 1_000_000;

#[derive(Deserialize)]
pub struct Input {
    pub nx: usize,
    pub ny: usize,
    pub inside: Vec<u8>,
    pub lab: Vec<i64>,
    pub kk: Vec<i64>,
    pub need_ext: Vec<i64>,
    pub lo: Vec<i64>,
    pub hi: Vec<i64>,
    pub tgt: Vec<i64>,
    pub tau_r: Vec<f64>,
    pub tauc_r: Vec<f64>,
    pub sqm_r: Vec<i64>,
    pub use_tau: bool,
    pub use_core: bool,
    pub use_narrow: bool,
    pub etc_split: bool,
    pub is_core: Vec<bool>,
    pub is_public: Vec<bool>,
    pub is_bath: Vec<bool>,
    pub liv: i64,
    pub edges: Vec<[usize; 2]>,
    pub south_need: i64,
    pub w: Vec<f64>,
    pub viol_mask: Vec<bool>,
    pub seed: u64,
    pub steps: i64,
    pub t0: f64,
    pub t1: f64,
    pub hard_max: f64,
    pub reheats: i64,
    pub repair: f64,
    pub polish: bool,
    pub keepdoors: bool,
    pub early: bool,
    pub stall: i64,
    pub check_every: i64,
}

#[derive(Serialize)]
pub struct Output {
    pub lab: Vec<i64>,
    pub reheats: i64,
    #[serde(rename = "stepsRun")]
    pub steps_run: i64,
    pub viol: f64,
}

struct P {
    nx: usize,
    ny: usize,
    nr: usize,
    ne: usize,
    inside: Vec<bool>,
    ins_i: Vec<i64>,
    ins_j: Vec<i64>,
    kk: Vec<i64>,
    need_ext: Vec<i64>,
    lo: Vec<i64>,
    hi: Vec<i64>,
    tgt: Vec<i64>,
    tau_r: Vec<f64>,
    tauc_r: Vec<f64>,
    sqm_r: Vec<i64>,
    use_tau: bool,
    use_core: bool,
    use_narrow: bool,
    is_core: Vec<bool>,
    is_public: Vec<bool>,
    is_bath: Vec<bool>,
    liv: i64,
    e: Vec<[usize; 2]>,
    eid: Vec<i64>,
    bottom: Vec<i64>,
    south_need: i64,
    w: [f64; NPARTS],
    viol_mask: [bool; NPARTS],
}

/// 칸 상태와 캐시(State): area[n], C[n×n], X[n×4], terms[n×5], run[nE], sv.
struct S {
    l: Vec<i64>,
    area: Vec<i64>,
    c: Vec<i64>,
    x: Vec<i64>,
    terms: Vec<i64>,
    run: Vec<i64>,
    sv: i64,
}

// ---------------------------------------------------------------- 난수 (xorshift64*)
fn splitmix(x: u64) -> u64 {
    let x = x.wrapping_add(0x9E3779B97F4A7C15);
    let mut z = x;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
    z ^= z >> 31;
    if z == 0 {
        1
    } else {
        z
    }
}
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(2685821657736338717)
    }
    fn rand(&mut self) -> f64 {
        (self.next() >> 11) as f64 * (1.0 / 9007199254740992.0)
    }
    fn randint(&mut self, n: i64) -> i64 {
        let k = (self.rand() * n as f64) as i64;
        if k >= n {
            n - 1
        } else {
            k
        }
    }
}

// ---------------------------------------------------------------- 기하 계산
#[inline]
fn lab_at(l: &[i64], nx: usize, ny: usize, i: i64, j: i64) -> i64 {
    if i >= 0 && (i as usize) < nx && j >= 0 && (j as usize) < ny {
        l[j as usize * nx + i as usize]
    } else {
        -1
    }
}

/// 4-이웃 연결 요소(번호 = 첫 칸의 행 우선 순서). 반환 (lb, n).
fn label_cells(mask: &[bool], h: usize, w: usize) -> (Vec<i64>, i64) {
    let mut lb = vec![0i64; h * w];
    let mut q = vec![0usize; h * w];
    let mut n = 0;
    for y in 0..h {
        for x in 0..w {
            if mask[y * w + x] && lb[y * w + x] == 0 {
                n += 1;
                lb[y * w + x] = n;
                q[0] = y * w + x;
                let (mut head, mut tail) = (0, 1);
                while head < tail {
                    let (cy, cx) = ((q[head] / w) as i64, (q[head] % w) as i64);
                    head += 1;
                    for d in 0..4 {
                        let (yy, xx) = (cy + DJ[d], cx + DI[d]);
                        if yy >= 0 && (yy as usize) < h && xx >= 0 && (xx as usize) < w {
                            let k = yy as usize * w + xx as usize;
                            if mask[k] && lb[k] == 0 {
                                lb[k] = n;
                                q[tail] = k;
                                tail += 1;
                            }
                        }
                    }
                }
            }
        }
    }
    (lb, n)
}

fn lir_area(sub: &[bool], h: usize, w: usize) -> i64 {
    let mut hh = vec![0i64; w + 1];
    let mut st_s = vec![0i64; w + 2];
    let mut st_h = vec![0i64; w + 2];
    let mut best = 0;
    for y in 0..h {
        for x in 0..w {
            hh[x] = if sub[y * w + x] { hh[x] + 1 } else { 0 };
        }
        let mut top = 0usize;
        for x in 0..=w {
            let hx = if x < w { hh[x] } else { 0 };
            let mut start = x as i64;
            while top > 0 && st_h[top - 1] >= hx {
                top -= 1;
                start = st_s[top];
                let a = st_h[top] * (x as i64 - start);
                if a > best {
                    best = a;
                }
            }
            st_s[top] = start;
            st_h[top] = hx;
            top += 1;
        }
    }
    best
}

fn max_square(sub: &[bool], h: usize, w: usize) -> i64 {
    let mut prev = vec![0i64; w + 1];
    let mut cur = vec![0i64; w + 1];
    let mut best = 0;
    for y in 0..h {
        for v in cur.iter_mut() {
            *v = 0;
        }
        for x in 0..w {
            if sub[y * w + x] {
                let mut m = prev[x];
                if prev[x + 1] < m {
                    m = prev[x + 1];
                }
                if cur[x] < m {
                    m = cur[x];
                }
                cur[x + 1] = 1 + m;
                if cur[x + 1] > best {
                    best = cur[x + 1];
                }
            }
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    best
}

/// State.room_cost → (폭 미달, 연결, 꼭짓점, 긴 팔(core), 좁은 띠(narrow)).
fn room_cost(l: &[i64], r: usize, p: &P, out: &mut [i64]) {
    let (nx, ny) = (p.nx, p.ny);
    let (mut y0, mut y1, mut x0, mut x1, mut a) = (ny as i64, -1i64, nx as i64, -1i64, 0i64);
    for j in 0..ny {
        for i in 0..nx {
            if l[j * nx + i] == r as i64 {
                a += 1;
                let (jj, ii) = (j as i64, i as i64);
                if jj < y0 {
                    y0 = jj;
                }
                if jj > y1 {
                    y1 = jj;
                }
                if ii < x0 {
                    x0 = ii;
                }
                if ii > x1 {
                    x1 = ii;
                }
            }
        }
    }
    if a == 0 {
        out[0] = BIGN;
        out[1] = BIGN;
        out[2] = 0;
        out[3] = 0;
        out[4] = 0;
        return;
    }
    let (h, w) = ((y1 - y0 + 1) as usize, (x1 - x0 + 1) as usize);
    let (y0, x0) = (y0 as usize, x0 as usize);
    let mut sub = vec![false; h * w];
    for j in 0..h {
        for i in 0..w {
            sub[j * w + i] = l[(y0 + j) * nx + x0 + i] == r as i64;
        }
    }
    let k = p.kk[r] as usize;
    let mut thin = a;
    if k <= h && k <= w {
        let w1 = w + 1;
        let mut ps = vec![0i64; (h + 1) * w1];
        for j in 0..h {
            for i in 0..w {
                ps[(j + 1) * w1 + i + 1] = ps[j * w1 + i + 1] + ps[(j + 1) * w1 + i] - ps[j * w1 + i] + if sub[j * w + i] { 1 } else { 0 };
            }
        }
        let mut df = vec![0i64; (h + 1) * w1];
        let kk2 = (k * k) as i64;
        for j in 0..(h + 1 - k) {
            for i in 0..(w + 1 - k) {
                if ps[(j + k) * w1 + i + k] - ps[j * w1 + i + k] - ps[(j + k) * w1 + i] + ps[j * w1 + i] == kk2 {
                    df[j * w1 + i] += 1;
                    df[(j + k) * w1 + i] -= 1;
                    df[j * w1 + i + k] -= 1;
                    df[(j + k) * w1 + i + k] += 1;
                }
            }
        }
        for j in 0..=h {
            for i in 1..=w {
                df[j * w1 + i] += df[j * w1 + i - 1];
            }
        }
        for j in 1..=h {
            for i in 0..=w {
                df[j * w1 + i] += df[(j - 1) * w1 + i];
            }
        }
        thin = 0;
        for j in 0..h {
            for i in 0..w {
                if sub[j * w + i] && df[j * w1 + i] <= 0 {
                    thin += 1;
                }
            }
        }
    }
    let (_, nc) = label_cells(&sub, h, w);
    let mut corners = 0i64;
    let at = |j: usize, i: usize| sub[j * w + i];
    for j in 0..=h {
        for i in 0..=w {
            let p00 = j >= 1 && i >= 1 && at(j - 1, i - 1);
            let p10 = j < h && i >= 1 && at(j, i - 1);
            let p01 = j >= 1 && i < w && at(j - 1, i);
            let p11 = j < h && i < w && at(j, i);
            let q = p00 as i64 + p10 as i64 + p01 as i64 + p11 as i64;
            if q == 1 || q == 3 {
                corners += 1;
            }
            if p00 == p11 && p10 == p01 && p00 != p10 {
                corners += 2;
            }
        }
    }
    if p.use_tau {
        thin = 0i64.max(thin - (p.tau_r[r] * a as f64) as i64);
    }
    let mut core = 0;
    if p.use_core && p.is_core[r] {
        core = 0i64.max(a - lir_area(&sub, h, w) - (p.tauc_r[r] * a as f64) as i64);
    }
    let mut narrow = 0;
    if p.use_narrow && p.is_core[r] {
        narrow = 0i64.max(p.sqm_r[r] - max_square(&sub, h, w));
    }
    out[0] = thin;
    out[1] = nc - 1;
    out[2] = corners;
    out[3] = core;
    out[4] = narrow;
}

fn maxrun(l: &[i64], nx: usize, ny: usize, a: i64, b: i64) -> i64 {
    let mut best = 0;
    let mut cur = vec![0i64; (nx.max(2)) - 1];
    for j in 0..ny {
        for i in 0..nx.saturating_sub(1) {
            let (u, v) = (l[j * nx + i], l[j * nx + i + 1]);
            if (u == a && v == b) || (u == b && v == a) {
                cur[i] += 1;
                if cur[i] > best {
                    best = cur[i];
                }
            } else {
                cur[i] = 0;
            }
        }
    }
    let mut cur2 = vec![0i64; (ny.max(2)) - 1];
    for i in 0..nx {
        for j in 0..ny.saturating_sub(1) {
            let (u, v) = (l[j * nx + i], l[(j + 1) * nx + i]);
            if (u == a && v == b) || (u == b && v == a) {
                cur2[j] += 1;
                if cur2[j] > best {
                    best = cur2[j];
                }
            } else {
                cur2[j] = 0;
            }
        }
    }
    best
}

// ---------------------------------------------------------------- 캐시와 벌점
fn build(s: &mut S, p: &P) {
    let (nx, ny, nr) = (p.nx, p.ny, p.nr);
    s.area.iter_mut().for_each(|v| *v = 0);
    s.c.iter_mut().for_each(|v| *v = 0);
    s.x.iter_mut().for_each(|v| *v = 0);
    for j in 0..ny {
        for i in 0..nx {
            let a = s.l[j * nx + i];
            if a < 0 {
                continue;
            }
            let a = a as usize;
            s.area[a] += 1;
            for d in 0..4 {
                let b = lab_at(&s.l, nx, ny, i as i64 + DI[d], j as i64 + DJ[d]);
                if b < 0 {
                    s.x[a * 4 + d] += 1;
                } else if b as usize != a && (d == 0 || d == 2) {
                    let b = b as usize;
                    s.c[a * nr + b] += 1;
                    s.c[b * nr + a] += 1;
                }
            }
        }
    }
    for r in 0..nr {
        room_cost(&s.l, r, p, &mut s.terms[r * 5..r * 5 + 5]);
    }
    for e in 0..p.ne {
        s.run[e] = maxrun(&s.l, nx, ny, p.e[e][0] as i64, p.e[e][1] as i64);
    }
    let mut sv = 0;
    if p.liv >= 0 {
        for i in 0..nx {
            if p.bottom[i] >= 0 && s.l[p.bottom[i] as usize * nx + i] == p.liv {
                sv += 1;
            }
        }
    }
    s.sv = sv;
}

#[inline]
fn xsum(s: &S, r: usize) -> i64 {
    s.x[r * 4] + s.x[r * 4 + 1] + s.x[r * 4 + 2] + s.x[r * 4 + 3]
}
#[inline]
fn area_pen(s: &S, p: &P, r: usize) -> i64 {
    let a = s.area[r];
    let mut v = 0i64.max(p.lo[r] - a);
    if p.hi[r] > 0 {
        v += 0i64.max(a - p.hi[r]);
    }
    v
}
#[inline]
fn ext_pen(s: &S, p: &P, r: usize) -> i64 {
    let mut v = 0;
    if p.need_ext[r] > 0 {
        v = 0i64.max(p.need_ext[r] - xsum(s, r));
    }
    if r as i64 == p.liv {
        v += 0i64.max(p.south_need - s.sv);
    }
    v
}
#[inline]
fn island_pen(s: &S, p: &P, r: usize) -> i64 {
    if xsum(s, r) > 0 {
        return 0;
    }
    let (mut nb, mut last) = (0, 0usize);
    let mut any = false;
    for b in 0..p.nr {
        if b != r && s.c[r * p.nr + b] > 0 {
            nb += 1;
            last = b;
            any = true;
        }
    }
    if nb == 1 && any && p.is_public[last] {
        1
    } else {
        0
    }
}
#[inline]
fn wrap_pen(s: &S, p: &P, r: usize) -> i64 {
    if !p.is_bath[r] || p.liv < 0 || p.eid[r * p.nr + p.liv as usize] >= 0 {
        return 0;
    }
    let mut per = xsum(s, r);
    for b in 0..p.nr {
        per += s.c[r * p.nr + b];
    }
    0i64.max(s.c[r * p.nr + p.liv as usize] - per / 2)
}
#[inline]
fn door_pen(s: &S, p: &P, e: usize, exact: bool) -> i64 {
    if exact {
        return 0i64.max(3 - s.run[e]);
    }
    0i64.max(3 - s.c[p.e[e][0] * p.nr + p.e[e][1]])
}

fn parts_of(s: &S, p: &P, exact: bool, out: &mut [f64; NPARTS]) {
    *out = [0.0; NPARTS];
    for r in 0..p.nr {
        let t = &s.terms[r * 5..r * 5 + 5];
        out[I_WIDTH] += t[0] as f64;
        out[I_CONN] += t[1] as f64;
        out[I_CORNER] += t[2] as f64;
        out[I_CORE] += t[3] as f64;
        out[I_NARROW] += t[4] as f64;
        out[I_AREA] += area_pen(s, p, r) as f64;
        out[I_EXT] += ext_pen(s, p, r) as f64;
        out[I_TGT] += (s.area[r] - p.tgt[r]).abs() as f64;
        out[I_ISLAND] += island_pen(s, p, r) as f64;
        out[I_WRAP] += wrap_pen(s, p, r) as f64;
        for b in (r + 1)..p.nr {
            out[I_PER] += s.c[r * p.nr + b] as f64;
        }
    }
    for e in 0..p.ne {
        out[I_DOOR] += door_pen(s, p, e, exact) as f64;
    }
}

fn energy_of(parts: &[f64; NPARTS], hard: f64, w: &[f64; NPARTS]) -> f64 {
    let mut v = 0.0;
    for k in 0..NPARTS {
        v += w[k] * parts[k] * if HARD_MASK[k] { hard } else { 1.0 };
    }
    v
}

fn energy_now(s: &S, p: &P, hard: f64, exact: bool) -> f64 {
    let mut out = [0.0; NPARTS];
    parts_of(s, p, exact, &mut out);
    energy_of(&out, hard, &p.w)
}

fn local(s: &S, p: &P, rooms: &[bool], hard: f64, exact: bool) -> f64 {
    let w = &p.w;
    let mut v = 0.0;
    for r in 0..p.nr {
        if !rooms[r] {
            continue;
        }
        let t = &s.terms[r * 5..r * 5 + 5];
        v += w[I_NARROW] * t[4] as f64
            + w[I_CORE] * t[3] as f64
            + w[I_WIDTH] * t[0] as f64
            + hard * w[I_CONN] * t[1] as f64
            + w[I_CORNER] * t[2] as f64
            + w[I_AREA] * area_pen(s, p, r) as f64
            + hard * w[I_EXT] * ext_pen(s, p, r) as f64
            + w[I_TGT] * (s.area[r] - p.tgt[r]).abs() as f64
            + w[I_ISLAND] * island_pen(s, p, r) as f64
            + w[I_WRAP] * wrap_pen(s, p, r) as f64;
    }
    let mut d = 0i64;
    for e in 0..p.ne {
        if rooms[p.e[e][0]] || rooms[p.e[e][1]] {
            d += door_pen(s, p, e, exact);
        }
    }
    v += hard * w[I_DOOR] * d as f64;
    let (mut p1, mut p2) = (0i64, 0i64);
    for a in 0..p.nr {
        if !rooms[a] {
            continue;
        }
        for b in 0..p.nr {
            if !rooms[b] {
                p1 += s.c[a * p.nr + b];
            } else if a < b {
                p2 += s.c[a * p.nr + b];
            }
        }
    }
    v += w[I_PER] * p1 as f64 + w[I_PER] * p2 as f64;
    v
}

fn assign(s: &mut S, p: &P, i: i64, j: i64, new: i64) {
    let (nx, ny, nr) = (p.nx, p.ny, p.nr);
    let k = j as usize * nx + i as usize;
    let old = s.l[k];
    let (ou, nu) = (old as usize, new as usize);
    for d in 0..4 {
        let b = lab_at(&s.l, nx, ny, i + DI[d], j + DJ[d]);
        if b < 0 {
            s.x[ou * 4 + d] -= 1;
            s.x[nu * 4 + d] += 1;
        } else {
            let bu = b as usize;
            if b != old {
                s.c[ou * nr + bu] -= 1;
                s.c[bu * nr + ou] -= 1;
            }
            if b != new {
                s.c[nu * nr + bu] += 1;
                s.c[bu * nr + nu] += 1;
            }
        }
    }
    if p.liv >= 0 && p.bottom[i as usize] == j {
        s.sv += (new == p.liv) as i64 - (old == p.liv) as i64;
    }
    s.l[k] = new;
    s.area[ou] -= 1;
    s.area[nu] += 1;
}

fn new_state(l: Vec<i64>, p: &P) -> S {
    let nr = p.nr;
    let mut s = S { l, area: vec![0; nr], c: vec![0; nr * nr], x: vec![0; nr * 4], terms: vec![0; nr * 5], run: vec![0; p.ne.max(1)], sv: 0 };
    build(&mut s, p);
    s
}

fn violations_of(lg: &[i64], p: &P) -> f64 {
    let s = new_state(lg.to_vec(), p);
    let mut out = [0.0; NPARTS];
    parts_of(&s, p, true, &mut out);
    let mut v = 0.0;
    for k in 0..NPARTS {
        if p.viol_mask[k] {
            v += out[k];
        }
    }
    v
}

// ---------------------------------------------------------------- 수리 이동
fn heap_push(h: &mut [i64], n: usize, key: i64) -> usize {
    h[n] = key;
    let mut c = n;
    while c > 0 {
        let pp = (c - 1) >> 1;
        if h[pp] <= h[c] {
            break;
        }
        h.swap(pp, c);
        c = pp;
    }
    n + 1
}
fn heap_pop(h: &mut [i64], n: usize) -> (i64, usize) {
    let top = h[0];
    let n = n - 1;
    h[0] = h[n];
    let mut c = 0;
    loop {
        let l = 2 * c + 1;
        if l >= n {
            break;
        }
        let mut m = l;
        if l + 1 < n && h[l + 1] < h[l] {
            m = l + 1;
        }
        if h[c] <= h[m] {
            break;
        }
        h.swap(c, m);
        c = m;
    }
    (top, n)
}

/// 위반을 줄이는 제안의 (칸 수, 새 실); 없으면 (−1, −1). 칸은 bi, bj에.
fn propose_repair(s: &S, p: &P, rng: &mut Rng, bi: &mut [i64], bj: &mut [i64]) -> (i64, i64) {
    let (nx, ny, nr) = (p.nx, p.ny, p.nr);
    let l = &s.l;
    let mut defs = Vec::with_capacity(p.ne);
    for e in 0..p.ne {
        if s.c[p.e[e][0] * nr + p.e[e][1]] < 3 {
            defs.push(e);
        }
    }
    let mut spl = Vec::with_capacity(nr);
    for r in 0..nr {
        if s.terms[r * 5 + 1] > 0 {
            spl.push(r);
        }
    }
    let (nd, ns) = (defs.len() as i64, spl.len() as i64);
    if nd == 0 && ns == 0 {
        return (-1, -1);
    }
    let mut door = nd > 0;
    if nd > 0 && ns > 0 {
        door = rng.randint(2) == 0;
    }
    if door {
        let e = defs[rng.randint(nd) as usize];
        let (a, b) = (p.e[e][0] as i64, p.e[e][1] as i64);
        let mut nc = 0usize;
        for j in 0..ny {
            for i in 0..nx {
                let v = l[j * nx + i];
                if v < 0 || v == a || v == b {
                    continue;
                }
                let (mut ta, mut tb) = (false, false);
                for d in 0..4 {
                    let u = lab_at(l, nx, ny, i as i64 + DI[d], j as i64 + DJ[d]);
                    if u == a {
                        ta = true;
                    }
                    if u == b {
                        tb = true;
                    }
                }
                if ta && tb {
                    bi[nc] = i as i64;
                    bj[nc] = j as i64;
                    nc += 1;
                }
            }
        }
        if nc > 0 {
            let k = rng.randint(nc as i64) as usize;
            bi[0] = bi[k];
            bj[0] = bj[k];
            return (1, if rng.randint(2) == 0 { a } else { b });
        }
        let mut dist = vec![1i64 << 40; ny * nx];
        let mut q = vec![0usize; ny * nx];
        let (mut head, mut tail) = (0, 0);
        for j in 0..ny {
            for i in 0..nx {
                if l[j * nx + i] == b {
                    dist[j * nx + i] = 0;
                    q[tail] = j * nx + i;
                    tail += 1;
                }
            }
        }
        while head < tail {
            let c = q[head];
            head += 1;
            let (cy, cx) = ((c / nx) as i64, (c % nx) as i64);
            for d in 0..4 {
                let (yy, xx) = (cy + DJ[d], cx + DI[d]);
                if yy >= 0 && (yy as usize) < ny && xx >= 0 && (xx as usize) < nx {
                    let k = yy as usize * nx + xx as usize;
                    if dist[k] > dist[c] + 1 {
                        dist[k] = dist[c] + 1;
                        q[tail] = k;
                        tail += 1;
                    }
                }
            }
        }
        let mut dmin = 1i64 << 40;
        let mut nc = 0usize;
        for j in 0..ny {
            for i in 0..nx {
                let v = l[j * nx + i];
                if v < 0 || v == a {
                    continue;
                }
                let mut ta = false;
                for d in 0..4 {
                    if lab_at(l, nx, ny, i as i64 + DI[d], j as i64 + DJ[d]) == a {
                        ta = true;
                    }
                }
                if !ta {
                    continue;
                }
                let dv = dist[j * nx + i];
                if dv < dmin {
                    dmin = dv;
                    nc = 0;
                }
                if dv == dmin {
                    bi[nc] = i as i64;
                    bj[nc] = j as i64;
                    nc += 1;
                }
            }
        }
        if nc == 0 {
            return (-1, -1);
        }
        let k = rng.randint(nc as i64) as usize;
        bi[0] = bi[k];
        bj[0] = bj[k];
        return (1, a);
    }
    let r = spl[rng.randint(ns) as usize];
    let mask: Vec<bool> = l.iter().map(|&v| v == r as i64).collect();
    let (lb, n) = label_cells(&mask, ny, nx);
    let mut sizes = vec![0i64; n as usize + 1];
    for k in 0..ny * nx {
        sizes[lb[k] as usize] += 1;
    }
    let (mut o0, mut o1) = (-1i64, -1i64);
    let mut c = n;
    while c >= 1 {
        if o0 < 0 || sizes[c as usize] > sizes[o0 as usize] {
            o1 = o0;
            o0 = c;
        } else if o1 < 0 || sizes[c as usize] > sizes[o1 as usize] {
            o1 = c;
        }
        c -= 1;
    }
    let keep = o0;
    let kr = p.kk[r];
    if n >= 2 && sizes[o1 as usize] >= kr * kr && rng.rand() < 0.5 {
        let mut edge = vec![false; ny * nx];
        for j in 0..ny {
            for i in 0..nx {
                for d in 0..4 {
                    if lab_at(l, nx, ny, i as i64 + DI[d], j as i64 + DJ[d]) != l[j * nx + i] {
                        edge[j * nx + i] = true;
                    }
                }
            }
        }
        let ncell = (ny * nx) as i64;
        let inf = 1i64 << 50;
        let mut dist = vec![inf; ny * nx];
        let mut prev = vec![-1i64; ny * nx];
        let mut heap = vec![0i64; ny * nx * 8 + 8];
        let mut hn = 0usize;
        for k in 0..ny * nx {
            if lb[k] == o1 {
                dist[k] = 0;
                hn = heap_push(&mut heap, hn, k as i64);
            }
        }
        let mut hit = -1i64;
        while hn > 0 {
            let (key, h2) = heap_pop(&mut heap, hn);
            hn = h2;
            let (d0, c) = (key / ncell, (key % ncell) as usize);
            if d0 > dist[c] {
                continue;
            }
            let (cy, cx) = ((c / nx) as i64, (c % nx) as i64);
            if lb[c] == keep {
                hit = c as i64;
                break;
            }
            for &d in &[2usize, 3, 0, 1] {
                let (yy, xx) = (cy + DJ[d], cx + DI[d]);
                if yy >= 0 && (yy as usize) < ny && xx >= 0 && (xx as usize) < nx {
                    let c2 = yy as usize * nx + xx as usize;
                    if !p.inside[c2] {
                        continue;
                    }
                    let wgt = if lb[c2] == o1 { 0 } else if edge[c2] { 1 } else { 4 };
                    let nd2 = d0 + wgt;
                    if nd2 < dist[c2] {
                        dist[c2] = nd2;
                        prev[c2] = c as i64;
                        if hn >= heap.len() {
                            return (-1, -1);
                        }
                        hn = heap_push(&mut heap, hn, nd2 * ncell + c2 as i64);
                    }
                }
            }
        }
        if hit < 0 {
            return (-1, -1);
        }
        let mut path = vec![false; ny * nx];
        let mut c = hit;
        while prev[c as usize] >= 0 {
            path[c as usize] = true;
            c = prev[c as usize];
        }
        let (lo_o, hi_o) = (kr - 1 - kr / 2, kr / 2);
        let mut nc = 0usize;
        for j in 0..ny as i64 {
            for i in 0..nx as i64 {
                let k = j as usize * nx + i as usize;
                if !p.inside[k] || l[k] == r as i64 {
                    continue;
                }
                let mut hitp = false;
                for yy in (j - lo_o)..=(j + hi_o) {
                    for xx in (i - lo_o)..=(i + hi_o) {
                        if yy >= 0 && (yy as usize) < ny && xx >= 0 && (xx as usize) < nx && path[yy as usize * nx + xx as usize] {
                            hitp = true;
                        }
                    }
                }
                if hitp {
                    bi[nc] = i;
                    bj[nc] = j;
                    nc += 1;
                }
            }
        }
        if nc == 0 {
            return (-1, -1);
        }
        return (nc as i64, r as i64);
    }
    let mut sm = 0usize;
    for j in 0..ny {
        for i in 0..nx {
            let v = lb[j * nx + i];
            if v > 0 && v != keep {
                bi[sm] = i as i64;
                bj[sm] = j as i64;
                sm += 1;
            }
        }
    }
    let mut t = sm as i64 - 1;
    while t > 0 {
        let u = rng.randint(t + 1) as usize;
        bi.swap(t as usize, u);
        bj.swap(t as usize, u);
        t -= 1;
    }
    let mut nbs = [0i64; 4];
    for t in 0..sm {
        let (i, j) = (bi[t], bj[t]);
        let mut m = 0;
        for d in 0..4 {
            let u = lab_at(l, nx, ny, i + DI[d], j + DJ[d]);
            if u >= 0 && u != r as i64 {
                nbs[m] = u;
                m += 1;
            }
        }
        if m > 0 {
            bi[0] = i;
            bj[0] = j;
            return (1, nbs[rng.randint(m as i64) as usize]);
        }
    }
    (-1, -1)
}

struct Work {
    bi: Vec<i64>,
    bj: Vec<i64>,
    olds: Vec<i64>,
    sav_t: Vec<i64>,
    sav_r: Vec<i64>,
}

/// 한 단계의 이동을 제안한다. st = [현재 에너지, 최선 에너지]. 수락하면 true.
#[allow(clippy::too_many_arguments)]
fn step_once(s: &mut S, best: &mut [i64], st: &mut [f64; 2], rng: &mut Rng, p: &P, t: f64, p_rep: f64, hard: f64, exact: bool, keepdoors: bool, wk: &mut Work) -> bool {
    let (nx, ny, nr) = (p.nx, p.ny, p.nr);
    let mut is_prop = false;
    let (mut cnt, mut new) = (-1i64, -1i64);
    if p_rep > 0.0 && rng.rand() < p_rep {
        let (c, n) = propose_repair(s, p, rng, &mut wk.bi, &mut wk.bj);
        cnt = c;
        new = n;
        is_prop = cnt >= 0;
    }
    if is_prop {
        let mut m = 0usize;
        for k in 0..cnt as usize {
            if s.l[wk.bj[k] as usize * nx + wk.bi[k] as usize] != new {
                wk.bi[m] = wk.bi[k];
                wk.bj[m] = wk.bj[k];
                m += 1;
            }
        }
        cnt = m as i64;
        if cnt == 0 {
            return false;
        }
    } else {
        let k = rng.randint(p.ins_i.len() as i64) as usize;
        let (i, j) = (p.ins_i[k], p.ins_j[k]);
        let old = s.l[j as usize * nx + i as usize];
        let mut dd = [0usize; 4];
        let mut ndd = 0;
        for d in 0..4 {
            let b = lab_at(&s.l, nx, ny, i + DI[d], j + DJ[d]);
            if b >= 0 && b != old {
                dd[ndd] = d;
                ndd += 1;
            }
        }
        if ndd == 0 {
            return false;
        }
        let d = dd[rng.randint(ndd as i64) as usize];
        let (di, dj) = (DI[d], DJ[d]);
        new = lab_at(&s.l, nx, ny, i + di, j + dj);
        wk.bi[0] = i;
        wk.bj[0] = j;
        cnt = 1;
        if rng.rand() < 0.5 {
            for sgn in [1i64, -1] {
                let (mut a, mut b) = (i, j);
                loop {
                    a += sgn * dj.abs();
                    b += sgn * di.abs();
                    if lab_at(&s.l, nx, ny, a, b) == old && lab_at(&s.l, nx, ny, a + di, b + dj) == new {
                        wk.bi[cnt as usize] = a;
                        wk.bj[cnt as usize] = b;
                        cnt += 1;
                    } else {
                        break;
                    }
                }
            }
        }
    }
    let cnt = cnt as usize;
    let mut loss = vec![0i64; nr];
    for k in 0..cnt {
        wk.olds[k] = s.l[wk.bj[k] as usize * nx + wk.bi[k] as usize];
        loss[wk.olds[k] as usize] += 1;
    }
    for o in 0..nr {
        if loss[o] > 0 {
            let rem = s.area[o] - loss[o];
            if rem < 1 || (rem < p.kk[o] * p.kk[o] && !(is_prop && s.terms[o * 5 + 1] > 0)) {
                return false;
            }
        }
    }
    let mut changed: Vec<bool> = loss.iter().map(|&v| v > 0).collect();
    changed[new as usize] = true;
    let mut rooms = changed.clone();
    for k in 0..cnt {
        for d in 0..4 {
            let u = lab_at(&s.l, nx, ny, wk.bi[k] + DI[d], wk.bj[k] + DJ[d]);
            if u >= 0 {
                rooms[u as usize] = true;
            }
        }
    }
    let before = local(s, p, &rooms, hard, exact);
    for r in 0..nr {
        if changed[r] {
            wk.sav_t[r * 5..r * 5 + 5].copy_from_slice(&s.terms[r * 5..r * 5 + 5]);
        }
    }
    for k in 0..cnt {
        assign(s, p, wk.bi[k], wk.bj[k], new);
    }
    for r in 0..nr {
        if changed[r] {
            let mut o = [0i64; 5];
            room_cost(&s.l, r, p, &mut o);
            s.terms[r * 5..r * 5 + 5].copy_from_slice(&o);
        }
    }
    let mut broken = false;
    if exact {
        for e in 0..p.ne {
            wk.sav_r[e] = s.run[e];
            if changed[p.e[e][0]] || changed[p.e[e][1]] {
                s.run[e] = maxrun(&s.l, nx, ny, p.e[e][0] as i64, p.e[e][1] as i64);
                if keepdoors && s.run[e] < 3 && 3 <= wk.sav_r[e] {
                    broken = true;
                }
            }
        }
    }
    let de = if broken { 0.0 } else { local(s, p, &rooms, hard, exact) - before };
    let mut acc = false;
    if !broken {
        if de <= 0.0 || rng.rand() < (-de / t).exp() {
            acc = true;
        }
    }
    if acc {
        st[0] += de;
        if st[0] < st[1] - 1e-9 {
            st[1] = st[0];
            best.copy_from_slice(&s.l);
        }
        return true;
    }
    for k in 0..cnt {
        assign(s, p, wk.bi[k], wk.bj[k], wk.olds[k]);
    }
    for r in 0..nr {
        if changed[r] {
            s.terms[r * 5..r * 5 + 5].copy_from_slice(&wk.sav_t[r * 5..r * 5 + 5]);
        }
    }
    if exact {
        for e in 0..p.ne {
            s.run[e] = wk.sav_r[e];
        }
    }
    false
}

fn make_p(inp: &Input) -> Result<P, String> {
    if inp.etc_split {
        return Err("etc_split(기타 조각 규칙)는 Rust 판에서 지원하지 않음".into());
    }
    let (nx, ny, nr) = (inp.nx, inp.ny, inp.kk.len());
    if inp.inside.len() != nx * ny || inp.lab.len() != nx * ny {
        return Err("inside·lab 길이가 nx·ny와 다름".into());
    }
    let inside: Vec<bool> = inp.inside.iter().map(|&v| v != 0).collect();
    let (mut ins_i, mut ins_j) = (vec![], vec![]);
    for j in 0..ny {
        for i in 0..nx {
            if inside[j * nx + i] {
                ins_i.push(i as i64);
                ins_j.push(j as i64);
            }
        }
    }
    let mut e: Vec<[usize; 2]> = inp.edges.iter().map(|&[a, b]| if a < b { [a, b] } else { [b, a] }).collect();
    e.sort();
    e.dedup();
    let mut eid = vec![-1i64; nr * nr];
    for (k, &[a, b]) in e.iter().enumerate() {
        eid[a * nr + b] = k as i64;
        eid[b * nr + a] = k as i64;
    }
    let mut bottom = vec![-1i64; nx];
    for (i, bv) in bottom.iter_mut().enumerate() {
        for j in 0..ny {
            if inside[j * nx + i] {
                *bv = j as i64;
            }
        }
    }
    let mut w = [0.0; NPARTS];
    w.copy_from_slice(&inp.w);
    let mut vm = [false; NPARTS];
    vm.copy_from_slice(&inp.viol_mask);
    Ok(P {
        nx,
        ny,
        nr,
        ne: e.len(),
        inside,
        ins_i,
        ins_j,
        kk: inp.kk.clone(),
        need_ext: inp.need_ext.clone(),
        lo: inp.lo.clone(),
        hi: inp.hi.clone(),
        tgt: inp.tgt.clone(),
        tau_r: inp.tau_r.clone(),
        tauc_r: inp.tauc_r.clone(),
        sqm_r: inp.sqm_r.clone(),
        use_tau: inp.use_tau,
        use_core: inp.use_core,
        use_narrow: inp.use_narrow,
        is_core: inp.is_core.clone(),
        is_public: inp.is_public.clone(),
        is_bath: inp.is_bath.clone(),
        liv: inp.liv,
        e,
        eid,
        bottom,
        south_need: inp.south_need,
        w,
        viol_mask: vm,
    })
}

/// 한 시드에서 반환하는 값은 최선 도면·재가열 수·실행 단계 수·위반 합.
pub fn refine(inp: &Input) -> Result<Output, String> {
    let p = make_p(inp)?;
    let mut l = inp.lab.clone();
    for (k, v) in l.iter_mut().enumerate() {
        if !p.inside[k] {
            *v = -1;
        }
    }
    let mut s = new_state(l, &p);
    let mut rng = Rng(splitmix(inp.seed));
    let (steps, t0, t1, hard_max, repair) = (inp.steps, inp.t0, inp.t1, inp.hard_max, inp.repair);
    let (polish, keepdoors, early, stall, check_every) = (inp.polish, inp.keepdoors, inp.early, inp.stall, inp.check_every);
    let ncell = p.nx * p.ny;
    let mut wk = Work { bi: vec![0; ncell + 8], bj: vec![0; ncell + 8], olds: vec![0; ncell + 8], sav_t: vec![0; p.nr * 5], sav_r: vec![0; p.ne.max(1)] };
    let mut exact = polish || keepdoors;
    let mut hard = 1.0;
    let mut st = [0.0f64; 2];
    st[0] = energy_now(&s, &p, hard, exact);
    st[1] = st[0];
    let mut best = s.l.clone();
    let mut run_steps = 0i64;
    let mut done = false;
    let (mut tb, mut ta) = (f64::INFINITY, 0i64);
    // 배수 증가 구간과 보정 제안 시작 시점은 설계값(실측 근거 없음)이다.
    for step in 0..steps {
        if step % 10000 == 0 {
            hard = if polish { hard_max } else { 1.0 + (hard_max - 1.0) * 1.0f64.min(step as f64 / (0.8 * steps as f64)) };
            st[0] = energy_now(&s, &p, hard, exact);
            st[1] = st[0];
            best.copy_from_slice(&s.l);
        }
        let late = polish || step as f64 >= 0.8 * steps as f64;
        if early && step > 0 && step % check_every == 0 && late {
            if violations_of(&best, &p) == 0.0 {
                done = true;
                break;
            }
            if st[1] < tb - 1e-9 {
                tb = st[1];
                ta = step;
            }
            if step - ta >= stall {
                break;
            }
        }
        let t = t0 * (t1 / t0).powf(step as f64 / (1i64.max(steps - 1)) as f64);
        let prep = if polish || step as f64 > 0.6 * steps as f64 { repair } else { 0.0 };
        step_once(&mut s, &mut best, &mut st, &mut rng, &p, t, prep, hard, exact, keepdoors, &mut wk);
        run_steps += 1;
        if early && late && st[1] < tb - 1e-9 {
            tb = st[1];
            ta = step;
        }
    }
    let mut cycles = 0;
    if !done {
        for _ in 0..inp.reheats {
            if violations_of(&best, &p) == 0.0 {
                break;
            }
            cycles += 1;
            s.l.copy_from_slice(&best);
            build(&mut s, &p);
            exact = true;
            hard = hard_max;
            st[0] = energy_now(&s, &p, hard, exact);
            st[1] = st[0];
            best.copy_from_slice(&s.l);
            let n = steps / 4;
            tb = f64::INFINITY;
            ta = 0;
            for step in 0..n {
                if early && step > 0 && step % check_every == 0 {
                    if violations_of(&best, &p) == 0.0 {
                        break;
                    }
                    if st[1] < tb - 1e-9 {
                        tb = st[1];
                        ta = step;
                    }
                    if step - ta >= stall / 2 {
                        break;
                    }
                }
                let t = 1.0 * (t1 / 1.0).powf(step as f64 / (1i64.max(n - 1)) as f64);
                step_once(&mut s, &mut best, &mut st, &mut rng, &p, t, repair * 1.5, hard, exact, keepdoors, &mut wk);
                run_steps += 1;
                if early && st[1] < tb - 1e-9 {
                    tb = st[1];
                    ta = step;
                }
            }
        }
    }
    let viol = violations_of(&best, &p);
    Ok(Output { lab: best, reheats: cycles, steps_run: run_steps, viol })
}

/// JSON 입력 → JSON 출력(네이티브 실행 파일과 WebAssembly가 같이 씀).
pub fn refine_json(s: &str) -> String {
    match serde_json::from_str::<Input>(s).map_err(|e| e.to_string()).and_then(|i| refine(&i)) {
        Ok(o) => serde_json::to_string(&o).unwrap(),
        Err(e) => serde_json::json!({ "error": e }).to_string(),
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use wasm_bindgen::prelude::*;
    #[wasm_bindgen]
    pub fn refine(input: &str) -> String {
        super::refine_json(input)
    }
}
