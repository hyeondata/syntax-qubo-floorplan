//! 값 확률 기반 칸 탐색. 원래 격자를 유지하는 벽 이동. 매 제안마다 여섯 표의 합과 물리 조건을 다시 계산한다.
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
struct Room {
    area: Vec<f64>,
    sq: Vec<f64>,
    aspect: Vec<f64>,
    corners: Vec<f64>,
    ext: Vec<f64>,
    exterior: bool,
}

#[derive(Deserialize)]
struct LivingTable {
    living: usize,
    others: Vec<usize>,
    by_count: Vec<usize>,
    costs: Vec<Vec<f64>>,
}

#[derive(Deserialize)]
struct Job {
    nx: usize,
    ny: usize,
    cells: Vec<u8>,
    lab: Vec<i32>,
    types: Vec<String>,
    edges: Vec<[usize; 2]>,
    rooms: Vec<Room>,
    doors: Vec<Vec<f64>>,
    aspect: Vec<f64>,
    seed: u64,
    #[serde(default)]
    inspect: bool,
    #[serde(default)]
    full_values: bool,
    #[serde(default)]
    conditional: Option<LivingTable>,
    // 진단 실험에서만 지정한다. 기본 이동과 냉각은 그대로 둔다.
    #[serde(default)]
    cell_only: bool,
    #[serde(default)]
    wall_only: bool,
    #[serde(default)]
    aligned: bool,
    #[serde(default)]
    sa_steps: Option<usize>,
}

#[derive(Serialize)]
struct ResultPlan {
    lab: Vec<i32>,
    initial: f64,
    nats: f64,
    steps: usize,
    accepted: usize,
    rejected_hard: usize,
    t0: f64,
    t1: f64,
}

#[derive(Default, Clone)]
struct Shape {
    area: usize,
    sq: usize,
    ext: usize,
    corners: usize,
    left: usize,
    right: usize,
    top: usize,
    bottom: usize,
}

struct Work {
    shape: Vec<Shape>,
    touch: Vec<usize>,
    dp: Vec<usize>,
    seen: Vec<bool>,
    q: Vec<usize>,
    walls: Vec<(usize, isize)>,
}

// 한 칸 패딩을 둬 네 방향과 2×2 꼭짓점 창을 같은 방법으로 센다.
fn padded(j: &Job) -> Vec<i32> {
    let w = j.nx + 2;
    let mut l = vec![-1; (j.ny + 2) * w];
    for y in 0..j.ny {
        l[(y + 1) * w + 1..(y + 1) * w + 1 + j.nx]
            .copy_from_slice(&j.lab[y * j.nx..(y + 1) * j.nx]);
    }
    l
}

impl Work {
    fn new(j: &Job) -> Work {
        let size = (j.nx + 2) * (j.ny + 2);
        Work {
            shape: vec![Shape::default(); j.rooms.len()],
            touch: vec![0; j.rooms.len() * j.rooms.len()],
            dp: vec![0; size],
            seen: vec![false; size],
            q: Vec::with_capacity(size),
            walls: Vec::with_capacity(size),
        }
    }

    fn connected(&mut self, l: &[i32], w: usize, r: i32, start: usize) -> bool {
        self.seen.fill(false);
        self.q.clear();
        self.seen[start] = true;
        self.q.push(start);
        let mut k = 0;
        while k < self.q.len() {
            let p = self.q[k];
            k += 1;
            for u in [p - 1, p + 1, p - w, p + w] {
                if !self.seen[u] && l[u] == r {
                    self.q.push(u);
                    self.seen[u] = true;
                }
            }
        }
        self.q.len() == self.shape[r as usize].area
    }

    fn boundaries(&mut self, j: &Job, l: &[i32]) {
        let w = j.nx + 2;
        self.walls.clear();
        for y in 1..=j.ny {
            for x in 1..=j.nx {
                let i = y * w + x;
                if l[i] < 0 {
                    continue;
                }
                for d in [-1, 1, -(w as isize), w as isize] {
                    let b = l[i.wrapping_add_signed(d)];
                    if b >= 0 && b != l[i] {
                        self.walls.push((i, d));
                    }
                }
            }
        }
    }

    fn energy(&mut self, j: &Job, l: &[i32], hard: bool) -> Option<f64> {
        let w = j.nx + 2;
        let n = j.rooms.len();
        self.shape.fill(Shape {
            left: w,
            top: j.ny + 2,
            ..Shape::default()
        });
        self.touch.fill(0);
        for y in 1..=j.ny {
            for x in 1..=j.nx {
                let i = y * w + x;
                let a = l[i];
                if a < 0 {
                    continue;
                }
                let r = &mut self.shape[a as usize];
                r.area += 1;
                r.left = r.left.min(x);
                r.right = r.right.max(x);
                r.top = r.top.min(y);
                r.bottom = r.bottom.max(y);
                self.dp[i] = if l[i - 1] == a && l[i - w] == a && l[i - w - 1] == a {
                    1 + self.dp[i - 1].min(self.dp[i - w]).min(self.dp[i - w - 1])
                } else {
                    1
                };
                r.sq = r.sq.max(self.dp[i]);
                // 볼록은 그 칸에서, 오목은 빈 모서리의 대각 칸에서 한 번 센다.
                for (b, c, d) in [
                    (i - 1, i - w, i - w - 1),
                    (i + 1, i - w, i - w + 1),
                    (i - 1, i + w, i + w - 1),
                    (i + 1, i + w, i + w + 1),
                ] {
                    if (l[b] != a && l[c] != a) || (l[b] == a && l[c] == a && l[d] != a) {
                        r.corners += 1;
                    }
                }
            }
        }
        for (line, step, lines, len) in [(w, 1, j.ny, j.nx), (1, w, j.nx, j.ny)] {
            for k in 1..=lines + 1 {
                let (mut pa, mut pb, mut run) = (-2, -2, 0usize);
                for m in 1..=len {
                    let i = line * k + step * m;
                    let (a, b) = (l[i - line], l[i]);
                    if a == b {
                        run = 0;
                        continue;
                    }
                    run = if (pa == a && pb == b) || (a >= 0 && b >= 0 && pa == b && pb == a) {
                        run + 1
                    } else {
                        1
                    };
                    pa = a;
                    pb = b;
                    if a < 0 || b < 0 {
                        let r = &mut self.shape[a.max(b) as usize];
                        r.ext = r.ext.max(run);
                    } else {
                        let c = &mut self.touch[a.min(b) as usize * n + a.max(b) as usize];
                        *c = (*c).max(run);
                    }
                }
            }
        }
        let mut e = 0.;
        for (i, (s, t)) in self.shape.iter().zip(&j.rooms).enumerate() {
            if s.area == 0 || (hard && t.exterior && s.ext == 0) {
                return None;
            }
            let (x, y) = (s.right - s.left + 1, s.bottom - s.top + 1);
            let ratio = x.max(y) as f64 / x.min(y) as f64;
            let ix = j.aspect.partition_point(|&cut| cut <= ratio);
            e += t.area[s.area];
            e += t.sq[(s.sq - 1).min(t.sq.len() - 1)];
            e += t.aspect[ix];
            let corners = match &j.conditional {
                Some(row) if row.living == i => {
                    let count = row
                        .others
                        .iter()
                        .filter(|&&k| self.shape[k].corners == 4)
                        .count();
                    &row.costs[row.by_count[count]]
                }
                _ => &t.corners,
            };
            e += corners[(s.corners.saturating_sub(4) / 2).min(corners.len() - 1)];
            e += t.ext[s.ext.min(t.ext.len() - 1)];
        }
        for (&[a, b], t) in j.edges.iter().zip(&j.doors) {
            let k = self.touch[a.min(b) * n + a.max(b)];
            if hard && k == 0 {
                return None;
            }
            e += t[k.min(t.len() - 1)];
        }
        Some(e)
    }
}

struct Rng(u64);
impl Rng {
    fn unit(&mut self) -> f64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        (x.wrapping_mul(2685821657736338717) >> 11) as f64 / 9007199254740992.0
    }
    fn index(&mut self, n: usize) -> usize {
        (self.unit() * n as f64) as usize
    }
}

fn validate(j: &Job) -> Result<(), &'static str> {
    let n = j.types.len();
    let longest = j.nx.max(j.ny);
    let runs = if j.full_values { longest + 1 } else { 13 };
    if n == 0
        || j.nx == 0
        || j.ny == 0
        || n != j.rooms.len()
        || j.nx * j.ny != j.cells.len()
        || j.cells.len() != j.lab.len()
        || j.doors.len() != j.edges.len()
        || j.doors.iter().any(|t| t.len() != runs)
        || j.edges.iter().any(|&[a, b]| a >= n || b >= n || a == b)
        || j.cells.iter().zip(&j.lab).any(|(&c, &a)| {
            if c == 1 {
                a < 0 || a as usize >= n
            } else {
                a != -1
            }
        })
    {
        return Err("격자 또는 문 쌍 입력 오류");
    }
    let total = j.cells.iter().filter(|&&c| c == 1).count();
    if total == 0 {
        return Err("빈 외곽");
    }
    // 값 확률은 가능 범위 전체에 대해 표를 전달해야 한다. 구간 표는 저장한 작업의 재현용이다.
    let (sq, corners, ext) = if j.full_values {
        if j.aspect.len() != 20 * (longest - 1) {
            return Err("종횡비 표 크기 오류");
        }
        (j.nx.min(j.ny), 2 * total - 1, longest + 1)
    } else {
        (30, 11, 26)
    };
    if let Some(row) = &j.conditional {
        if !j.full_values
            || row.living >= n
            || j.types[row.living] != "거실"
            || row.others.is_empty()
            || row
                .others
                .iter()
                .enumerate()
                .any(|(i, &k)| k >= n || k == row.living || row.others[..i].contains(&k))
            || row.by_count.len() != row.others.len() + 1
            || row.by_count.iter().any(|&i| i >= row.costs.len())
            || row.costs.iter().any(|c| c.len() != corners)
        {
            return Err("거실 조건부 표 오류");
        }
    }
    if j.rooms.iter().any(|t| {
        t.area.len() != total + 1
            || t.sq.len() != sq
            || t.corners.len() != corners
            || t.aspect.len() != j.aspect.len() + 1
            || t.ext.len() != ext
    }) {
        return Err("빈도표 크기 오류");
    }
    if !j.inspect {
        let mut seen: Vec<_> = j.types.iter().map(|t| t == "현관").collect();
        if seen.iter().filter(|&&s| s).count() != 1 {
            return Err("현관 수 오류");
        }
        for _ in 0..n {
            for &[a, b] in &j.edges {
                if j.types[a] == "출입없음" || j.types[b] == "출입없음" {
                    return Err("출입 없는 공간에 문");
                }
                if seen[a] || seen[b] {
                    seen[a] = true;
                    seen[b] = true;
                }
            }
        }
        if seen
            .iter()
            .zip(&j.types)
            .any(|(&s, t)| !s && t != "출입없음")
        {
            return Err("도달 불가");
        }
    }
    Ok(())
}

fn solve(j: &Job) -> Result<ResultPlan, &'static str> {
    validate(j)?;
    let mut work = Work::new(j);
    let mut l = padded(j);
    let w = j.nx + 2;
    let initial = work.energy(j, &l, !j.inspect).ok_or("초기 배치 오류")?;
    let mut result = ResultPlan {
        lab: j.lab.clone(),
        initial,
        nats: initial,
        steps: 0,
        accepted: 0,
        rejected_hard: 0,
        t0: 0.,
        t1: 0.,
    };
    if j.inspect {
        return Ok(result);
    }
    for r in 0..j.rooms.len() {
        let start = l.iter().position(|&a| a == r as i32).ok_or("빈 실")?;
        if !work.connected(&l, w, r as i32, start) {
            return Err("나뉜 실");
        }
    }
    let mut rng = Rng(j.seed.wrapping_add(0x9e3779b97f4a7c15).max(1));
    let mut best = l.clone();
    let mut current = initial;
    let mut changes = Vec::new();
    let mut strip = Vec::new();
    let mut original = Vec::new();
    let mut donors = Vec::new();
    let mut last_gain = 0;
    let mut rebuild = true;
    const PILOT: usize = 256;
    let steps = j.sa_steps.unwrap_or(24000);
    if [j.cell_only, j.wall_only, j.aligned]
        .iter()
        .filter(|&&v| v)
        .count()
        > 1
    {
        return Err("이동 규칙 중복");
    }
    if steps < 6 || steps > usize::MAX - PILOT {
        return Err("이동 수 오류");
    }
    for iter in 0..PILOT + steps {
        if iter == PILOT {
            if changes.is_empty() {
                changes.push(1.0_f64);
            }
            changes.sort_by(f64::total_cmp);
            // 초기 변화량 중앙값의 상승을 절반 수락, 끝에는 최소 양의 변화량을 1% 수락.
            result.t0 = changes[changes.len() / 2] / 2.0_f64.ln();
            result.t1 = changes[0] / 100.0_f64.ln();
        }
        if iter >= PILOT {
            result.steps = iter - PILOT + 1;
            // 냉각 후반부를 전반부 최선에서 시작한다. 평평한 꼬리에서의 무작위 표류를 끊는다.
            if result.steps == steps / 2 + 1 {
                l.copy_from_slice(&best);
                current = result.nats;
                rebuild = true;
                last_gain = result.steps;
            }
            if result.steps > steps / 2 && result.steps - last_gain > steps / 3 {
                break;
            }
        }
        if rebuild {
            work.boundaries(j, &l);
            rebuild = false;
        }
        if work.walls.is_empty() {
            break;
        }
        let (i, d) = work.walls[rng.index(work.walls.len())];
        let a = l[i];
        let b = l[i.wrapping_add_signed(d)];
        let side = if d.abs() == 1 { w as isize } else { 1 };
        strip.clear();
        strip.push(i);
        // 한 칸, 직선 일부 또는 전부를 한 칸 옮긴다. 받는 실과는 각 칸이 직접 닿는다.
        let kind = if j.wall_only || j.aligned {
            2
        } else {
            rng.index(3)
        };
        if kind > 0 && !j.cell_only {
            for s in [side, -side] {
                let mut q = i.wrapping_add_signed(s);
                while l[q] >= 0 {
                    let adj = l[q.wrapping_add_signed(d)];
                    // 이어진 내벽은 한쪽 실이 달라져도 같은 직선으로 처리한다.
                    if adj < 0 || adj == l[q] || (!j.aligned && (l[q] != a || adj != b)) {
                        break;
                    }
                    if kind == 1 && rng.index(2) == 0 {
                        break;
                    }
                    strip.push(q);
                    q = q.wrapping_add_signed(s);
                }
            }
        }
        original.clear();
        donors.clear();
        for &q in &strip {
            original.push(l[q]);
            if !donors.contains(&l[q]) {
                donors.push(l[q]);
            }
            // 맞은편 칸은 직선에 포함되지 않으므로 수신 실 번호가 바뀌지 않는다.
            l[q] = l[q.wrapping_add_signed(d)];
        }
        let next = work.energy(j, &l, true).filter(|_| {
            donors.iter().all(|&r| {
                l.iter()
                    .position(|&v| v == r)
                    .is_some_and(|start| work.connected(&l, w, r, start))
            })
        });
        if let Some(e) = next {
            let delta = e - current;
            if iter < PILOT {
                if delta.abs() > 1e-10 {
                    changes.push(delta.abs());
                }
            } else {
                let temp = result.t0
                    * (result.t1 / result.t0).powf((result.steps - 1) as f64 / (steps - 1) as f64);
                if delta <= 0. || rng.unit() < (-delta / temp).exp() {
                    result.accepted += 1;
                    rebuild = true;
                    current = e;
                    if e < result.nats {
                        result.nats = e;
                        best.copy_from_slice(&l);
                        last_gain = result.steps;
                    }
                    continue;
                }
            }
        } else if iter >= PILOT {
            result.rejected_hard += 1;
        }
        for (&q, &old) in strip.iter().zip(&original) {
            l[q] = old;
        }
    }
    for y in 0..j.ny {
        result.lab[y * j.nx..(y + 1) * j.nx]
            .copy_from_slice(&best[(y + 1) * w + 1..(y + 1) * w + 1 + j.nx]);
    }
    Ok(result)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn refine(s: &str) -> String {
    match serde_json::from_str::<Job>(s)
        .map_err(|e| e.to_string())
        .and_then(|j| solve(&j).map_err(String::from))
    {
        Ok(o) => serde_json::to_string(&o).unwrap(),
        Err(e) => serde_json::json!({"error":e}).to_string(),
    }
}
