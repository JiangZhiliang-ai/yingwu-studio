#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"
export STUDIO_OFFLINE=1 STUDIO_SAMPLE=basic
if [[ ${1:-} != --existing ]]; then
  bash native/build.sh
  npm test
  bash native/check.sh
  bash native/testClose.sh
fi
mkdir -p 验证
proof=$(mktemp -d "$PWD/验证/本机验收-XXXXXX")
work=$(mktemp -d "$PWD/验证/.隔离数据-XXXXXX")
trap 'rm -rf "$work"' EXIT
app="./产出汇总.app/Contents/MacOS/Studio"
"$app" --qa "$PWD/test/home.js" "$proof/商品图.png" 1280 836 "$work" > "$proof/窗口.json"
"$app" --qa "$PWD/test/workflow.js" "$proof/产出汇总.png" 1080 696 "$work" > "$work/run.json"
"$app" --qa "$PWD/test/reopen.js" "$proof/分镜.png" 1110 704 "$work" > "$work/reopen.json"
"$app" --qa "$PWD/test/desktop/first-batch.js" "$proof/单机回归.png" 1180 762 "$work/first-batch" > "$proof/单机回归.json"
node --input-type=module - "$work" "$proof" <<'NODE'
import {readFileSync,writeFileSync,cpSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const [work,proof]=process.argv.slice(2)
const read=(dir,f)=>JSON.parse(readFileSync(join(dir,f),'utf8'))
const home=read(proof,'窗口.json'),run=read(work,'run.json'),reopen=read(work,'reopen.json')
assert.equal(home.image,1080)
assert.equal(home.overflow,0)
assert.equal(run.pack,reopen.original.path)
assert.equal(run.rev,reopen.original.rev)
assert.equal(run.duration,9)
assert.deepEqual(readdirSync(run.pack).sort(),[...run.files].sort())
cpSync(run.pack,join(proof,'作品包'),{recursive:true})
run.pack='作品包'
reopen.original.path='作品包'
writeFileSync(join(proof,'联调结果.json'),JSON.stringify({run,reopen},null,2))
NODE
ffmpeg -xerror -loglevel error -i "$proof/作品包/静音短片.mp4" -f null -
ffprobe -v error -count_frames -show_entries stream=codec_name,width,height,duration,nb_read_frames -of compact "$proof/作品包/静音短片.mp4"
sips -g pixelWidth -g pixelHeight "$proof/作品包/商品主图.png"
mkdir "$work/sample"
node test/prepare-sample.mjs "$work/sample"
for script in desktop/flow desktop/maptest desktop/tools desktop/commerce review-qa; do
  name=${script##*/}
  cp -cR "$work/sample" "$work/$name"
  "$app" --qa "$PWD/test/$script.js" "$proof/$name.png" 1290 827 "$work/$name" > "$proof/$name.json"
  cat "$proof/$name.json"
done
for size in 1080 1290; do
  if [[ $size == 1080 ]]; then height=696; else height=827; fi
  bash test/desktop/inspect.sh "$size" "$height" "$work/sample" "$proof/页面"
done
if [[ ${1:-} == --full || ${2:-} == --full ]]; then
  cp -cR "$work/sample" "$work/batch"
  for script in voice-review-qa desktop/batch-excel motion-native; do
    name=${script##*/}
    "$app" --qa "$PWD/test/$script.js" "$proof/$name.png" 1160 760 "$work/$name" > "$proof/$name.json"
    cat "$proof/$name.json"
  done
  for script in batch create reopen; do
    if [[ $script == batch ]]; then lib=batch; else lib=import; fi
    "$app" --qa "$PWD/test/desktop/$script.js" "$proof/$script.png" 1100 704 "$work/$lib" > "$proof/$script.json"
    cat "$proof/$script.json"
  done
fi
codesign --verify --strict "./产出汇总.app"
echo "本机验收完成  $proof"
