#!/bin/bash
# Local macOS arm64 bootstrap. Python 3.12 and uv must already be installed.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"
export UV_CACHE_DIR="$PWD/.uv-cache"
export UV_PYTHON_INSTALL_DIR="$PWD/.pys"
python="${STUDIO_VISION_PYTHON:-python3.12}"
command -v uv >/dev/null || { echo '需要 uv。' >&2; exit 1; }
command -v "$python" >/dev/null || { echo '需要可用的 Python 3.12，可用 STUDIO_VISION_PYTHON 指定。' >&2; exit 1; }
"$python" -Ic 'import sys; assert sys.version_info[:2]==(3,12), "需要 Python 3.12"'
sync_env() {
  local folder="$1"
  local manifest="$2"
  if [[ ! -x "$folder/bin/python" ]]; then
    uv venv --python "$(command -v "$python")" "$folder"
  fi
  uv pip sync --python "$folder/bin/python" "$manifest"
  uv pip check --python "$folder/bin/python"
}
sync_env .venv ocr.txt
sync_env .cutenv remove.txt

mkdir -p models .runtime
tmp=$(mktemp -d ".runtime/setup.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
download() {
  local url="$1"
  local target="$2"
  local expected="$3"
  curl --fail --location --silent --show-error --retry 2 --connect-timeout 12 --max-time 240 "$url" -o "$target"
  printf '%s  %s\n' "$expected" "$target" | shasum -a 256 -c -
}
for part in det rec; do
  model="PP-OCRv5_mobile_${part}_infer"
  if grep "models/$model/" models.sha256 | shasum -a 256 -c - >/dev/null 2>&1; then continue; fi
  if [[ "$part" == "det" ]]; then
    sha=50446e5d01ac2a73d5319c89513281f6578414c888c602f9af13f93feefffc58
  else
    sha=566b9512b34e34a9f0db54d87b51fa5a0b9ed2cf1ab7e49728cc0b8b5a64f414
  fi
  download "https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/$model.tar" "$tmp/$model.tar" "$sha"
  tar -xf "$tmp/$model.tar" -C "$tmp"
  mkdir -p "models/$model"
  for file in inference.yml inference.json inference.pdiparams; do
    mv "$tmp/$model/$file" "models/$model/$file"
  done
done
if ! grep 'models/u2netp.onnx' models.sha256 | shasum -a 256 -c - >/dev/null 2>&1; then
  download 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx' "$tmp/u2netp.onnx" 309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8
  mv "$tmp/u2netp.onnx" models/
fi
shasum -a 256 -c models.sha256
# Pre-load packages and populate project-local caches. Worker uses no network.
printf '%s\n' '{"input":"../../assets/mori.png"}' | .venv/bin/python -IBu worker.py ocr | .venv/bin/python -Ic 'import json,sys; x=json.load(sys.stdin); assert x["ok"] and "330" in x["result"], x'
printf '{"input":"../../assets/mori.png","output":"%s/subject.png"}\n' "$tmp" | .cutenv/bin/python -IBu worker.py cutout | .cutenv/bin/python -Ic 'import json,sys; x=json.load(sys.stdin); assert x["ok"], x'
test -s "$tmp/subject.png"
echo '视觉引擎已就绪。'
