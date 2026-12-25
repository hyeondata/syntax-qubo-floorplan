#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=vendor --remap-path-prefix=${RUSTUP_HOME:-$HOME/.rustup}=toolchain --remap-path-prefix=$PWD=. --remap-path-prefix=/rustc=rustc"
cargo build --locked --release --target wasm32-unknown-unknown --lib -p sa1 -p sa3 -p sa3-ml
base=target/wasm32-unknown-unknown/release
wasm-bindgen --target web --out-dir public/sa1 "$base/sa1.wasm"
wasm-bindgen --target web --out-dir public/sa3 "$base/sa3.wasm"
wasm-bindgen --target web --out-dir public/sa3 "$base/sa3_ml.wasm"
