#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"
export UV_CACHE_DIR="$PWD/.uv-cache"
export UV_PYTHON_INSTALL_DIR="$PWD/.pys"
python="${STUDIO_SCENE_PYTHON:-python3.12}"
command -v uv >/dev/null || { echo '需要 uv'; exit 1; }
command -v "$python" >/dev/null || { echo '需要 Python 3.12'; exit 1; }
if [[ ! -x .venv/bin/python ]]; then
  uv venv --python "$(command -v "$python")" .venv
fi
uv pip sync --python .venv/bin/python requirements.lock
uv pip check --python .venv/bin/python
.venv/bin/python -IB download.py
.venv/bin/python -IB -c "import torch; assert torch.backends.mps.is_available(),'需要 Apple MPS 支持'"
echo '模型和 MPS 就绪'
