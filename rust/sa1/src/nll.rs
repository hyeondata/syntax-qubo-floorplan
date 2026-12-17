use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tables {
    pair_p: HashMap<String, f64>,
    g_s: [Vec<[f64; 2]>; 8],
    deg_p: Option<HashMap<String, Vec<f64>>>,
    cyc_p: Option<Vec<f64>>,
}

pub(super) struct Costs {
    pairs: Vec<(usize, [f64; 2])>,
    survival: [Vec<[f64; 2]>; 8],
    degrees: Vec<Vec<f64>>,
    cycles: Option<Vec<f64>>,
}

const SUITE_BATH: &str = "안방쪽화장실";

fn cost(p: f64) -> Result<f64, String> {
    if p > 0. && p <= 1. {
        Ok(-p.ln())
    } else {
        Err("invalid NLL probability".into())
    }
}

impl Costs {
    pub(super) fn new(job: &Job, sp: &mut Spec) -> Result<Self, String> {
        let t = job.nll.as_ref().ok_or("missing nll")?;
        let n = job.types.len();
        if job.weights.is_some() || job.types.iter().filter(|x| *x == "현관").count() != 1 {
            return Err("soft requires one entrance and no weights".into());
        }
        sp.bad.fill(false);
        // allA: 화장실이 2개 이상이면 마지막 화장실 하나를 문 쌍 확률표에서만 '안방쪽화장실' 유형으로 본다.
        // job.types·차수 표·G 항·출력은 '화장실' 그대로다(1단계 안에서만 구분).
        let mut names: Vec<&str> = job.types.iter().map(|x| x.as_str()).collect();
        if job.soft.as_deref() == Some("allA") {
            if !t.pair_p.keys().any(|k| k.split('|').any(|x| x == SUITE_BATH)) {
                return Err("allA requires pairP with 안방쪽화장실".into());
            }
            let baths: Vec<usize> = (0..n).filter(|&i| names[i] == "화장실").collect();
            if baths.len() >= 2 {
                names[baths[baths.len() - 1]] = SUITE_BATH;
            }
        }
        let mut pairs = Vec::new();
        for i in 0..n {
            for j in i + 1..n {
                let key = pair_key(names[i], names[j]);
                // Zero opportunities: Laplace(0,0).
                let p = *t.pair_p.get(&key).unwrap_or(&0.5);
                pairs.push((i * n + j, [cost(1. - p)?, cost(p)?]));
            }
        }
        let mut survival = t.g_s.clone();
        for row in &mut survival {
            if row.is_empty()
                || row
                    .windows(2)
                    .any(|a| a[0][0] >= a[1][0] || a[0][1] < a[1][1])
            {
                return Err("invalid survival table".into());
            }
            for x in row {
                x[1] = cost(x[1])?;
            }
        }
        let mut degrees = vec![];
        let mut cycles = None;
        match job.soft.as_deref() {
            Some("pair") => (),
            // dedup: 직결 사건을 한 번만 센다 — 문 쌍 + (고리) + G. 차수 비용 없음.
            // allA: all과 같은 항. 문 쌍 확률표의 화장실 유형만 둘로 나뉜다.
            Some(mode @ ("all" | "dedup" | "allA")) => {
                sp.lo.fill(-1.);
                sp.hi.fill(-1.);
                sp.cap = (n * (n - 1) / 2) as i64;
                sp.baths.clear();
                if mode != "dedup" {
                    let table = t.deg_p.as_ref().ok_or("missing degP")?;
                    for ty in &job.types {
                        let row = table.get(ty).ok_or("missing degree type")?;
                        if row.len() < n - 1 {
                            return Err("short degP".into());
                        }
                        degrees.push(row.iter().copied().map(cost).collect::<Result<_, _>>()?);
                    }
                }
                if let Some(row) = &t.cyc_p {
                    if row.len() <= 2 * n - 5 {
                        return Err("short cycP".into());
                    }
                    cycles = Some(row.iter().copied().map(cost).collect::<Result<_, _>>()?);
                }
            }
            _ => return Err("expected soft pair, all, dedup or allA".into()),
        }
        Ok(Self {
            pairs,
            survival,
            degrees,
            cycles,
        })
    }
    pub(super) fn score(&self, m: &[u8], n: usize, v: [f64; 8], on: &[bool; 8]) -> f64 {
        let mut e = 0.;
        let mut edges = 0;
        for &(i, c) in &self.pairs {
            edges += m[i] as usize;
            e += c[m[i] as usize];
        }
        for (row, d) in m.chunks_exact(n).zip(&self.degrees) {
            e += d[row.iter().map(|&x| x as usize).sum::<usize>() - 1];
        }
        if let Some(c) = &self.cycles {
            e += c[edges + 1 - n];
        }
        for (i, row) in self.survival.iter().enumerate() {
            if on[i] && v[i] > 0. {
                let j = row.partition_point(|x| x[0] < v[i]);
                e += row[j.min(row.len() - 1)][1];
            }
        }
        e
    }
}

// Draw two independent unordered pairs. Exchange only opposite bits.
// The reverse move has the same probability, including at a binding edge cap.
pub(super) fn exchange(
    m: &mut [u8],
    n: usize,
    i: usize,
    j: usize,
    rng: &mut Rng,
) -> Option<(usize, usize)> {
    if rng.randint(2) == 0 {
        return None;
    }
    let a = rng.randint(n);
    let b = rng.randint(n);
    if a == b || m[i * n + j] == m[a * n + b] {
        flip(m, n, i, j);
        return Some((i, j));
    }
    flip(m, n, a, b);
    Some((a, b))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn job() -> serde_json::Value {
        let types = ["거실", "주방", "현관", "안방", "침실"];
        json!({
            "types":types,
            "degree":{},"edgeRatio":0.45,"outside":types,"seed":42,
            "restarts":2,"sweeps":20,"keep":4,"soft":"pair","terms":"",
            "doorShare":{},"nll":{"pairP":{},"gS":vec![vec![[1.,0.2],[2.,0.1]];8]}
        })
    }

    #[test]
    fn soft_rejects_bad_inputs() {
        for (k, v) in [
            ("weights", json!([1, 1, 1, 1, 1, 1])),
            ("soft", json!("other")),
            ("nll", json!(null)),
            ("soft", json!("all")),
        ] {
            let mut j = job();
            j[k] = v;
            assert!(solve(&serde_json::from_value(j).unwrap()).is_err());
        }
        let mut j = job();
        j["types"][4] = json!("현관");
        assert!(solve(&serde_json::from_value(j).unwrap()).is_err());
    }

    #[test]
    fn positive_costs_and_tree_exchange() {
        for mode in [
            json!(null),
            json!("walk"),
            json!("tie-random"),
            json!("tie-freq"),
        ] {
            let mut j = job();
            j["cand"] = mode;
            j["pairFreq"] = json!({});
            let out = solve(&serde_json::from_value(j).unwrap()).unwrap();
            assert_eq!(out.graphs.len(), 4);
            for g in out.graphs {
                assert_eq!(g.edges.len(), 4);
                assert!((g.energy - 10. * 2f64.ln()).abs() < 1e-10);
            }
        }
    }

    #[test]
    fn dedup_counts_pairs_cycle_and_default_depth_terms_only() {
        let mut j = job();
        j["soft"] = json!("dedup");
        j["nll"]["cycP"] = json!([0.5, 0.25, 0.125, 0.125, 0.125, 0.125, 0.125]);
        j["nll"]["pairP"] = json!({"거실|현관": 0.9});
        // degP is ignored even when present and malformed for "all".
        j["nll"]["degP"] = json!({});
        let all = solve(&serde_json::from_value(j.clone()).unwrap()).unwrap();
        // 4 edges, tree: 9 pairs at ln 2, one direct pair at -ln 0.9, cycle 0 at ln 2.
        let want = 9. * 2f64.ln() - 0.9f64.ln() + 2f64.ln();
        assert!((all.graphs[0].energy - want).abs() < 1e-10);
        assert!(all.graphs[0].edges.contains(&[0, 2]));
        // Default terms are G1,G3,G6: same result as naming them, G7/G8 not charged.
        j.as_object_mut().unwrap().remove("terms");
        let a = solve(&serde_json::from_value(j.clone()).unwrap()).unwrap();
        j["terms"] = json!("G1,G3,G6");
        let b = solve(&serde_json::from_value(j).unwrap()).unwrap();
        assert_eq!(a.graphs.len(), b.graphs.len());
        for (x, y) in a.graphs.iter().zip(&b.graphs) {
            assert_eq!(x.edges, y.edges);
            assert_eq!(x.energy, y.energy);
        }
    }

    #[test]
    fn alla_splits_last_bath_in_pair_table_only() {
        let types = ["거실", "주방", "현관", "안방", "화장실", "화장실"];
        let cyc = json!([0.5, 0.25, 0.125, 0.125, 0.125, 0.125, 0.125, 0.125, 0.125]);
        let deg: serde_json::Value = types.iter().map(|t| (t.to_string(), json!([0.5, 0.2, 0.1, 0.1, 0.1]))).collect::<serde_json::Map<_, _>>().into();
        let mut j = job();
        j["types"] = json!(types);
        j["outside"] = json!(types);
        j["soft"] = json!("allA");
        j["nll"]["cycP"] = cyc;
        j["nll"]["degP"] = deg;
        j["nll"]["pairP"] = json!({"거실|화장실": 0.9});
        assert!(solve(&serde_json::from_value(j.clone()).unwrap()).is_err());
        j["nll"]["pairP"] = json!({"거실|화장실": 0.9, "안방|안방쪽화장실": 0.9, "거실|안방쪽화장실": 0.1});
        let a = solve(&serde_json::from_value(j.clone()).unwrap()).unwrap();
        let g = &a.graphs[0];
        // 마지막 화장실(5)만 안방 쪽: 4는 거실에, 5는 안방에 붙는다. 넘기는 유형은 그대로다.
        assert!(g.edges.contains(&[0, 4]) && g.edges.contains(&[3, 5]) && !g.edges.contains(&[0, 5]));
        // 같은 표라도 soft=all은 화장실을 한 유형으로 본다(둘 다 거실).
        j["soft"] = json!("all");
        let b = solve(&serde_json::from_value(j.clone()).unwrap()).unwrap();
        assert!(b.graphs[0].edges.contains(&[0, 4]) && b.graphs[0].edges.contains(&[0, 5]));
        // 화장실이 하나면 allA = all (표에 표시 키만 있으면 된다).
        let one = ["거실", "주방", "현관", "안방", "침실", "화장실"];
        j["types"] = json!(one);
        j["outside"] = json!(one);
        j["nll"]["degP"]["침실"] = json!([0.5, 0.2, 0.1, 0.1, 0.1]);
        let x = solve(&serde_json::from_value(j.clone()).unwrap()).unwrap();
        j["soft"] = json!("allA");
        let y = solve(&serde_json::from_value(j).unwrap()).unwrap();
        assert_eq!(x.graphs.len(), y.graphs.len());
        for (p, q) in x.graphs.iter().zip(&y.graphs) {
            assert_eq!(p.edges, q.edges);
            assert_eq!(p.energy, q.energy);
        }
    }

    #[test]
    fn sample_g8_uses_one_tail_for_total_count() {
        let mut j = job();
        j["terms"] = json!("G8");
        j["sample"] = json!(50);
        j["thin"] = json!(40);
        let out = solve(&serde_json::from_value(j).unwrap()).unwrap();
        let mut max = 0;
        for g in out.graphs {
            let d = g.edges.iter().filter(|[a, b]| *a == 2 && *b >= 3).count();
            max = max.max(d);
            let expected = 10. * 2f64.ln() - [1f64, 0.2, 0.1][d].ln();
            assert!((g.energy - expected).abs() < 1e-10);
        }
        assert_eq!(max, 2);
    }
}
