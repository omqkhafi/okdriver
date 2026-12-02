#!/usr/bin/env bash
# Builds decode.wasm and the planted-fault decode-planted.wasm with the system clang 18 and wasm-ld. The toolchain is not part of the repo.
set -euo pipefail
cd "$(dirname "$0")"
F="--target=wasm32 -O3 -msimd128 -mbulk-memory -nostdlib -fuse-ld=lld -Wl,--no-entry -Wl,--export-memory -Wl,--export=__heap_base -Wl,--initial-memory=4194304 -Wl,--strip-all -Wall"
clang $F decode.c -o decode.wasm
clang $F -DPLANTED_SKIP decode.c -o decode-planted.wasm
ls -l decode.wasm decode-planted.wasm
