#!/bin/bash
# Developer bootstrap. Run with the app closed after the root npm ci.
# Python environments and downloads stay under the engines directory.
set -euo pipefail
cd "$(dirname "$0")"
case "${1:-}" in
  "") motion=no ;;
  --motion) motion=yes ;;
  -h|--help)
    echo '用法  bash engines/setup.sh [--motion]'
    echo '同步各模块的 Python 环境及本地模型。--motion 额外安装动态视频引擎。'
    exit 0 ;;
  *) echo "不支持的选项  $1" >&2; exit 2 ;;
esac
if (( $# > 1 )); then echo '请只指定一次 --motion。' >&2; exit 2; fi
if [[ "$motion" == yes && ! -f motion/setup.sh ]]; then
  echo '没有找到 engines/motion/setup.sh，暂时无法安装可选动态视频引擎。' >&2
  exit 1
fi

export PATH="$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"
export UV_CACHE_DIR="$PWD/.cache/uv"
export UV_PYTHON_BIN_DIR="$PWD/.cache/python-bin"
export UV_LINK_MODE=copy
export PYTHONDONTWRITEBYTECODE=1
unset VIRTUAL_ENV PYTHONPATH PYTHONHOME
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo '本机视觉、扩散和 MLX 权重需要 Apple 芯片 Mac，请用原生 arm64 终端。' >&2
  exit 1
fi
for command_name in uv curl shasum tar; do
  command -v "$command_name" >/dev/null || { echo "找不到 $command_name" >&2; exit 1; }
done
export UV_BIN="$(command -v uv)"
for file in vision/{setup.sh,ocr.txt,remove.txt,models.sha256} scene/{setup.sh,requirements.lock} \
  poster/{setup.sh,requirements.lock} install-python.sh product/requirements.lock \
  audio/{requirements.lock,setup-model.py} local-vlm/{requirements.lock,manifest.json,download.py} \
  tts/{requirements.lock,download.py} ../assets/mori.png; do
  [[ -s "$file" ]] || { echo "缺少安装输入  $file" >&2; exit 1; }
done

# Reuse an installed interpreter. If missing, create a project-local uv
# installation without publishing executables to the user's global PATH.
select_python() {
  local version="$1" selected
  if ! selected=$(uv python find --system --no-python-downloads "$version" 2>/dev/null); then
    UV_PYTHON_INSTALL_DIR="$PWD/.cache/python" uv python install --no-bin "$version" >&2 || return 1
    selected=$(UV_PYTHON_INSTALL_DIR="$PWD/.cache/python" uv python find --system --no-python-downloads "$version") || return 1
  fi
  "$selected" -IB -c 'import platform,sys; assert platform.machine()=="arm64" and "%s.%s"%sys.version_info[:2]==sys.argv[1]' "$version" || return 1
  printf '%s\n' "$selected"
}
py312=$(select_python 3.12)
py311=$(select_python 3.11)
export PATH="$(dirname "$py312"):$(dirname "$py311"):$PATH"
export UV_PYTHON_INSTALL_DIR="$PWD/.cache/python"
export STUDIO_VISION_PYTHON="$py312"
export STUDIO_SCENE_PYTHON="$py312"

printf '\n[1/7] 文字识别和抠图\n'
bash vision/setup.sh
printf '\n[2/7] 本机场景模型\n'
bash scene/setup.sh
printf '\n[3/7] 商品分析与海报\n'
bash poster/setup.sh
printf '\n[4/7] 商品图和语音检测依赖\n'
bash install-python.sh
for module in product audio poster; do
  uv pip check --python "$PWD/$module/.venv/bin/python"
done
printf '\n[5/7] 本机视觉语言模型\n'
(
  cd local-vlm
  export UV_CACHE_DIR="$PWD/.cache"
  uv venv --allow-existing --python "$py312" .venv
  uv pip sync --python "$PWD/.venv/bin/python" requirements.lock
  uv pip check --python "$PWD/.venv/bin/python"
  .venv/bin/python -IB download.py
)
printf '\n[6/7] 本机语音识别模型\n'
audio/.venv/bin/python -IB audio/setup-model.py
printf '\n[7/7] 本机配音模型（约 3 GB）\n'
(
  cd tts
  export UV_CACHE_DIR="$PWD/.cache"
  uv venv --allow-existing --python "$py312" .venv
  uv pip sync --python "$PWD/.venv/bin/python" requirements.lock
  "$py312" -IB download.py
)
if [[ "$motion" == yes ]]; then
  printf '\n[可选] 动态视频模型\n'
  bash motion/setup.sh
fi
echo '依赖与模型已准备好。请在项目根目录使用 npm run engines 检查各引擎状态。'
