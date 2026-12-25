//! 작업 JSON을 받아 후보 목록을 출력한다.
use std::io::Read;
fn main() {
    let mut s = String::new();
    match std::env::args().nth(1) {
        Some(p) => s = std::fs::read_to_string(p).unwrap(),
        None => {
            std::io::stdin().read_to_string(&mut s).unwrap();
        }
    }
    println!("{}", sa1::solve_json(&s));
}
