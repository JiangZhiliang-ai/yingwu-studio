#!/bin/bash
set -eu
cd "$(dirname "$0")"
for target in product audio; do
  (
    cd "$target"
    export UV_CACHE_DIR="$PWD/.cache"
    uv venv --allow-existing --python 3.11 .venv
    if [[ -e requirements.lock ]]; then
      uv pip sync --python "$PWD/.venv/bin/python" requirements.lock
    else
      uv pip install --python "$PWD/.venv/bin/python" -r requirements.in
      uv pip freeze --python "$PWD/.venv/bin/python" > requirements.lock
    fi
  )
done
