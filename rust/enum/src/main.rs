// Enumerate all edge masks under a pair-cost ceiling.
use rayon::prelude::*;
type Flip = (usize, f64);

fn visit(mask: u64, tail: &[Flip], budget: f64, out: &mut Vec<u64>) {
    out.push(mask);
    for (k, &(bit, cost)) in tail.iter().enumerate() {
        // Remaining flips cost at least this much, and are nonnegative.
        if cost > budget {
            break;
        }
        visit(mask ^ (1 << bit), &tail[k + 1..], budget - cost, out);
    }
}

fn main() {
    let (p, limit): (Vec<f64>, f64) = serde_json::from_reader(std::io::stdin()).unwrap();
    assert!(p.len() <= 63);
    let mut mask = 0u64;
    let mut budget = limit;
    let mut flips = vec![];
    for (i, x) in p.into_iter().enumerate() {
        assert!(x > 0. && x < 1.);
        if x > 0.5 {
            mask |= 1 << i;
        }
        budget += x.max(1. - x).ln();
        flips.push((i, ((1. - x) / x).ln().abs()));
    }
    assert!(budget >= 0.);
    flips.sort_by(|a, b| a.1.total_cmp(&b.1));
    rayon::ThreadPoolBuilder::new()
        .num_threads(4)
        .build_global()
        .unwrap();
    // Partition by first flip, including the empty subset separately.
    let mut masks = vec![mask];
    let groups: Vec<_> = flips
        .par_iter()
        .enumerate()
        .map(|(k, &(bit, cost))| {
            let mut out = vec![];
            if cost <= budget {
                visit(mask ^ (1 << bit), &flips[k + 1..], budget - cost, &mut out);
            }
            out
        })
        .collect();
    masks.extend(groups.into_iter().flatten());
    serde_json::to_writer(std::io::stdout(), &masks).unwrap();
}

#[test]
fn equal_cost_and_zero_cost_flips_are_retained() {
    let flips = [(2, 0.), (0, 1.), (1, 1.), (3, 2.)];
    let mut got = vec![];
    visit(5, &flips, 2., &mut got);
    got.sort();
    let want: Vec<_> = (0u64..16)
        .filter(|m| {
            flips
                .iter()
                .filter(|(i, _)| (m ^ 5) & (1 << i) != 0)
                .map(|(_, x)| x)
                .sum::<f64>()
                <= 2.
        })
        .collect();
    assert_eq!(got, want);
}
