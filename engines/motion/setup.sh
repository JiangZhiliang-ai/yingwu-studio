#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ ! -x ../scene/.venv/bin/python || ! -f ../scene/model/model_index.json ]]; then
  echo '请先从项目根目录执行 bash engines/scene/setup.sh 准备基础模型'
  exit 1
fi
command -v node >/dev/null || { echo '需要 Node.js 24'; exit 1; }
command -v curl >/dev/null || { echo '需要 curl'; exit 1; }
../scene/.venv/bin/python -IB download.py
node --input-type=module <<'JS'
import {status} from './index.mjs'
if (!status().ready) throw new Error('请先从项目根目录执行 bash engines/scene/setup.sh 补齐基础模型')
console.log('动态场景模型就绪')
JS
