//! 문 그래프 탐색과 평면성 검사.
mod nll;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

const PUB: [&str; 4] = ["현관", "거실", "주방", "기타"];
const BED: [&str; 2] = ["침실", "안방"];
const SUITE: [&str; 2] = ["화장실", "드레스룸"];
const DEFAULT_ITERS: usize = 400000;

#[derive(Deserialize)]
pub struct Job {
    pub soft: Option<String>,
    pub nll: Option<nll::Tables>,
    pub types: Vec<String>,
    pub degree: HashMap<String, Vec<f64>>,
    #[serde(rename = "edgeRatio")]
    pub edge_ratio: f64,
    pub outside: Option<Vec<String>>,
    pub seed: f64,
    pub restarts: usize,
    pub sweeps: usize,
    pub keep: usize,
    #[serde(rename = "doorShare")]
    pub door_share: Option<HashMap<String, f64>>,
    pub iters: Option<usize>,
    /// 넣을 벌점 항(번호): 예 "G1-G7", "G1-G6", "G1,G3,G5,G6", "G1,G3". 항 정의는 struct Pen 위 표.
    pub terms: Option<String>,
    pub trace: Option<bool>,
    pub weights: Option<Vec<f64>>,
    /// 보완 실험: Some(k)면 SA 대신 가능 그래프 위 균일 무작위 걸음(대칭 제안 + 불가능 거부 → 정상분포 균일)에서
    /// thin번 제안마다 1개씩 k개를 뽑아 graphs로 낸다(에너지 = 목적식 값). 재시작마다 새 시작 그래프.
    pub sample: Option<usize>,
    pub thin: Option<usize>,
    /// 보완 실험: true면 graphs에 방문 횟수(visits)를 싣는다(keep이 차지 않을 때만 정확).
    pub visits: Option<bool>,
    ///   "walk"       = SA 대신 가능 그래프 위 균일 무작위 걸음에서 뽑아 벌점 0인 서로 다른 그래프만 남김(keep개 또는 얻은 만큼).
    ///                  뽑는 횟수 상한 = sample(없으면 restarts·sweeps), 뽑기 사이 제안 수 = thin(없으면 실 쌍 수 n(n−1)/2) → 제안 수가 SA 본 탐색과 같음.
    ///   "tie-random" = SA는 그대로, 탐색 중 만난 벌점 0 그래프 전체(동점 해)에서 무작위 keep개.
    pub cand: Option<String>,
    #[serde(rename = "pairFreq")]
    pub pair_freq: Option<HashMap<String, f64>>,
}

#[derive(Serialize)]
pub struct Graph {
    pub edges: Vec<[usize; 2]>,
    pub energy: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visits: Option<u32>,
}

#[derive(Serialize)]
pub struct Output {
    pub backend: String,
    #[serde(rename = "rngSeed")]
    pub rng_seed: i64,
    pub graphs: Vec<Graph>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trace: Option<Vec<Graph>>,
    /// cand를 준 실행만: 뽑기·거부·동점 해 수 등(없으면 출력에 없음 = 현행과 같은 JSON).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stats: Option<serde_json::Value>,
}

fn splitmix(x: u64) -> u64 {
    let x = x.wrapping_add(0x9E3779B97F4A7C15);
    let mut z = x;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
    z ^= z >> 31;
    if z == 0 {
        z = 1;
    }
    z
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
    fn randint(&mut self, n: usize) -> usize {
        let k = (self.rand() * n as f64) as usize;
        if k >= n {
            n - 1
        } else {
            k
        }
    }
}

struct Obj {
    srcs: Vec<usize>,
    pen: Pen,
    costs: Option<nll::Costs>,
}

/// 1단계 벌점 항(번호 순, 목적 = 넣은 항의 합). TD(v) = Σ_u d(v,u), d = 문 수 거리, B = 침실(안방 제외), m = |B|.
///   G1 거실>현관      max(0, TD(거실) − TD(현관) + 1)
///   G2 주방>현관      max(0, TD(주방) − TD(현관) + 1)
///   G3 거실>안방      max(0, TD(거실) − TD(안방) + 1)
///   G4 주방>안방      max(0, TD(주방) − TD(안방) + 1)
///   G5 현관>침실평균  max(0, m·TD(현관) − Σ_b TD(b) + 1) / m
///   G6 안방>침실평균  max(0, m·TD(안방) − Σ_b TD(b) + 1) / m
///   G7 현관–주방 비직결  max(0, 2 − d(현관, 주방))  (문 하나로 바로 이어지면 1)
///   G8 현관–침실 비직결  Σ_{b ∈ 침실 ∪ 안방} max(0, 2 − d(현관, b))  (현관과 문 하나로 이어진 침실·안방마다 1)
struct Pen {
    l: usize,
    k: usize,
    e: usize,
    mb: usize,
    beds: Vec<usize>,
    on: [bool; 8], // 넣은 벌점 항 G1..G8
}

/// "G1-G7", "G1,G3,G5,G6" → 넣은 항 표시. 번호는 1..8.
fn parse_terms(s: &str) -> Result<[bool; 8], String> {
    let mut on = [false; 8];
    let num = |t: &str| -> Result<usize, String> {
        let t = t.trim();
        let k: usize = t.strip_prefix('G').and_then(|x| x.parse().ok()).ok_or(format!("벌점 항 이름 {} 모름(G1..G8)", t))?;
        if (1..=8).contains(&k) { Ok(k) } else { Err(format!("벌점 항 {} 없음(G1..G8)", t)) }
    };
    for part in s.split(',').filter(|p| !p.trim().is_empty()) {
        match part.split_once('-') {
            Some((a, b)) => { let (a, b) = (num(a)?, num(b)?); for k in a..=b { on[k - 1] = true; } }
            None => on[num(part)? - 1] = true,
        }
    }
    Ok(on)
}

fn build_pen(types: &[String], on: [bool; 8]) -> Result<Obj, String> {
    let one = |tp: &str| types.iter().position(|t| t == tp).ok_or(format!("벌점 항 G1–G8: {} 없음", tp));
    let g = Pen { l: one("거실")?, k: one("주방")?, e: one("현관")?, mb: one("안방")?, beds: types.iter().enumerate().filter(|(_, t)| t.as_str() == "침실").map(|(i, _)| i).collect(), on };
    let mut srcs = vec![g.l, g.k, g.e, g.mb];
    srcs.extend(g.beds.iter());
    Ok(Obj { srcs, costs: None, pen: g })
}

/// 문 그래프의 E8(연결 그래프 전제: check가 연결을 보장). srcs 순서 = [L, K, E, MB, 침실들].
fn pen_energy(m: &[u8], n: usize, g: &Pen, o: &Obj, sc: &mut Scratch) -> f64 {
    let ns = o.srcs.len();
    const INF: i64 = 1 << 30;
    sc.dist.clear();
    sc.dist.resize(n, INF);
    let mut td = vec![0i64; ns];
    for (k, &s) in o.srcs.iter().enumerate() {
        for x in sc.dist.iter_mut() {
            *x = INF;
        }
        sc.dist[s] = 0;
        sc.q[0] = s;
        let (mut h, mut tl) = (0usize, 1usize);
        let mut sum = 0i64;
        while h < tl {
            let u = sc.q[h];
            h += 1;
            sum += sc.dist[u];
            for w in 0..n {
                if m[u * n + w] != 0 && sc.dist[w] == INF {
                    sc.dist[w] = sc.dist[u] + 1;
                    sc.q[tl] = w;
                    tl += 1;
                }
            }
        }
        if tl < n {
            sum += (n - tl) as i64 * n as i64; // 닿지 않는 실(check 밖에서만): 깊이 n으로 셈
        }
        td[k] = sum;
    }
    let (l, k, e, mb) = (td[0], td[1], td[2], td[3]);
    let h = |v: i64| if v > 0 { v as f64 } else { 0.0 };
    if let Some(costs) = &o.costs {
        let mm = g.beds.len() as i64;
        let sb: i64 = td[4..].iter().sum();
        let avg = |x| if mm == 0 { 0.0 } else { h(mm*x - sb + 1) / mm as f64 };
        let direct = |i: usize| m[g.e*n+i] as f64;
        return costs.score(m, n, [
            h(l-e+1), h(k-e+1), h(l-mb+1), h(k-mb+1), avg(e), avg(mb),
            direct(g.k), direct(g.mb) + g.beds.iter().map(|&b| direct(b)).sum::<f64>()
        ], &g.on);
    }
    let on = &g.on;
    let mut en = 0.0;
    if on[0] { en += h(l - e + 1); } // G1 거실>현관
    if on[1] { en += h(k - e + 1); } // G2 주방>현관
    if on[2] { en += h(l - mb + 1); } // G3 거실>안방
    if on[3] { en += h(k - mb + 1); } // G4 주방>안방
    let mm = g.beds.len() as i64;
    if mm > 0 {
        let sb: i64 = td[4..].iter().sum();
        if on[4] { en += h(mm * e - sb + 1) / mm as f64; } // G5 현관>침실평균
        if on[5] { en += h(mm * mb - sb + 1) / mm as f64; } // G6 안방>침실평균
    }
    if on[6] && m[g.e * n + g.k] != 0 {
        en += 1.0; // G7 현관–주방 비직결: d(현관, 주방) = 1이면 max(0, 2 − 1) = 1
    }
    if on[7] {
        // G8 현관–침실 비직결: 현관과 직결된 침실·안방마다 max(0, 2 − 1) = 1
        if m[g.e * n + g.mb] != 0 { en += 1.0; }
        for &b in &g.beds { if m[g.e * n + b] != 0 { en += 1.0; } }
    }
    en
}

struct Scratch {
    dist: Vec<i64>,
    q: Vec<usize>,
}

fn block_energy(m: &[u8], n: usize, o: &Obj, sc: &mut Scratch) -> f64 {
    pen_energy(m,n,&o.pen,o,sc)
}

// ---------------------------------------------------------------- 가능성 판정 (make_spec)
struct Spec {
    lo: Vec<f64>,
    hi: Vec<f64>,
    cap: i64,
    need: Vec<usize>,
    bad: Vec<bool>,
    cat: Vec<[bool; 6]>,
    ent: i64,
    baths: Vec<usize>,
    bath_max: i64,
}

fn pair_key(a: &str, b: &str) -> String {
    if a <= b {
        format!("{}|{}", a, b)
    } else {
        format!("{}|{}", b, a)
    }
}

fn make_spec(types: &[String], degree: &HashMap<String, Vec<f64>>, edge_ratio: f64, outside: &Option<Vec<String>>, share: &HashMap<String, f64>) -> Spec {
    let n = types.len();
    let allowed = |a: &str, b: &str| {
        let k = pair_key(a, b);
        share.is_empty() || share.get(&k).copied().unwrap_or(0.0) > 0.0
    };
    let mut lo = vec![-1.0; n];
    let mut hi = vec![-1.0; n];
    for (i, t) in types.iter().enumerate() {
        if let Some(d) = degree.get(t) {
            if !d.is_empty() {
                lo[i] = d[0];
                hi[i] = d[1];
            }
        }
    }
    let mut bad = vec![false; n * n];
    for i in 0..n {
        for j in 0..n {
            if i != j && !allowed(&types[i], &types[j]) {
                bad[i * n + j] = true;
            }
        }
    }
    let has = |set: &[&str], t: &str| set.contains(&t);
    let cat: Vec<[bool; 6]> = types
        .iter()
        .map(|t| {
            let t = t.as_str();
            [has(&PUB, t), has(&BED, t), has(&SUITE, t), t == "침실", t == "안방", t == "드레스룸"]
        })
        .collect();
    let need: Vec<usize> = match outside {
        Some(o) if !o.is_empty() => types.iter().enumerate().filter(|(_, t)| o.contains(t)).map(|(i, _)| i).collect(),
        _ => vec![],
    };
    let cap = (edge_ratio * (std::cmp::max(1, 3 * n as i64 - 6) as f64) + 1e-9).floor() as i64;
    let ent = types.iter().position(|t| t == "현관").map(|p| p as i64).unwrap_or(-1);
    let baths: Vec<usize> = types.iter().enumerate().filter(|(_, t)| t.as_str() == "화장실").map(|(i, _)| i).collect();
    Spec { lo, hi, cap, need, bad, cat, ent, baths, bath_max: 2 }
}

// ---------------------------------------------------------------- 평면성: 이중 연결 블록(Tarjan, 반복형) + DMP
fn blocks(v: usize, ea: &[usize], eb: &[usize], m: usize, blk: &mut [i64]) -> i64 {
    let mut deg = vec![0usize; v];
    for e in 0..m {
        deg[ea[e]] += 1;
        deg[eb[e]] += 1;
    }
    let mut st = vec![0usize; v + 1];
    for x in 0..v {
        st[x + 1] = st[x] + deg[x];
    }
    let mut an = vec![0usize; 2 * m];
    let mut ae = vec![0usize; 2 * m];
    let mut fill: Vec<usize> = st[..v].to_vec();
    for e in 0..m {
        let (a, b) = (ea[e], eb[e]);
        an[fill[a]] = b;
        ae[fill[a]] = e;
        fill[a] += 1;
        an[fill[b]] = a;
        ae[fill[b]] = e;
        fill[b] += 1;
    }
    let mut disc = vec![-1i64; v];
    let mut low = vec![0i64; v];
    let mut es = vec![0usize; m + 1];
    let mut ne = 0usize;
    let mut fu = vec![0usize; v];
    let mut fp = vec![0i64; v];
    let mut fi = vec![0usize; v];
    let mut t = 0i64;
    let mut nb = 0i64;
    for r in 0..v {
        if disc[r] >= 0 || deg[r] == 0 {
            continue;
        }
        disc[r] = t;
        low[r] = t;
        t += 1;
        let mut top: i64 = 0;
        fu[0] = r;
        fp[0] = -1;
        fi[0] = st[r];
        while top >= 0 {
            let tp = top as usize;
            let u = fu[tp];
            if fi[tp] < st[u + 1] {
                let k = fi[tp];
                fi[tp] += 1;
                let (w, ei) = (an[k], ae[k]);
                if ei as i64 == fp[tp] {
                    continue;
                }
                if disc[w] < 0 {
                    es[ne] = ei;
                    ne += 1;
                    disc[w] = t;
                    low[w] = t;
                    t += 1;
                    top += 1;
                    let nt = top as usize;
                    fu[nt] = w;
                    fp[nt] = ei as i64;
                    fi[nt] = st[w];
                } else if disc[w] < disc[u] {
                    es[ne] = ei;
                    ne += 1;
                    if disc[w] < low[u] {
                        low[u] = disc[w];
                    }
                }
            } else {
                let pe = fp[tp];
                top -= 1;
                if top >= 0 {
                    let p = fu[top as usize];
                    if low[u] < low[p] {
                        low[p] = low[u];
                    }
                    if low[u] >= disc[p] {
                        loop {
                            ne -= 1;
                            let x = es[ne];
                            blk[x] = nb;
                            if x as i64 == pe {
                                break;
                            }
                        }
                        nb += 1;
                    }
                }
            }
        }
    }
    nb
}

/// 이중 연결 블록 하나(간선 m개)의 DMP 평면성 판정.
fn dmp(v: usize, ea: &[usize], eb: &[usize], m: usize) -> bool {
    let mut a_m = vec![false; v * v];
    let mut inb = vec![false; v];
    for e in 0..m {
        a_m[ea[e] * v + eb[e]] = true;
        a_m[eb[e] * v + ea[e]] = true;
        inb[ea[e]] = true;
        inb[eb[e]] = true;
    }
    let (a0, b0) = (ea[0], eb[0]);
    let mut prev = vec![-1i64; v];
    let mut q = vec![0usize; v];
    prev[b0] = b0 as i64;
    q[0] = b0;
    let (mut h, mut tl) = (0usize, 1usize);
    while h < tl && prev[a0] < 0 {
        let u = q[h];
        h += 1;
        for w in 0..v {
            if a_m[u * v + w] && prev[w] < 0 && !(u == b0 && w == a0) {
                prev[w] = u as i64;
                q[tl] = w;
                tl += 1;
            }
        }
    }
    if prev[a0] < 0 {
        return true;
    }
    let max_f = m + 4;
    let fw = v + 1;
    let mut f = vec![0usize; max_f * fw];
    let mut fl = vec![0usize; max_f];
    let mut l = 0usize;
    let mut x = a0;
    loop {
        f[l] = x;
        l += 1;
        if x == b0 {
            break;
        }
        x = prev[x] as usize;
    }
    fl[0] = l;
    for k in 0..l {
        f[fw + k] = f[k];
    }
    fl[1] = l;
    let mut nf = 2usize;
    let mut hv = vec![false; v];
    let mut he = vec![false; v * v];
    let mut cnt = 0usize;
    for k in 0..l {
        let (u, w) = (f[k], f[(k + 1) % l]);
        hv[u] = true;
        if !he[u * v + w] {
            he[u * v + w] = true;
            he[w * v + u] = true;
            cnt += 1;
        }
    }
    let mut comp = vec![-1i64; v];
    let mut att = vec![false; (v + m) * v];
    let mut fh = vec![false; max_f * v];
    let mut path = vec![0usize; v + 1];
    let mut tmp = vec![0usize; 2 * (v + 1)];
    while cnt < m {
        for fi in 0..nf {
            for k in 0..v {
                fh[fi * v + k] = false;
            }
            for k in 0..fl[fi] {
                fh[fi * v + f[fi * fw + k]] = true;
            }
        }
        let mut nfr = 0usize;
        let mut fra = vec![0i64; v + m];
        let mut frb = vec![0i64; v + m];
        for e in 0..m {
            let (a, b) = (ea[e], eb[e]);
            if hv[a] && hv[b] && !he[a * v + b] {
                for k in 0..v {
                    att[nfr * v + k] = false;
                }
                att[nfr * v + a] = true;
                att[nfr * v + b] = true;
                fra[nfr] = a as i64;
                frb[nfr] = b as i64;
                nfr += 1;
            }
        }
        for c in comp.iter_mut() {
            *c = -1;
        }
        let mut nc = 0i64;
        for s in 0..v {
            if !inb[s] || hv[s] || comp[s] >= 0 {
                continue;
            }
            for k in 0..v {
                att[nfr * v + k] = false;
            }
            comp[s] = nc;
            q[0] = s;
            let (mut h, mut tl) = (0usize, 1usize);
            while h < tl {
                let u = q[h];
                h += 1;
                for w in 0..v {
                    if a_m[u * v + w] {
                        if hv[w] {
                            att[nfr * v + w] = true;
                        } else if comp[w] < 0 {
                            comp[w] = nc;
                            q[tl] = w;
                            tl += 1;
                        }
                    }
                }
            }
            fra[nfr] = -1;
            frb[nfr] = nc;
            nfr += 1;
            nc += 1;
        }
        let mut pick: i64 = -1;
        let mut pface: i64 = -1;
        for r in 0..nfr {
            let (mut nok, mut first) = (0, -1i64);
            for fi in 0..nf {
                let mut ok = true;
                for k in 0..v {
                    if att[r * v + k] && !fh[fi * v + k] {
                        ok = false;
                        break;
                    }
                }
                if ok {
                    nok += 1;
                    if first < 0 {
                        first = fi as i64;
                    }
                }
            }
            if nok == 0 {
                return false;
            }
            if nok == 1 {
                pick = r as i64;
                pface = first;
                break;
            }
            if pick < 0 {
                pick = r as i64;
                pface = first;
            }
        }
        let pick = pick as usize;
        let p_len;
        if fra[pick] >= 0 {
            path[0] = fra[pick] as usize;
            path[1] = frb[pick] as usize;
            p_len = 2;
        } else {
            let c = frb[pick];
            let mut s0 = usize::MAX;
            for k in 0..v {
                if att[pick * v + k] {
                    s0 = k;
                    break;
                }
            }
            for x in prev.iter_mut() {
                *x = -2;
            }
            let (mut h, mut tl) = (0usize, 0usize);
            for w in 0..v {
                if a_m[s0 * v + w] && comp[w] == c {
                    prev[w] = s0 as i64;
                    q[tl] = w;
                    tl += 1;
                }
            }
            let (mut end, mut endu) = (usize::MAX, usize::MAX);
            while h < tl && end == usize::MAX {
                let u = q[h];
                h += 1;
                for w in 0..v {
                    if !a_m[u * v + w] {
                        continue;
                    }
                    if hv[w] && w != s0 {
                        end = w;
                        endu = u;
                        break;
                    }
                    if comp[w] == c && prev[w] == -2 {
                        prev[w] = u as i64;
                        q[tl] = w;
                        tl += 1;
                    }
                }
            }
            if end == usize::MAX {
                return false;
            }
            let mut pp = 0usize;
            path[pp] = end;
            pp += 1;
            let mut x = endu;
            while x != s0 {
                path[pp] = x;
                pp += 1;
                x = prev[x] as usize;
            }
            path[pp] = s0;
            pp += 1;
            path[..pp].reverse();
            p_len = pp;
        }
        // 면 나누기
        let ff = pface as usize;
        let flen = fl[ff];
        let (u, w) = (path[0], path[p_len - 1]);
        let (mut iu, mut iv) = (usize::MAX, usize::MAX);
        for k in 0..flen {
            if f[ff * fw + k] == u {
                iu = k;
            }
            if f[ff * fw + k] == w {
                iv = k;
            }
        }
        let mut n1 = 0usize;
        let mut k = iu;
        loop {
            tmp[n1] = f[ff * fw + k];
            n1 += 1;
            if k == iv {
                break;
            }
            k = (k + 1) % flen;
        }
        for k in (1..=(p_len - 2)).rev() {
            tmp[n1] = path[k];
            n1 += 1;
        }
        let mut f2 = vec![0usize; v + 1];
        let mut n2 = 0usize;
        let mut k = iv;
        loop {
            f2[n2] = f[ff * fw + k];
            n2 += 1;
            if k == iu {
                break;
            }
            k = (k + 1) % flen;
        }
        for k in 1..(p_len - 1) {
            f2[n2] = path[k];
            n2 += 1;
        }
        for k in 0..n1 {
            f[ff * fw + k] = tmp[k];
        }
        fl[ff] = n1;
        for k in 0..n2 {
            f[nf * fw + k] = f2[k];
        }
        fl[nf] = n2;
        nf += 1;
        for k in 0..(p_len - 1) {
            let (a, b) = (path[k], path[k + 1]);
            if !he[a * v + b] {
                he[a * v + b] = true;
                he[b * v + a] = true;
                cnt += 1;
            }
        }
        for k in 0..p_len {
            hv[path[k]] = true;
        }
    }
    true
}

fn is_planar(v: usize, ea: &[usize], eb: &[usize], m: usize) -> bool {
    if v >= 3 && (m as i64) > 3 * v as i64 - 6 {
        return false;
    }
    let mut blk = vec![-1i64; m.max(1)];
    let nb = blocks(v, ea, eb, m, &mut blk);
    let mut ba = vec![0usize; m.max(1)];
    let mut bb = vec![0usize; m.max(1)];
    let mut seen = vec![false; v];
    for b in 0..nb {
        let mut k = 0usize;
        for s in seen.iter_mut() {
            *s = false;
        }
        let mut nv = 0usize;
        for e in 0..m {
            if blk[e] == b {
                ba[k] = ea[e];
                bb[k] = eb[e];
                k += 1;
                if !seen[ea[e]] {
                    seen[ea[e]] = true;
                    nv += 1;
                }
                if !seen[eb[e]] {
                    seen[eb[e]] = true;
                    nv += 1;
                }
            }
        }
        if nv < 5 || k <= nv + 2 {
            continue;
        }
        if (k as i64) > 3 * nv as i64 - 6 {
            return false;
        }
        if !dmp(v, &ba, &bb, k) {
            return false;
        }
    }
    true
}

fn planar_m(m: &[u8], n: usize, need: &[usize]) -> bool {
    let nn = need.len();
    let v = if nn > 0 { n + 1 } else { n };
    let mut ea = Vec::new();
    let mut eb = Vec::new();
    for i in 0..n {
        for j in (i + 1)..n {
            if m[i * n + j] != 0 {
                ea.push(i);
                eb.push(j);
            }
        }
    }
    for &t in need {
        ea.push(t);
        eb.push(n);
    }
    let k = ea.len();
    ea.push(0);
    eb.push(0);
    is_planar(v, &ea, &eb, k)
}

fn connected(m: &[u8], n: usize) -> bool {
    let mut seen = vec![false; n];
    let mut q = vec![0usize; n];
    seen[0] = true;
    q[0] = 0;
    let mut tl = 1usize;
    let mut c = 1usize;
    while tl > 0 {
        tl -= 1;
        let u = q[tl];
        for v in 0..n {
            if m[u * n + v] != 0 && !seen[v] {
                seen[v] = true;
                c += 1;
                q[tl] = v;
                tl += 1;
            }
        }
    }
    c == n
}

fn door_reach_all(m: &[u8], n: usize, cat: &[[bool; 6]], ent: i64) -> bool {
    if ent < 0 {
        return n == 0;
    }
    let mut r_ = vec![false; n];
    r_[ent as usize] = true;
    let mut changed = true;
    while changed {
        changed = false;
        for r in 0..n {
            if r_[r] {
                continue;
            }
            for w in 0..n {
                if m[r * n + w] == 0 || !r_[w] {
                    continue;
                }
                if cat[w][1] && !cat[r][2] {
                    continue;
                }
                let ok = if cat[r][0] {
                    cat[w][0]
                } else if cat[r][3] {
                    cat[w][0]
                } else if cat[r][4] {
                    cat[w][0] || cat[w][5]
                } else {
                    true
                };
                if ok {
                    r_[r] = true;
                    changed = true;
                    break;
                }
            }
        }
    }
    r_.iter().all(|&x| x)
}

fn check(m: &[u8], n: usize, sp: &Spec) -> bool {
    let mut mm = 0i64;
    for i in 0..n {
        let mut d = 0i64;
        for j in 0..n {
            d += m[i * n + j] as i64;
        }
        if sp.lo[i] >= 0.0 && ((d as f64) < sp.lo[i] || (d as f64) > sp.hi[i]) {
            return false;
        }
        mm += d;
    }
    mm /= 2;
    if mm > sp.cap {
        return false;
    }
    if !connected(m, n) {
        return false;
    }
    if !planar_m(m, n, &sp.need) {
        return false;
    }
    for i in 0..n {
        for j in 0..n {
            if m[i * n + j] != 0 && sp.bad[i * n + j] {
                return false;
            }
        }
    }
    for &b in &sp.baths {
        let mut d = 0i64;
        for j in 0..n {
            d += m[b * n + j] as i64;
        }
        if d > sp.bath_max {
            return false;
        }
    }
    door_reach_all(m, n, &sp.cat, sp.ent)
}

// ---------------------------------------------------------------- 시작 그래프·블록 SA
fn dv(lo: &[f64], hi: &[f64], i: usize, d: i64) -> f64 {
    if lo[i] < 0.0 {
        return 0.0;
    }
    let d = d as f64;
    f64::max(0.0, lo[i] - d) + f64::max(0.0, d - hi[i])
}

fn start_graph(n: usize, sp: &Spec, rng: &mut Rng, iters: usize) -> Option<Vec<u8>> {
    for _tries in 0..20 {
        let mut m = vec![0u8; n * n];
        let mut order: Vec<usize> = (0..n).collect();
        for k in (1..n).rev() {
            let r = rng.randint(k + 1);
            order.swap(k, r);
        }
        for t in 1..n {
            let (u, v) = (order[t], order[rng.randint(t)]);
            m[u * n + v] = 1;
            m[v * n + u] = 1;
        }
        let mut deg = vec![0i64; n];
        let mut mc = 0i64;
        for i in 0..n {
            for j in (i + 1)..n {
                if m[i * n + j] != 0 {
                    deg[i] += 1;
                    deg[j] += 1;
                    mc += 1;
                }
            }
        }
        let mut v = std::cmp::max(0, mc - sp.cap) as f64 * 1.0;
        for i in 0..n {
            v += dv(&sp.lo, &sp.hi, i, deg[i]);
        }
        let l = iters / 20;
        for it in 0..l {
            if v == 0.0 && check(&m, n, sp) {
                return Some(m);
            }
            let t = 0.5 * 0.02f64.powf(it as f64 / l as f64);
            let i = rng.randint(n);
            let j = rng.randint(n);
            if i == j {
                continue;
            }
            let add: u8 = 1 - m[i * n + j];
            let s: i64 = if add != 0 { 1 } else { -1 };
            let before = dv(&sp.lo, &sp.hi, i, deg[i]) + dv(&sp.lo, &sp.hi, j, deg[j]) + std::cmp::max(0, mc - sp.cap) as f64;
            let after = dv(&sp.lo, &sp.hi, i, deg[i] + s) + dv(&sp.lo, &sp.hi, j, deg[j] + s) + std::cmp::max(0, mc + s - sp.cap) as f64;
            let d = after - before;
            if d > 0.0 && rng.rand() >= (-d / t).exp() {
                continue;
            }
            m[i * n + j] = add;
            m[j * n + i] = add;
            if (add != 0 && !planar_m(&m, n, &sp.need)) || (add == 0 && !connected(&m, n)) {
                m[i * n + j] = 1 - add;
                m[j * n + i] = 1 - add;
                continue;
            }
            deg[i] += s;
            deg[j] += s;
            mc += s;
            v += d;
        }
    }
    None
}

fn key_of(m: &[u8], n: usize, out: &mut [u64]) {
    for x in out.iter_mut() {
        *x = 0;
    }
    let mut b = 0usize;
    for i in 0..n {
        for j in (i + 1)..n {
            if m[i * n + j] != 0 {
                out[b >> 6] |= 1u64 << (b & 63);
            }
            b += 1;
        }
    }
}

struct Keep {
    keys: Vec<u64>, // keep * w
    es: Vec<f64>,
    ords: Vec<i64>,
    cnt: usize,
    seq: i64,
    vis: Vec<u32>,
    w: usize,
    keep: usize,
    kb: Vec<u64>,
}

impl Keep {
    /// 에너지 낮은 keep개를 유지(같은 에너지는 먼저 본 것이 앞).
    fn note(&mut self, m: &[u8], n: usize, e: f64) {
        let c = self.cnt;
        let mut wi = 0usize;
        if c == self.keep {
            for k in 1..c {
                if self.es[k] > self.es[wi] || (self.es[k] == self.es[wi] && self.ords[k] > self.ords[wi]) {
                    wi = k;
                }
            }
            if !(e < self.es[wi]) {
                return;
            }
        }
        key_of(m, n, &mut self.kb);
        let w = self.w;
        for k in 0..c {
            if self.keys[k * w..(k + 1) * w] == self.kb[..] {
                self.vis[k] += 1;
                return;
            }
        }
        self.seq += 1;
        if c < self.keep {
            self.keys[c * w..(c + 1) * w].copy_from_slice(&self.kb);
            self.es[c] = e;
            self.ords[c] = self.seq;
            self.vis[c] = 1;
            self.cnt = c + 1;
        } else {
            self.keys[wi * w..(wi + 1) * w].copy_from_slice(&self.kb);
            self.es[wi] = e;
            self.ords[wi] = self.seq;
            self.vis[wi] = 1;
        }
    }
}

fn flip(m: &mut [u8], n: usize, i: usize, j: usize) {
    m[i * n + j] = 1 - m[i * n + j];
    m[j * n + i] = m[i * n + j];
}

#[allow(clippy::too_many_arguments)]
fn block_sa(n: usize, o: &Obj, sp: &Spec, rng: &mut Rng, restarts: usize, sweeps: usize, keep: usize, iters: usize, mut trace: Option<&mut Vec<Graph>>, mut pool: Option<&mut TiePool>) -> Keep {
    let p = n * (n - 1) / 2;
    let w = (p + 63) / 64;
    let mut keeper = Keep { keys: vec![0; keep * w], es: vec![0.0; keep], ords: vec![0; keep], cnt: 0, seq: 0, vis: vec![0; keep], w, keep, kb: vec![0; w] };
    let mut sc = Scratch { dist: Vec::new(), q: vec![0; n] };
    let mut ds = vec![0.0f64; 200];
    let snap = |m: &[u8], e: f64| Graph { edges: (0..n).flat_map(|i| ((i + 1)..n).map(move |j| [i, j])).filter(|&[i, j]| m[i * n + j] == 1).collect(), energy: e, visits: None };
    for r in 0..restarts {
        let mut m = match start_graph(n, sp, rng, iters) {
            Some(m) => m,
            None => continue,
        };
        let mut e = block_energy(&m, n, o, &mut sc);
        keeper.note(&m, n, e);
        if let Some(pl) = pool.as_deref_mut() {
            pl.add(&m, n, e);
        }
        let rec = r == 0 && trace.is_some();
        if rec {
            trace.as_deref_mut().unwrap().push(snap(&m, e));
        }
        let mut nd = 0usize;
        for _t in 0..200 {
            let i = rng.randint(n);
            let j = rng.randint(n);
            if i == j {
                continue;
            }
            flip(&mut m, n, i, j);
            if check(&m, n, sp) {
                let d = (block_energy(&m, n, o, &mut sc) - e).abs();
                if d > 1e-12 {
                    ds[nd] = d;
                    nd += 1;
                }
            }
            flip(&mut m, n, i, j);
        }
        let s0 = if nd > 0 {
            let mut s: Vec<f64> = ds[..nd].to_vec();
            s.sort_by(|a, b| a.partial_cmp(b).unwrap());
            s[nd >> 1]
        } else {
            1.0
        };
        let (t0, t1) = (2.0 * s0, 0.01 * s0);
        for wi in 0..sweeps {
            let expo = if sweeps > 1 { wi as f64 / (sweeps - 1) as f64 } else { 1.0 };
            let t = t0 * (t1 / t0).powf(expo);
            for _t in 0..p {
                let i = rng.randint(n);
                let j = rng.randint(n);
                if i == j {
                    continue;
                }
                let swap = if o.costs.is_some() { nll::exchange(&mut m, n, i, j, rng) } else { None };
                flip(&mut m, n, i, j);
                if !check(&m, n, sp) {
                    flip(&mut m, n, i, j);
                    if let Some((a,b)) = swap { flip(&mut m, n, a, b); }
                    continue;
                }
                let e2 = block_energy(&m, n, o, &mut sc);
                if e2 <= e || rng.rand() < ((e - e2) / t).exp() {
                    let changed = (e2 - e).abs() > 1e-12;
                    e = e2;
                    keeper.note(&m, n, e);
                    if let Some(pl) = pool.as_deref_mut() {
                        pl.add(&m, n, e);
                    }
                    if rec && changed {
                        trace.as_deref_mut().unwrap().push(snap(&m, e));
                    }
                } else {
                    flip(&mut m, n, i, j);
                    if let Some((a,b)) = swap { flip(&mut m, n, a, b); }
                }
            }
        }
    }
    keeper
}

pub fn solve(job: &Job) -> Result<Output, String> {
    let n = job.types.len();
    if n < 4 || job.keep == 0 { return Err("bad job".into()); }
    if job.weights.is_some() { return Err("unexpected weights".into()); }
    let defaults = if job.soft.as_deref() == Some("dedup") { "G1,G3,G6" } else { "G1,G3,G6,G7,G8" };
    let mut o = build_pen(&job.types, parse_terms(job.terms.as_deref().unwrap_or(defaults))?)?;
    let share = match &job.door_share {
        Some(s) => s.clone(),
        None => HashMap::new(),
    };
    let mut sp = make_spec(&job.types, &job.degree, job.edge_ratio, &job.outside, &share);
    if job.soft.is_some() {
        o.costs = Some(nll::Costs::new(job, &mut sp)?);
    }
    let seed = job.seed as i64 as u64;
    let mut rng = Rng(splitmix(seed));
    let mut tr: Vec<Graph> = Vec::new();
    if let Some(k) = job.sample {
        if job.cand.is_none() {
            return Ok(Output { backend: "rust-sample".into(), rng_seed: job.seed as i64, graphs: sample_walk(n, &o, &sp, &mut rng, job.restarts.max(1), k, job.thin.unwrap_or(1000), job.iters.unwrap_or(DEFAULT_ITERS)), trace: None, stats: None });
        }
    }
    let cand = job.cand.as_deref();
    match cand {
        None | Some("walk") | Some("tie-random") | Some("tie-freq") => {}
        Some(x) => return Err(format!("cand {} 모름(walk|tie-random|tie-freq)", x)),
    }
    if cand.is_some() && n * (n - 1) / 2 > 128 {
        return Err("cand는 실 16개 이하에서만".into());
    }
    if cand == Some("walk") {
        let p = n * (n - 1) / 2;
        let draws = job.sample.unwrap_or(job.restarts.max(1) * job.sweeps.max(1));
        if o.costs.is_some() {
            let mut graphs = sample_walk(n, &o, &sp, &mut rng, job.restarts.max(1), draws, job.thin.unwrap_or(p), job.iters.unwrap_or(DEFAULT_ITERS));
            let stats = serde_json::json!({"mode":"walk","draws":graphs.len()});
            graphs.sort_by(|a,b| a.energy.total_cmp(&b.energy));

            let mut seen = std::collections::HashSet::new();
            graphs.retain(|g| seen.insert(g.edges.clone()));
            graphs.truncate(job.keep);
            return Ok(Output { backend: "rust".into(), rng_seed: job.seed as i64, graphs, trace: None, stats: Some(stats) });
        }
        let (graphs, st) = walk_zero(n, &o, &sp, &mut rng, job.restarts.max(1), draws, job.thin.unwrap_or(p), job.keep, job.iters.unwrap_or(DEFAULT_ITERS));
        return Ok(Output { backend: "rust".into(), rng_seed: job.seed as i64, graphs, trace: None, stats: Some(st) });
    }
    let mut pool = TiePool::new();
    if o.costs.is_some() { pool.best = f64::INFINITY; }
    let want = job.trace.unwrap_or(false);
    let keeper = block_sa(n, &o, &sp, &mut rng, job.restarts, job.sweeps, job.keep, job.iters.unwrap_or(DEFAULT_ITERS), if want { Some(&mut tr) } else { None }, if cand.is_some() { Some(&mut pool) } else { None });
    let mut pairs = Vec::new();
    for i in 0..n {
        for j in (i + 1)..n {
            pairs.push([i, j]);
        }
    }
    let mut idx: Vec<usize> = (0..keeper.cnt).collect();
    idx.sort_by(|&a, &b| keeper.es[a].partial_cmp(&keeper.es[b]).unwrap().then(keeper.ords[a].cmp(&keeper.ords[b])));
    let graphs = idx
        .into_iter()
        .map(|k| {
            let bits = &keeper.keys[k * keeper.w..(k + 1) * keeper.w];
            let edges: Vec<[usize; 2]> = (0..pairs.len()).filter(|&b| (bits[b >> 6] >> (b & 63)) & 1 == 1).map(|b| pairs[b]).collect();
            Graph { edges, energy: keeper.es[k], visits: if job.visits.unwrap_or(false) { Some(keeper.vis[k]) } else { None } }
        })
        .collect();
    if let Some(mode) = cand {
        let (graphs, st) = pick_ties(mode, graphs, &pool, n, &job.types, job.keep, job.pair_freq.as_ref(), job.seed as i64 as u64)?;
        return Ok(Output { backend: "rust".into(), rng_seed: job.seed as i64, graphs, trace: if want { Some(tr) } else { None }, stats: Some(st) });
    }
    Ok(Output { backend: "rust".into(), rng_seed: job.seed as i64, graphs, trace: if want { Some(tr) } else { None }, stats: None })
}

/// 실 쌍 비트 키(u128, key_of와 같은 비트 순서: i<j 행 우선). 실 16개 이하.
fn key128(m: &[u8], n: usize) -> u128 {
    let mut k = 0u128;
    let mut b = 0usize;
    for i in 0..n {
        for j in (i + 1)..n {
            if m[i * n + j] != 0 {
                k |= 1u128 << b;
            }
            b += 1;
        }
    }
    k
}

fn edges_of_key(k: u128, n: usize) -> Vec<[usize; 2]> {
    let mut out = Vec::new();
    let mut b = 0usize;
    for i in 0..n {
        for j in (i + 1)..n {
            if (k >> b) & 1 == 1 {
                out.push([i, j]);
            }
            b += 1;
        }
    }
    out
}

/// 탐색 중 만난 벌점 0 그래프(서로 다른 간선 집합)를 처음 만난 순서로 모음. 상한을 넘으면 더 넣지 않고 센다.
pub struct TiePool {
    best: f64,
    seen: std::collections::HashSet<u128>,
    order: Vec<u128>,
    over: usize,
}
const TIE_POOL_CAP: usize = 500_000;
impl TiePool {
    fn new() -> Self {
        TiePool { best: 0.0, seen: std::collections::HashSet::new(), order: Vec::new(), over: 0 }
    }
    fn add(&mut self, m: &[u8], n: usize, e: f64) {
        if e < self.best {
            self.best = e;
            self.order.clear();
            self.seen.clear();
            self.over = 0;
        }
        if e != self.best {
            return;
        }
        let k = key128(m, n);
        if self.seen.contains(&k) {
            return;
        }
        if self.order.len() >= TIE_POOL_CAP {
            self.over += 1;
            return;
        }
        self.seen.insert(k);
        self.order.push(k);
    }
}

fn freq_score(k: u128, n: usize, lp: &[(f64, f64)]) -> f64 {
    let mut s = 0.0;
    for (b, &(l1, l0)) in lp.iter().enumerate().take(n * (n - 1) / 2) {
        s += if (k >> b) & 1 == 1 { l1 } else { l0 };
    }
    s
}

/// tie-random / tie-freq: 동점 해(벌점 0) 전체에서 keep개를 고른다. 동점 해가 keep보다 적으면 모두 쓰고(순서만 규칙대로),
/// 남는 자리는 현행 후보 목록의 벌점 > 0 그래프로 현행 순서대로 채운다.
fn pick_ties(mode: &str, first: Vec<Graph>, pool: &TiePool, n: usize, types: &[String], keep: usize, pf: Option<&HashMap<String, f64>>, seed: u64) -> Result<(Vec<Graph>, serde_json::Value), String> {
    let z = &pool.order;
    let mut idx: Vec<usize> = (0..z.len()).collect();
    let take = keep.min(z.len());
    if mode == "tie-random" {
        let mut r = Rng(splitmix(seed ^ 0x7469_652d_7261_6e64)); // 탐색 난수와 따로
        for t in 0..take {
            let j = t + r.randint(z.len() - t);
            idx.swap(t, j);
        }
    } else {
        let pf = pf.ok_or("tie-freq에는 pairFreq가 필요합니다")?;
        let mut lp = Vec::new();
        for i in 0..n {
            for j in (i + 1)..n {
                lp.push(match pf.get(&pair_key(&types[i], &types[j])) {
                    Some(&p) if p > 0.0 && p < 1.0 => (p.ln(), (1.0 - p).ln()),
                    _ => (0.0, 0.0),
                });
            }
        }
        let sc: Vec<f64> = z.iter().map(|&k| freq_score(k, n, &lp)).collect();
        idx.sort_by(|&a, &b| sc[b].partial_cmp(&sc[a]).unwrap().then(a.cmp(&b)));
    }
    let mut out: Vec<Graph> = idx[..take].iter().map(|&i| Graph { edges: edges_of_key(z[i], n), energy: pool.best, visits: None }).collect();
    let rank_first: Vec<usize> = idx[..take].to_vec();
    for g in first.into_iter() {
        if out.len() >= keep {
            break;
        }
        if g.energy != pool.best {
            out.push(g);
        }
    }
    let st = serde_json::json!({ "mode": mode, "pool": z.len(), "poolOver": pool.over, "picked": take, "pickedIdx": rank_first });
    Ok((out, st))
}

/// walk: 가능 그래프 위 균일 무작위 걸음(sample_walk와 같은 이동)에서 draws번 뽑아 벌점 0이고 처음 보는 그래프만 keep개까지 남긴다.
#[allow(clippy::too_many_arguments)]
fn walk_zero(n: usize, o: &Obj, sp: &Spec, rng: &mut Rng, restarts: usize, draws: usize, thin: usize, keep: usize, iters: usize) -> (Vec<Graph>, serde_json::Value) {
    let mut sc = Scratch { dist: Vec::new(), q: vec![0; n] };
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let per = (draws + restarts - 1) / restarts;
    let (mut nd, mut rej, mut dup, mut prop, mut infeas, mut sfail) = (0usize, 0usize, 0usize, 0usize, 0usize, 0usize);
    let mut first: Option<usize> = None;
    'outer: for _r in 0..restarts {
        let mut m = match start_graph(n, sp, rng, iters) {
            Some(m) => m,
            None => {
                sfail += 1;
                continue;
            }
        };
        for _s in 0..per {
            if out.len() >= keep {
                break 'outer;
            }
            for _t in 0..thin {
                let i = rng.randint(n);
                let j = rng.randint(n);
                prop += 1;
                if i == j {
                    continue;
                }
                flip(&mut m, n, i, j);
                if !check(&m, n, sp) {
                    flip(&mut m, n, i, j);
                    infeas += 1;
                }
            }
            nd += 1;
            let e = block_energy(&m, n, o, &mut sc);
            if e != 0.0 {
                rej += 1;
                continue;
            }
            if !seen.insert(key128(&m, n)) {
                dup += 1;
                continue;
            }
            first.get_or_insert(nd);
            out.push(Graph { edges: edges_of_key(key128(&m, n), n), energy: 0.0, visits: None });
        }
    }
    let st = serde_json::json!({ "mode": "walk", "draws": nd, "maxDraws": per * restarts, "thin": thin, "rejected": rej, "dup": dup, "zeros": out.len(),
        "proposals": prop, "infeasible": infeas, "startFail": sfail, "firstZeroDraw": first });
    (out, st)
}

#[allow(clippy::too_many_arguments)]
fn sample_walk(n: usize, o: &Obj, sp: &Spec, rng: &mut Rng, restarts: usize, k: usize, thin: usize, iters: usize) -> Vec<Graph> {
    let mut sc = Scratch { dist: Vec::new(), q: vec![0; n] };
    let mut out = Vec::with_capacity(k);
    let per = (k + restarts - 1) / restarts;
    for _r in 0..restarts {
        let mut m = match start_graph(n, sp, rng, iters) {
            Some(m) => m,
            None => continue,
        };
        for _s in 0..per {
            if out.len() >= k {
                break;
            }
            for _t in 0..thin {
                let i = rng.randint(n);
                let j = rng.randint(n);
                if i == j {
                    continue;
                }
                let swap = if o.costs.is_some() { nll::exchange(&mut m, n, i, j, rng) } else { None };
                flip(&mut m, n, i, j);
                if !check(&m, n, sp) {
                    flip(&mut m, n, i, j);
                    if let Some((a,b)) = swap { flip(&mut m, n, a, b); }
                }
            }
            let e = block_energy(&m, n, o, &mut sc);
            let edges: Vec<[usize; 2]> = (0..n).flat_map(|i| ((i + 1)..n).map(move |j| [i, j])).filter(|&[i, j]| m[i * n + j] == 1).collect();
            out.push(Graph { edges, energy: e, visits: None });
        }
    }
    out
}

/// JSON 입력 → JSON 출력(네이티브 실행 파일과 WebAssembly가 같이 씀).
pub fn solve_json(s: &str) -> String {
    match serde_json::from_str::<Job>(s).map_err(|e| e.to_string()).and_then(|j| solve(&j)) {
        Ok(o) => serde_json::to_string(&o).unwrap(),
        Err(e) => serde_json::json!({ "error": e }).to_string(),
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use wasm_bindgen::prelude::*;
    #[wasm_bindgen]
    pub fn solve(input: &str) -> String {
        super::solve_json(input)
    }
}
