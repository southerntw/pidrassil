#!/bin/sh
# Builds the Windows installer on Linux inside Docker. Output:
#   src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/pidrassil_<version>_x64-setup.exe
set -e
cd "$(dirname "$0")"
docker image inspect pidrassil-build >/dev/null 2>&1 || docker build -t pidrassil-build -f Dockerfile.build .
mkdir -p .cache/home
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD":/work -w /work \
  -e HOME=/work/.cache/home -e CARGO_HOME=/work/.cache/cargo -e XDG_CACHE_HOME=/work/.cache \
  -e npm_config_cache=/work/.cache/npm -e XWIN_ACCEPT_LICENSE=1 \
  pidrassil-build sh -c 'export PATH=/usr/local/cargo/bin:$PATH; [ -d node_modules ] || npm install --no-audit --no-fund; npm run build:win'
ls -lh src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/*.exe
