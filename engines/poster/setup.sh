#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
uv="${UV_BIN:-$HOME/.local/bin/uv}"
test -x "$uv" || uv=$(command -v uv)
export UV_CACHE_DIR="$PWD/.uv-cache"
"$uv" venv --allow-existing --python 3.12 .venv
"$uv" pip sync --python "$PWD/.venv/bin/python" --link-mode=copy --compile-bytecode requirements.lock
.venv/bin/python -I -B worker.py <<'JSON'
{"op":"guide","product":{"name":"气泡水"},"platform":"douyin"}
JSON
