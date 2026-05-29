#!/bin/bash
set -e

echo "Building Rust WASM module..."

cargo build --target wasm32-unknown-unknown --release

echo "Generating wasm-bindgen output..."

wasm-bindgen target/wasm32-unknown-unknown/release/sequence_aligner.wasm \
  --out-dir ../frontend/src/wasm \
  --no-modules-global wasmBindgen \
  --no-typescript

echo "WASM build complete!"
