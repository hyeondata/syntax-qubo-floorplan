//! 실제 세대 자료 없이 칸 측정과 표의 색인, 도달 및 연결 제약을 검산한다.
use sa3_ml::refine;
use serde_json::{json, Value};

fn table(n: usize) -> Vec<f64> {
    (1..=n).map(|i| i as f64 / 10.).collect()
}

fn example() -> Value {
    // 왼쪽 현관 1×3, 가운데 주방 한 칸, 나머지는 3×3 고리 모양의 거실.
    let rooms: Vec<_> = [true, true, false]
        .into_iter()
        .map(|exterior| {
            json!({
                "exterior":exterior, "area":table(13), "sq":table(30), "aspect":table(3),
                "corners":table(11), "ext":table(26)
            })
        })
        .collect();
    json!({
        "nx":4, "ny":3, "lab":[0,1,1,1, 0,1,2,1, 0,1,1,1],
        "cells":vec![1;12], "types":["현관","거실","주방"], "edges":[[0,1],[1,2]],
        "rooms":rooms, "doors":[table(13),table(13)], "aspect":[1.5,2.5], "seed":1
    })
}

fn run(job: &Value) -> Value {
    serde_json::from_str(&refine(&job.to_string())).unwrap()
}

#[test]
fn ring_uses_one_cell_square_and_eight_corners() {
    let mut x = example();
    x["inspect"] = json!(true);
    // 17개 항. 면적 색인 합 12, 두께 0, 종횡비 2, 꼭짓점 2, 외벽 6, 문 4.
    let result = run(&x);
    assert!((result["nats"].as_f64().unwrap() - 4.3).abs() < 1e-12);
}

#[test]
fn missing_contact_and_unreachable_room_are_rejected() {
    let mut x = example();
    x["edges"] = json!([[0, 2], [1, 2]]);
    assert_eq!(run(&x)["error"], "초기 배치 오류");
    x["edges"] = json!([[0, 1]]);
    x["doors"] = json!([table(13)]);
    assert_eq!(run(&x)["error"], "도달 불가");
}

#[test]
fn split_room_and_required_exterior_are_rejected() {
    let mut x = example();
    x["lab"][4] = json!(1);
    assert_eq!(run(&x)["error"], "나뉜 실");
    let mut x = example();
    x["rooms"][2]["exterior"] = json!(true);
    x["types"][2] = json!("침실");
    assert_eq!(run(&x)["error"], "초기 배치 오류");
}

#[test]
fn deterministic_best_can_be_scored_again() {
    let mut x = example();
    let result = run(&x);
    assert_eq!(run(&x), result);
    assert!(result["nats"].as_f64().unwrap() <= result["initial"].as_f64().unwrap());
    x["lab"] = result["lab"].clone();
    let replay = run(&x);
    assert_eq!(replay["initial"], result["nats"]);
}
